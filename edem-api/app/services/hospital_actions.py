"""What a hospital does with the donors of its request: mark arrival, confirm a donation, defer
a donor, and cancel the request.

Every function COMMITS (that also releases the lock) and is idempotent: repeating an action
changes nothing and succeeds, so a lost response on a weak connection does no harm.

Confirming a donation and cancelling lock the request row first (SELECT ... FOR UPDATE), the
same lock a donor's accept and the sweeper use, so the counters and the status cannot be
changed by two people at once.
"""

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, NoReturn, cast

from sqlalchemy import func, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from app.core.exceptions import InvalidStatusTransitionException
from app.models.blood_request import BloodRequest
from app.models.donor import Donor
from app.models.enums import MatchStatus, RequestStatus, VerificationStatus
from app.models.hospital import Hospital
from app.models.match import Match
from app.services.donor_notifications import add_release_notifications, notify_release
from app.services.request_endings import CloseReason, release_open_matches
from app.services.request_state import transition_request

logger = logging.getLogger("app.hospital_actions")

M = MatchStatus
S = RequestStatus

NOT_OPEN = "This request is no longer open"

_WHY_NOT = {
    M.NOTIFIED: "This donor has not accepted the request yet",
    M.DECLINED: "This donor declined or withdrew from the request",
    M.EXPIRED: "This donor did not answer in time",
    M.DONATED: "This donor has already donated",
    M.DEFERRED: "This donor was already deferred",
    M.NO_SHOW: "This donor was marked as not arriving in time",
    M.RELEASED: "This donor was released when the request closed",
}


@dataclass(frozen=True)
class ActionResult:
    match: Match
    blood_request: BloodRequest
    changed: bool  # False when the action had already been done


def _fail(db: Session, message: str) -> NoReturn:
    db.rollback()  # also releases the lock on the request
    raise InvalidStatusTransitionException(message)


