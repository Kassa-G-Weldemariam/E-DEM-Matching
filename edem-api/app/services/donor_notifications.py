"""Telling donors about a batch of matches.

Two separate jobs, with different guarantees:

  add_batch_notifications()  creates the in-app notifications. It runs INSIDE the transaction that
                             creates the batch, so "a match exists" always means "the donor has a
                             notification". It never commits.
  notify_batch()             sends the push notifications. It runs AFTER the batch is committed and
                             is best effort: the in-app notification and the donor's request list
                             are the safety net when a push does not arrive.
"""

import logging
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.blood_request import BloodRequest
from app.models.device_token import DeviceToken
from app.models.donor import Donor
from app.models.enums import BloodType, Urgency
from app.models.hospital import Hospital
from app.models.match import Match
from app.models.notification import Notification
from app.services.push import (
    PushClient,
    PushNotConfiguredError,
    PushReport,
    get_push_client,
    send_push_to_user,
)
from app.services.request_endings import CloseReason

logger = logging.getLogger("app.donor_notifications")

NOTIFICATION_TYPE = "blood_request"
MAX_HOSPITAL_NAME_LENGTH = 60
URGENCY_PREFIX = {
    Urgency.NORMAL: "",
    Urgency.URGENT: "Urgent: ",
    Urgency.CRITICAL: "CRITICAL: ",
}


def format_distance(distance_km: float) -> str:
    return "under 0.1 km" if distance_km < 0.1 else f"{distance_km:.1f} km"


