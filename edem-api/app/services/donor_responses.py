"""A donor's answer to a request: accept (within the acceptance cap), decline, or withdraw.

Accepting is the delicate one. Several donors can answer at the same moment, so the check
"is there still a free slot?" and the change "this donor is on their way" must be one step.
The request row is locked first (SELECT ... FOR UPDATE): concurrent accepts for the same
request queue up, and each sees the true number of donors on their way.

All functions COMMIT (that is also what releases the lock). All are idempotent: repeating the
same answer changes nothing and succeeds, which matters when a response is lost on a weak
mobile connection.

Withdrawing is declining AFTER accepting. It is stored as "declined" (no new status, so no
migration) and it is final: a donor who withdrew cannot accept again.

A suspended donor cannot accept, decline or withdraw. A donor is never MATCHED while suspended
(see matching_rules); this covers a donor who was suspended after being notified.

A late answer is fine as long as the match is still "notified": the blood is still needed.
The sweeper (Step 6) marks overdue matches "expired", and from then on they are refused.
"""

from datetime import UTC, datetime
from typing import Any, NoReturn, cast

from sqlalchemy import func, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import (
    AcceptanceLimitReachedException,
    ForbiddenException,
    InvalidStatusTransitionException,
)
from app.models.blood_request import BloodRequest
from app.models.donor import Donor
from app.models.enums import MatchStatus, RequestStatus, VerificationStatus
from app.models.match import Match
from app.services.matching_rules import acceptance_cap

M = MatchStatus

# A donor on their way uses one slot. Donated donors are counted in units_confirmed instead.
ON_THEIR_WAY = (M.ACCEPTED, M.ARRIVED)

SUSPENDED_MESSAGE = "Your donor account is suspended, so you cannot respond to requests"

_AFTER_THE_DONOR_ANSWERED = {
    M.EXPIRED: "The time to respond to this request has ended",
    M.ARRIVED: "You have already accepted this request and arrived",
    M.DONATED: "You have already donated for this request",
    M.DEFERRED: "You were deferred at the hospital for this request",
    M.NO_SHOW: "This request was closed for you because you did not arrive in time",
    M.RELEASED: "This request no longer needs your help",
}

_CANNOT_ACCEPT = {
    **_AFTER_THE_DONOR_ANSWERED,
    M.DECLINED: "You already declined this request or withdrew from it",
}

_CANNOT_DECLINE = {
    **_AFTER_THE_DONOR_ANSWERED,
    M.ACCEPTED: "You already accepted this request. If you can no longer come, withdraw instead",
}

_CANNOT_WITHDRAW = {
    **_AFTER_THE_DONOR_ANSWERED,
    M.NOTIFIED: "You have not accepted this request, so there is nothing to withdraw. Decline it instead",
    M.ARRIVED: "You have already arrived at the hospital. Please tell the hospital staff if you cannot stay",
}


def _fail(db: Session, error: Exception) -> NoReturn:
    db.rollback()  # also releases the lock on the request
    raise error


def _check_can_respond(db: Session, donor: Donor, match: Match) -> None:
    if match.donor_id != donor.id:
        _fail(db, ForbiddenException("You do not have permission to access this match"))
    if donor.verification_status == VerificationStatus.SUSPENDED:
        _fail(db, ForbiddenException(SUSPENDED_MESSAGE))


def _change_status(
    db: Session,
    match: Match,
    *,
    expected: MatchStatus,
    new: MatchStatus,
    moment: datetime,
    message: str,
) -> None:
    """Conditional, so a match that changed a moment ago (for example expired) is never overwritten."""
    claim = cast(
        "CursorResult[Any]",
        db.execute(
            update(Match)
            .where(Match.id == match.id, Match.status == expected)
            .values(status=new, responded_at=moment)
        ),
    )
    if claim.rowcount != 1:
        _fail(db, InvalidStatusTransitionException(message))
    db.commit()
    db.refresh(match)


def accept_match(
    db: Session, donor: Donor, match: Match, *, now: datetime | None = None
) -> tuple[Match, bool]:
    """Accept a request. Returns (match, changed): changed is False when it was already accepted."""
    moment = now or datetime.now(UTC)

    # The lock: concurrent accepts for the same request wait here, one at a time.
    blood_request = db.execute(
        select(BloodRequest)
        .where(BloodRequest.id == match.request_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    db.refresh(match)
    db.refresh(donor)

    _check_can_respond(db, donor, match)
    if match.status == M.ACCEPTED:
        db.rollback()
        return match, False
    if match.status != M.NOTIFIED:
        _fail(
            db,
            InvalidStatusTransitionException(
                _CANNOT_ACCEPT.get(match.status, "This request cannot be accepted")
            ),
        )
    if blood_request.status != RequestStatus.MATCHING_DONORS:
        _fail(db, InvalidStatusTransitionException("This request is no longer open"))

    cap = acceptance_cap(
        blood_request.units_remaining, get_settings().ACCEPTANCE_CAP_MULTIPLIER
    )
    on_their_way = (
        db.scalar(
            select(func.count())
            .select_from(Match)
            .where(Match.request_id == blood_request.id, Match.status.in_(ON_THEIR_WAY))
        )
        or 0
    )
    if on_their_way >= cap:
        _fail(db, AcceptanceLimitReachedException())

    _change_status(
        db,
        match,
        expected=M.NOTIFIED,
        new=M.ACCEPTED,
        moment=moment,
        message="This request can no longer be accepted",
    )
    return match, True


def decline_match(
    db: Session, donor: Donor, match: Match, *, now: datetime | None = None
) -> tuple[Match, bool]:
    """Decline a request. Returns (match, changed): changed is False when it was already declined."""
    moment = now or datetime.now(UTC)
    db.refresh(match)
    db.refresh(donor)

    _check_can_respond(db, donor, match)
    if match.status == M.DECLINED:
        db.rollback()
        return match, False
    if match.status != M.NOTIFIED:
        _fail(
            db,
            InvalidStatusTransitionException(
                _CANNOT_DECLINE.get(match.status, "This request cannot be declined")
            ),
        )

    _change_status(
        db,
        match,
        expected=M.NOTIFIED,
        new=M.DECLINED,
        moment=moment,
        message="This request can no longer be declined",
    )
    return match, True


def withdraw_match(
    db: Session, donor: Donor, match: Match, *, now: datetime | None = None
) -> tuple[Match, bool]:
    """Take back an acceptance. Returns (match, changed): changed is False when already declined or withdrawn.

    The match becomes "declined" and the donor's slot is free again. It is final: the donor cannot
    accept this request again.
    """
    moment = now or datetime.now(UTC)
    db.refresh(match)
    db.refresh(donor)

    _check_can_respond(db, donor, match)
    if match.status == M.DECLINED:
        db.rollback()
        return match, False
    if match.status != M.ACCEPTED:
        _fail(
            db,
            InvalidStatusTransitionException(
                _CANNOT_WITHDRAW.get(match.status, "This request cannot be withdrawn")
            ),
        )

    _change_status(
        db,
        match,
        expected=M.ACCEPTED,
        new=M.DECLINED,
        moment=moment,
        message="This request can no longer be withdrawn",
    )
    return match, True