def _lock(db: Session, request_id: uuid.UUID) -> BloodRequest:
    return db.execute(
        select(BloodRequest)
        .where(BloodRequest.id == request_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()


def _move(
    db: Session,
    match: Match,
    expected: tuple[MatchStatus, ...],
    new: MatchStatus,
    **values: Any,
) -> bool:
    """Conditional, so a match that changed a moment ago (for example became a no-show) is never overwritten."""
    claim = cast(
        "CursorResult[Any]",
        db.execute(
            update(Match)
            .where(Match.id == match.id, Match.status.in_(expected))
            .values(status=new, **values)
        ),
    )
    return claim.rowcount == 1


def _notify_release_safely(
    db: Session, blood_request: BloodRequest, released: list[Match], reason: CloseReason
) -> None:
    """The request is already closed and saved, so a push problem must never undo it."""
    try:
        notify_release(db, blood_request, released, reason)
    except Exception:
        logger.exception(
            "Could not tell the released donors of request %s", blood_request.id
        )


# ------------------------------------------------------------------ donors


def mark_arrived(
    db: Session,
    blood_request: BloodRequest,
    match: Match,
    *,
    now: datetime | None = None,
) -> ActionResult:
    moment = now or datetime.now(UTC)
    db.refresh(blood_request)
    db.refresh(match)

    if match.status == M.ARRIVED:
        db.rollback()
        return ActionResult(match, blood_request, False)
    if blood_request.status != S.MATCHING_DONORS:
        _fail(db, NOT_OPEN)
    if match.status != M.ACCEPTED:
        _fail(db, _WHY_NOT.get(match.status, "This donor cannot be marked as arrived"))
    if not _move(db, match, (M.ACCEPTED,), M.ARRIVED, arrived_at=moment):
        _fail(db, "This donor can no longer be marked as arrived")

    db.commit()
    db.refresh(match)
    return ActionResult(match, blood_request, True)


def defer_match(
    db: Session,
    blood_request: BloodRequest,
    match: Match,
    *,
    now: datetime | None = None,
) -> ActionResult:
    """The donor cannot donate (for example after failed screening). The donor's record is unchanged."""
    db.refresh(blood_request)
    db.refresh(match)

    if match.status == M.DEFERRED:
        db.rollback()
        return ActionResult(match, blood_request, False)
    if blood_request.status != S.MATCHING_DONORS:
        _fail(db, NOT_OPEN)
    if match.status not in (M.ACCEPTED, M.ARRIVED):
        _fail(db, _WHY_NOT.get(match.status, "This donor cannot be deferred"))
    if not _move(db, match, (M.ACCEPTED, M.ARRIVED), M.DEFERRED):
        _fail(db, "This donor can no longer be deferred")

    db.commit()
    db.refresh(match)
    return ActionResult(match, blood_request, True)


def confirm_donation(
    db: Session,
    hospital: Hospital,
    blood_request: BloodRequest,
    match: Match,
    *,
    now: datetime | None = None,
) -> ActionResult:
    """T8: the donor donated. Fulfils the request when stock plus donations cover the units needed."""
    moment = now or datetime.now(UTC)

    request = _lock(db, blood_request.id)
    db.refresh(match)

    if match.status == M.DONATED:
        db.rollback()
        return ActionResult(match, request, False)
    if request.status != S.MATCHING_DONORS:
        _fail(db, NOT_OPEN)
    if match.status not in (M.ACCEPTED, M.ARRIVED):
        _fail(db, _WHY_NOT.get(match.status, "This donation cannot be confirmed"))
    if request.units_remaining <= 0:
        _fail(db, "This request already has all the blood it needs")

    # A hospital that skipped "arrived" still gets the arrival time recorded.
    if not _move(
        db,
        match,
        (M.ACCEPTED, M.ARRIVED),
        M.DONATED,
        donated_at=moment,
        arrived_at=func.coalesce(Match.arrived_at, moment),
    ):
        _fail(db, "This donation can no longer be confirmed")

    request.units_confirmed += 1
    donor = db.get(Donor, match.donor_id)
    if donor is not None:
        donor.last_donation_date = moment.date()
        if donor.verification_status == VerificationStatus.UNVERIFIED:
            donor.verification_status = (
                VerificationStatus.VERIFIED
            )  # the first confirmed donation verifies the donor
    db.flush()

    released: list[Match] = []
    if request.units_from_inventory + request.units_confirmed >= request.units_needed:
        fulfilled = transition_request(
            db,
            request.id,
            S.MATCHING_DONORS,
            S.FULFILLED,
            changed_by=hospital.user_id,
            note="All units confirmed",
            now=moment,
        )
        if not fulfilled:
            _fail(db, "This request can no longer be fulfilled")
        released = release_open_matches(db, request.id)
        add_release_notifications(db, request, released, CloseReason.FULFILLED)

    db.commit()
    db.refresh(match)
    db.refresh(request)
    if released:
        _notify_release_safely(db, request, released, CloseReason.FULFILLED)
    return ActionResult(match, request, True)


# ----------------------------------------------------------------- request


def cancel_request(
    db: Session,
    hospital: Hospital,
    blood_request: BloodRequest,
    *,
    now: datetime | None = None,
) -> tuple[BloodRequest, bool]:
    """T11: the hospital cancels. Confirmed donations stay recorded. Returns (request, changed)."""
    moment = now or datetime.now(UTC)
    request = _lock(db, blood_request.id)

    if request.status == S.CANCELLED:
        db.rollback()
        return request, False
    if request.status not in (S.PENDING_BLOOD_BANK, S.MATCHING_DONORS):
        _fail(
            db,
            f"This request is already {request.status.value} and cannot be cancelled",
        )

    cancelled = transition_request(
        db,
        request.id,
        request.status,
        S.CANCELLED,
        changed_by=hospital.user_id,
        note="Cancelled by the hospital",
        now=moment,
    )
    if not cancelled:
        _fail(db, "This request can no longer be cancelled")
    released = release_open_matches(db, request.id)
    add_release_notifications(db, request, released, CloseReason.CANCELLED)

    db.commit()
    db.refresh(request)
    if released:
        _notify_release_safely(db, request, released, CloseReason.CANCELLED)
    return request, True
