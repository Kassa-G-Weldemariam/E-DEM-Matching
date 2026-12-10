"""Escalation: what happens when a batch of donors has had its time (T6), when a request needs
donors but nobody is being asked, and when a request can no longer be served (T10).

A request in matching_donors is "due" in one of three ways:

  A. its donor timer (donor_deadline) has passed;
  B. every donor of the current batch has answered, so waiting for the timer is pointless;
  C. no batch is waiting (donor_deadline is empty), the donors on their way do not cover the
     units still needed, and another batch is possible (or nobody is left in play). This also
     recovers a request whose first batch was never created, and a request that became
     uncovered because a donor withdrew.

For a due request, escalate_request() (with the request row locked):
  1. expires the matches nobody answered;
  2. if the donors on their way cover the units: stops asking (clears the timer);
  3. otherwise asks the next batch;
  4. if there is nobody left to ask: ends the request as unfulfilled when nobody is on their way,
     or keeps waiting for the donors who are (current_batch is set to the maximum as the marker).

The database finds the candidates (find_requests_needing_attention) and Python re-checks under
the lock (is_due). The two rules must always agree, and the tests check that.
"""

import logging
import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import Enum
from typing import Any, cast

from sqlalchemy import ColumnElement, and_, func, or_, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.blood_request import BloodRequest
from app.models.enums import MatchStatus, RequestStatus
from app.models.match import Match
from app.services.matching import (
    BatchOutcome,
    BatchStatus,
    create_next_batch,
    describe_rejections,
    no_donors_note,
    notify_batch_safely,
)
from app.services.request_endings import end_unfulfilled

logger = logging.getLogger("app.escalation")

M = MatchStatus
S = RequestStatus

ON_THEIR_WAY = (M.ACCEPTED, M.ARRIVED)
STILL_IN_PLAY = (M.NOTIFIED, M.ACCEPTED, M.ARRIVED)
DEFAULT_LIMIT = 100


class Action(str, Enum):
    SKIPPED = "skipped"  # not due (it changed meanwhile), or nothing to do
    COVERED = "covered"  # the donors on their way cover the units: stop asking
    NEXT_BATCH = "next_batch"  # a batch of new donors was created
    WAITING = "waiting"  # nobody else to ask, but donors are on their way
    UNFULFILLED = "unfulfilled"  # the request ended


@dataclass(frozen=True)
class Escalation:
    action: Action
    expired: int = 0
    matches: list[Match] = field(default_factory=list)
    batch_number: int | None = None
    note: str | None = None


# ------------------------------------------------------------ the due rule


def status_counts(db: Session, request_id: uuid.UUID) -> Counter[MatchStatus]:
    rows = db.execute(
        select(Match.status, func.count())
        .where(Match.request_id == request_id)
        .group_by(Match.status)
    ).all()
    return Counter({status: count for status, count in rows})


def is_due(
    blood_request: BloodRequest,
    counts: Counter[MatchStatus],
    now: datetime,
    max_batches: int,
) -> bool:
    """The rule in Python. find_requests_needing_attention() is the same rule in SQL."""
    remaining = blood_request.units_remaining
    if blood_request.status != S.MATCHING_DONORS or remaining <= 0:
        return False
    waiting = counts[M.NOTIFIED]
    on_their_way = counts[M.ACCEPTED] + counts[M.ARRIVED]
    if blood_request.donor_deadline is not None:
        return blood_request.donor_deadline <= now or waiting == 0  # A or B
    in_play = waiting + on_their_way
    return on_their_way < remaining and (
        blood_request.current_batch < max_batches or in_play == 0
    )  # C


def _has_match_in(statuses: tuple[MatchStatus, ...]) -> ColumnElement[bool]:
    return (
        select(Match.id)
        .where(Match.request_id == BloodRequest.id, Match.status.in_(statuses))
        .exists()
    )


def find_requests_needing_attention(
    db: Session, *, now: datetime, limit: int = DEFAULT_LIMIT, max_batches: int
) -> list[uuid.UUID]:
    """The requests that are due, oldest first. A request that is not due is never returned."""
    remaining = (
        BloodRequest.units_needed
        - BloodRequest.units_from_inventory
        - BloodRequest.units_confirmed
    )
    on_their_way = (
        select(func.count())
        .select_from(Match)
        .where(Match.request_id == BloodRequest.id, Match.status.in_(ON_THEIR_WAY))
    ).scalar_subquery()
    answering = _has_match_in((M.NOTIFIED,))
    anyone_in_play = _has_match_in(STILL_IN_PLAY)

    due = or_(
        and_(  # A and B
            BloodRequest.donor_deadline.is_not(None),
            or_(BloodRequest.donor_deadline <= now, ~answering),
        ),
        and_(  # C
            BloodRequest.donor_deadline.is_(None),
            on_their_way < remaining,
            or_(BloodRequest.current_batch < max_batches, ~anyone_in_play),
        ),
    )
    return list(
        db.scalars(
            select(BloodRequest.id)
            .where(BloodRequest.status == S.MATCHING_DONORS, remaining > 0, due)
            .order_by(
                func.coalesce(BloodRequest.donor_deadline, BloodRequest.created_at),
                BloodRequest.id,
            )
            .limit(limit)
        )
    )