def _shorten(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def build_message(
    *,
    blood_type: BloodType,
    urgency: Urgency,
    units_remaining: int,
    hospital_name: str,
    distance_km: float,
) -> tuple[str, str]:
    """The title and body shown to a donor. It never contains patient information."""
    title = f"{URGENCY_PREFIX[urgency]}{blood_type.value} blood needed"
    units = "1 unit" if units_remaining == 1 else f"{units_remaining} units"
    hospital = _shorten(hospital_name, MAX_HOSPITAL_NAME_LENGTH)
    body = f"{hospital}, {format_distance(distance_km)} away. {units} needed."
    return title, body


def _hospital_name(db: Session, blood_request: BloodRequest) -> str:
    hospital = db.get(Hospital, blood_request.hospital_id)
    return hospital.name if hospital else "A hospital"


def _user_ids_of_donors(
    db: Session, matches: Sequence[Match]
) -> dict[uuid.UUID, uuid.UUID]:
    donor_ids = [match.donor_id for match in matches]
    rows = db.execute(
        select(Donor.id, Donor.user_id).where(Donor.id.in_(donor_ids))
    ).all()
    return {donor_id: user_id for donor_id, user_id in rows}


def _message_for(
    blood_request: BloodRequest, hospital_name: str, match: Match
) -> tuple[str, str]:
    return build_message(
        blood_type=blood_request.blood_type,
        urgency=blood_request.urgency,
        units_remaining=blood_request.units_remaining,
        hospital_name=hospital_name,
        distance_km=match.distance_km,
    )


def add_batch_notifications(
    db: Session, blood_request: BloodRequest, matches: Sequence[Match]
) -> list[Notification]:
    """One in-app notification per donor of the batch. Does NOT commit: the caller does."""
    if not matches:
        return []
    hospital_name = _hospital_name(db, blood_request)
    user_ids = _user_ids_of_donors(db, matches)

    rows: list[Notification] = []
    for match in matches:
        user_id = user_ids.get(match.donor_id)
        if user_id is None:
            continue
        title, body = _message_for(blood_request, hospital_name, match)
        rows.append(
            Notification(
                user_id=user_id,
                title=title,
                message=body,
                type=NOTIFICATION_TYPE,
                related_request_id=blood_request.id,
            )
        )
    db.add_all(rows)
    db.flush()
    return rows


@dataclass
class PushSummary:
    """Token-level counts come from the push reports. The donor-level counts say who was skipped."""

    sent: int = 0
    removed: int = 0
    retryable: int = 0
    failed: int = 0
    donors_without_devices: int = 0
    donors_not_configured: int = 0
    donors_errored: int = 0

    def add(self, report: PushReport) -> None:
        self.sent += report.sent
        self.removed += report.removed
        self.retryable += report.retryable
        self.failed += report.failed


def notify_batch(
    db: Session,
    blood_request: BloodRequest,
    matches: Sequence[Match],
    *,
    client: PushClient | None = None,
) -> PushSummary:
    """Send a push to every device of every donor in the batch. Call it AFTER the batch is committed.

    One donor's problem never stops the next donor. Only counts and ids are logged.
    """
    summary = PushSummary()
    if not matches:
        return summary

    ttl = timedelta(minutes=get_settings().DONOR_RESPONSE_TIMEOUT_MINUTES)
    hospital_name = _hospital_name(db, blood_request)
    user_ids = _user_ids_of_donors(db, matches)

    sender = client
    not_configured = False

    for match in matches:
        user_id = user_ids.get(match.donor_id)
        if user_id is None:
            continue

        has_devices = (
            db.scalar(
                select(DeviceToken.id).where(DeviceToken.user_id == user_id).limit(1)
            )
            is not None
        )
        if not has_devices:
            summary.donors_without_devices += 1
            continue

        if sender is None and not not_configured:
            try:
                sender = get_push_client()
            except PushNotConfiguredError:
                not_configured = True
                logger.warning(
                    "Push notifications are not configured, so donors only get the in-app notification"
                )
        if sender is None:
            summary.donors_not_configured += 1
            continue

        title, body = _message_for(blood_request, hospital_name, match)
        try:
            report = send_push_to_user(
                db,
                user_id,
                title,
                body,
                data={
                    "type": NOTIFICATION_TYPE,
                    "request_id": blood_request.id,
                    "match_id": match.id,
                    "sent_at": datetime.now(UTC).isoformat(timespec="milliseconds"),
                },
                client=sender,
                ttl=ttl,
            )
        except Exception:
            # One donor's problem must never stop the next donor's notification.
            logger.exception("Could not notify the donor of match %s", match.id)
            summary.donors_errored += 1
            continue
        summary.add(report)

    logger.info(
        "Request %s: push sent to %s devices, %s removed, %s to retry, %s failed; "
        "%s donors without a device, %s skipped (not configured), %s errors",
        blood_request.id,
        summary.sent,
        summary.removed,
        summary.retryable,
        summary.failed,
        summary.donors_without_devices,
        summary.donors_not_configured,
        summary.donors_errored,
    )
    return summary


# ---------------------------------------------------------- request closed


RELEASE_NOTIFICATION_TYPE = "request_closed"


def build_release_message(
    reason: CloseReason, *, blood_type: BloodType, hospital_name: str
) -> tuple[str, str]:
    """What a donor who had accepted is told when the request closes. No patient information."""
    hospital = _shorten(hospital_name, MAX_HOSPITAL_NAME_LENGTH)
    if reason == CloseReason.FULFILLED:
        return (
            "Request closed: enough donors",
            (
                f"{hospital} has all the {blood_type.value} blood it needs. "
                "Thank you for responding, you no longer need to come."
            ),
        )
    return (
        "Request cancelled",
        f"{hospital} cancelled its {blood_type.value} request. Thank you for responding, you no longer need to come.",
    )


def add_release_notifications(
    db: Session,
    blood_request: BloodRequest,
    matches: Sequence[Match],
    reason: CloseReason,
) -> list[Notification]:
    """One in-app notification per released donor. Does NOT commit: the caller does."""
    if not matches:
        return []
    title, body = build_release_message(
        reason,
        blood_type=blood_request.blood_type,
        hospital_name=_hospital_name(db, blood_request),
    )
    user_ids = _user_ids_of_donors(db, matches)
    rows = [
        Notification(
            user_id=user_ids[match.donor_id],
            title=title,
            message=body,
            type=RELEASE_NOTIFICATION_TYPE,
            related_request_id=blood_request.id,
        )
        for match in matches
        if match.donor_id in user_ids
    ]
    db.add_all(rows)
    db.flush()
    return rows


def notify_release(
    db: Session,
    blood_request: BloodRequest,
    matches: Sequence[Match],
    reason: CloseReason,
    *,
    client: PushClient | None = None,
) -> PushSummary:
    """Push to every device of every released donor. Call it AFTER the commit. Best effort."""
    summary = PushSummary()
    if not matches:
        return summary

    title, body = build_release_message(
        reason,
        blood_type=blood_request.blood_type,
        hospital_name=_hospital_name(db, blood_request),
    )
    user_ids = _user_ids_of_donors(db, matches)
    sender = client
    not_configured = False

    for match in matches:
        user_id = user_ids.get(match.donor_id)
        if user_id is None:
            continue
        if (
            db.scalar(
                select(DeviceToken.id).where(DeviceToken.user_id == user_id).limit(1)
            )
            is None
        ):
            summary.donors_without_devices += 1
            continue

        if sender is None and not not_configured:
            try:
                sender = get_push_client()
            except PushNotConfiguredError:
                not_configured = True
                logger.warning(
                    "Push notifications are not configured, so donors only get the in-app notification"
                )
        if sender is None:
            summary.donors_not_configured += 1
            continue

        try:
            report = send_push_to_user(
                db,
                user_id,
                title,
                body,
                data={
                    "type": RELEASE_NOTIFICATION_TYPE,
                    "request_id": blood_request.id,
                    "match_id": match.id,
                    "reason": reason.value,
                },
                client=sender,
            )
        except Exception:
            logger.exception(
                "Could not tell the donor of match %s that the request closed", match.id
            )
            summary.donors_errored += 1
            continue
        summary.add(report)

    logger.info(
        "Request %s closed (%s): push sent to %s devices; %s donors without a device, %s skipped, %s errors",
        blood_request.id,
        reason.value,
        summary.sent,
        summary.donors_without_devices,
        summary.donors_not_configured,
        summary.donors_errored,
    )
    return summary
