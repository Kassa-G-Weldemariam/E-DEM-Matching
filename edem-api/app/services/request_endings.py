"""Ending a request: unfulfilled (T10), and letting go of the donors when a request closes.

Nothing here commits: the caller does.
"""

import uuid
from datetime import UTC, datetime
from enum import Enum

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models.blood_request import BloodRequest
from app.models.enums import MatchStatus, RequestStatus, UserRole
from app.models.hospital import Hospital
from app.models.match import Match
from app.models.notification import Notification
from app.models.user import User
from app.services.request_state import transition_request

UNFULFILLED_TYPE = "request_unfulfilled"
UNFULFILLED_TITLE = "Blood request unfulfilled"


class CloseReason(str, Enum):
    FULFILLED = "fulfilled"
    CANCELLED = "cancelled"


def _units_text(units: int) -> str:
    return "1 unit" if units == 1 else f"{units} units"


def add_unfulfilled_notifications(
    db: Session, blood_request: BloodRequest, note: str
) -> list[Notification]:
    """An in-app notification for the hospital and for every active admin. Does not commit."""
    hospital = db.get(Hospital, blood_request.hospital_id)
    missing = _units_text(blood_request.units_remaining)
    blood_type = blood_request.blood_type.value

    rows: list[Notification] = []
    if hospital is not None:
        rows.append(
            Notification(
                user_id=hospital.user_id,
                title=UNFULFILLED_TITLE,
                message=f"Your {blood_type} request could not be fulfilled ({missing} still missing). Reason: {note}.",
                type=UNFULFILLED_TYPE,
                related_request_id=blood_request.id,
            )
        )

    hospital_name = hospital.name if hospital is not None else "A hospital"
    admin_ids = db.scalars(
        select(User.id)
        .where(User.role == UserRole.ADMIN, User.is_active.is_(True))
        .order_by(User.id)
    )
    for admin_id in admin_ids:
        rows.append(
            Notification(
                user_id=admin_id,
                title=UNFULFILLED_TITLE,
                message=(
                    f"{hospital_name}: the {blood_type} request could not be fulfilled "
                    f"({missing} still missing). Reason: {note}."
                ),
                type=UNFULFILLED_TYPE,
                related_request_id=blood_request.id,
            )
        )
    db.add_all(rows)
    db.flush()
    return rows


def end_unfulfilled(
    db: Session, blood_request: BloodRequest, note: str, *, now: datetime | None = None
) -> bool:
    """matching_donors -> unfulfilled (T10), with its history row and the notifications.

    Returns False, and changes nothing, if the request was no longer in matching_donors.
    """
    moment = now or datetime.now(UTC)
    changed = transition_request(
        db,
        blood_request.id,
        RequestStatus.MATCHING_DONORS,
        RequestStatus.UNFULFILLED,
        note=note,
        now=moment,
    )
    if not changed:
        return False
    add_unfulfilled_notifications(db, blood_request, note)
    return True


def release_open_matches(db: Session, request_id: uuid.UUID) -> list[Match]:
    """A request that is closing (fulfilled or cancelled) lets go of its donors.

    accepted and arrived donors become "released"; donors who never answered become "expired".
    Donors who donated, declined or were deferred are left as they are.

    Returns the donors who had ACCEPTED: they are the ones to tell. A donor who has already
    arrived is at the hospital and hears it from the staff.
    """
    accepted = list(
        db.scalars(
            select(Match)
            .where(Match.request_id == request_id, Match.status == MatchStatus.ACCEPTED)
            .order_by(Match.id)
        )
    )
    db.execute(
        update(Match)
        .where(
            Match.request_id == request_id,
            Match.status.in_((MatchStatus.ACCEPTED, MatchStatus.ARRIVED)),
        )
        .values(status=MatchStatus.RELEASED)
    )
    db.execute(
        update(Match)
        .where(Match.request_id == request_id, Match.status == MatchStatus.NOTIFIED)
        .values(status=MatchStatus.EXPIRED)
    )
    return accepted