# ------------------------------------------------------------ one request


def _lock(db: Session, request_id: uuid.UUID) -> BloodRequest | None:
    """Lock the request row, like a donor's accept does. A request someone else holds is skipped
    (the next sweep retries it) so the sweeper never waits."""
    return db.execute(
        select(BloodRequest)
        .where(BloodRequest.id == request_id)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()


def _expire_unanswered(db: Session, request_id: uuid.UUID) -> int:
    result = cast(
        "CursorResult[Any]",
        db.execute(
            update(Match)
            .where(Match.request_id == request_id, Match.status == M.NOTIFIED)
            .values(status=M.EXPIRED)
        ),
    )
    return result.rowcount


def _unfulfilled_note(
    batches_used: int, outcome: BatchOutcome, radius_km: float, max_batches: int
) -> str:
    if outcome.status == BatchStatus.MAX_BATCHES_REACHED:
        return f"All {max_batches} donor batches were used or no more eligible donors were found"
    if batches_used == 0:
        return no_donors_note(radius_km, outcome.rejections)
    plural = "batch" if batches_used == 1 else "batches"
    base = (
        f"No more eligible donors within {radius_km:g} km after {batches_used} {plural}"
    )
    details = describe_rejections(outcome.rejections)
    return f"{base} ({details})" if details else base


def escalate_request(
    db: Session, request_id: uuid.UUID, *, now: datetime | None = None
) -> Escalation:
    """Decide what a due request gets. Does NOT commit: the caller does (that also releases the lock)."""
    settings = get_settings()
    moment = now or datetime.now(UTC)

    blood_request = _lock(db, request_id)
    if blood_request is None or blood_request.status != S.MATCHING_DONORS:
        return Escalation(Action.SKIPPED)
    counts = status_counts(db, request_id)
    if not is_due(blood_request, counts, moment, settings.MAX_BATCHES):
        return Escalation(Action.SKIPPED)

    expired = _expire_unanswered(db, request_id)
    on_their_way = counts[M.ACCEPTED] + counts[M.ARRIVED]

    if on_their_way >= blood_request.units_remaining:
        blood_request.donor_deadline = None
        db.flush()
        return Escalation(Action.COVERED, expired=expired)

    batches_used = blood_request.current_batch
    outcome = create_next_batch(db, request_id, now=moment)

    if outcome.status == BatchStatus.CREATED:
        return Escalation(
            Action.NEXT_BATCH,
            expired=expired,
            matches=outcome.matches,
            batch_number=outcome.batch_number,
        )

    if outcome.status in (
        BatchStatus.NO_ELIGIBLE_DONORS,
        BatchStatus.MAX_BATCHES_REACHED,
    ):
        if on_their_way == 0:  # nobody left to ask and nobody to wait for
            note = _unfulfilled_note(
                batches_used,
                outcome,
                settings.MAX_MATCHING_RADIUS_KM,
                settings.MAX_BATCHES,
            )
            if end_unfulfilled(db, blood_request, note, now=moment):
                return Escalation(Action.UNFULFILLED, expired=expired, note=note)
            return Escalation(Action.SKIPPED, expired=expired)
        # Donors are on their way, but nobody else can be asked: wait for them.
        blood_request.donor_deadline = None
        blood_request.current_batch = max(
            blood_request.current_batch, settings.MAX_BATCHES
        )
        db.flush()
        return Escalation(Action.WAITING, expired=expired)

    return Escalation(
        Action.SKIPPED, expired=expired
    )  # cannot normally happen under the lock


# ------------------------------------------------------------ the sweep


def process_donor_deadlines(
    db: Session, *, now: datetime | None = None, limit: int = DEFAULT_LIMIT
) -> int:
    """Escalate every due request. Returns how many requests were acted on. Oldest first."""
    moment = now or datetime.now(UTC)
    max_batches = get_settings().MAX_BATCHES

    handled = 0
    for request_id in find_requests_needing_attention(
        db, now=moment, limit=limit, max_batches=max_batches
    ):
        try:
            result = escalate_request(db, request_id, now=moment)
            db.commit()
        except Exception:
            # One bad request must never stop the others.
            db.rollback()
            logger.exception(
                "Could not process the donor deadline of request %s", request_id
            )
            continue

        if result.action == Action.SKIPPED:
            continue
        handled += 1

        if result.action == Action.UNFULFILLED:
            logger.warning(
                "Request %s ended as unfulfilled: %s", request_id, result.note
            )
        else:
            logger.info(
                "Request %s: %s (%s unanswered matches expired, batch %s)",
                request_id,
                result.action.value,
                result.expired,
                result.batch_number if result.batch_number is not None else "-",
            )

        if result.action == Action.NEXT_BATCH:
            blood_request = db.get(BloodRequest, request_id)
            if blood_request is not None:
                db.refresh(blood_request)
                notify_batch_safely(
                    db, blood_request, result.matches
                )  # after the commit, never fails the batch
    return handled
