"""Telling donors about a batch of matches (placeholder).

Step 4 replaces the body: a push notification and an in-app notification for each donor.
"""

import logging
from collections.abc import Sequence

from sqlalchemy.orm import Session

from app.models.blood_request import BloodRequest
from app.models.match import Match

logger = logging.getLogger("app.donor_notifications")


def notify_batch(
    db: Session, blood_request: BloodRequest, matches: Sequence[Match]
) -> None:
    logger.info(
        "Request %s: %s donors to notify (Step 4 sends the notifications)",
        blood_request.id,
        len(matches),
    )
