"""The arrival window: an accepted donor who has not arrived in time becomes a no-show (T9).

The window runs from the moment the donor accepted (responded_at). No lock on the request is
needed: the match is changed with a conditional update, so a hospital marking the donor as
arrived at the same moment either wins or loses cleanly. A no-show can leave the request
uncovered, and the escalation pass of the same sweep then asks the next batch.
"""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import func, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.blood_request import BloodRequest
from app.models.enums import MatchStatus, RequestStatus
from app.models.match import Match

logger = logging.getLogger("app.arrival_window")

DEFAULT_LIMIT = 100


def find_overdue_acceptances(
    db: Session, *, now: datetime, window: timedelta, limit: int
) -> list[uuid.UUID]:
    """Accepted donors of open requests whose window has run out, oldest first."""
    accepted_at = func.coalesce(Match.responded_at, Match.notified_at)
    return list(
        db.scalars(
            select(Match.id)
            .join(BloodRequest, BloodRequest.id == Match.request_id)
            .where(
                Match.status == MatchStatus.ACCEPTED,
                BloodRequest.status == RequestStatus.MATCHING_DONORS,
                accepted_at <= now - window,
            )
            .order_by(accepted_at, Match.id)
            .limit(limit)
        )
    )


def _mark_no_show(db: Session, match_id: uuid.UUID) -> bool:
    claim = cast(
        "CursorResult[Any]",
        db.execute(
            update(Match)
            .where(Match.id == match_id, Match.status == MatchStatus.ACCEPTED)
            .values(status=MatchStatus.NO_SHOW)
        ),
    )
    return claim.rowcount == 1


def process_arrival_windows(
    db: Session, *, now: datetime | None = None, limit: int = DEFAULT_LIMIT
) -> int:
    """Mark every overdue acceptance as a no-show. Returns how many were marked."""
    moment = now or datetime.now(UTC)
    window = timedelta(minutes=get_settings().ARRIVAL_WINDOW_MINUTES)

    marked = 0
    for match_id in find_overdue_acceptances(
        db, now=moment, window=window, limit=limit
    ):
        try:
            changed = _mark_no_show(db, match_id)
            db.commit()
        except Exception:
            db.rollback()
            logger.exception("Could not mark match %s as a no-show", match_id)
            continue
        if changed:
            marked += 1
            logger.info("Match %s did not arrive in time: no-show", match_id)
    return marked
