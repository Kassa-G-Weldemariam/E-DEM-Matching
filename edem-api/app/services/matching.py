"""Donor matching: finds eligible donors for a request and creates a batch of matches.

create_next_batch() is the mechanics (it is also what escalation will call for batches 2 and 3).
start_matching() is the first batch plus the policy for an empty result.

Safety:
  * A batch is CLAIMED with one conditional update on current_batch, so two processes can never
    create the same batch. The loser creates nothing.
  * The database only PRE-FILTERS. Every rule is applied again by matching_rules, which is the authority.
  * create_next_batch() never commits. The caller does.
"""

import logging
import math
import uuid
from collections import Counter
from collections.abc import Collection, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from enum import Enum
from typing import Any, cast

from sqlalchemy import select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.geo import bounding_box
from app.models.blood_request import BloodRequest
from app.models.donor import Donor
from app.models.enums import RequestStatus, VerificationStatus
from app.models.match import Match
from app.models.user import User
from app.services.donor_notifications import add_batch_notifications, notify_batch
from app.services.matching_rules import (
    DonorCandidate,
    MatchingRules,
    Rejection,
    compatible_donor_types,
    evaluate_candidates,
    select_batch,
)
from app.services.request_state import transition_request

logger = logging.getLogger("app.matching")

# The database returns at most this many candidates, nearest first. This protects memory when
# a very large number of donors live inside the search box.
MAX_CANDIDATES = 2000

REJECTION_LABELS: dict[Rejection, str] = {
    Rejection.ALREADY_MATCHED: "already notified",
    Rejection.NOT_COMPATIBLE: "incompatible blood type",
    Rejection.ACCOUNT_INACTIVE: "inactive account",
    Rejection.SUSPENDED: "suspended",
    Rejection.UNAVAILABLE: "unavailable",
    Rejection.TOO_YOUNG: "too young",
    Rejection.TOO_OLD: "too old",
    Rejection.UNDERWEIGHT: "underweight",
    Rejection.DONATED_RECENTLY: "donated recently",
    Rejection.TOO_FAR: "too far",
}


class BatchStatus(str, Enum):
    CREATED = "created"
    NO_ELIGIBLE_DONORS = "no_eligible_donors"
    MAX_BATCHES_REACHED = "max_batches_reached"
    NOTHING_NEEDED = "nothing_needed"  # no units are left to find
    NOT_MATCHING = (
        "not_matching"  # the request is not in matching_donors (or does not exist)
    )
    ALREADY_CLAIMED = "already_claimed"  # someone else started this batch first


@dataclass(frozen=True)
class BatchOutcome:
    status: BatchStatus
    batch_number: int | None = None
    matches: list[Match] = field(default_factory=list)
    rejections: Counter[Rejection] = field(default_factory=Counter)
    candidates_found: int = 0


def describe_rejections(rejections: Counter[Rejection]) -> str:
    """For example "2 underweight, 1 too far": the biggest group first."""
    ordered = sorted(rejections.items(), key=lambda item: (-item[1], item[0].value))
    return ", ".join(f"{count} {REJECTION_LABELS[reason]}" for reason, count in ordered)


def _candidate(donor: Donor, account_active: bool) -> DonorCandidate:
    return DonorCandidate(
        donor_id=donor.id,
        blood_type=donor.blood_type,
        gender=donor.gender,
        latitude=donor.latitude,
        longitude=donor.longitude,
        date_of_birth=donor.date_of_birth,
        weight_kg=donor.weight_kg,
        last_donation_date=donor.last_donation_date,
        is_available=donor.is_available,
        account_active=account_active,
        verification_status=donor.verification_status,
    )


def find_candidates(
    db: Session,
    blood_request: BloodRequest,
    *,
    radius_km: float,
    excluded: Collection[uuid.UUID],
    limit: int,
) -> list[DonorCandidate]:
    """Donors worth checking: a cheap pre-filter on indexed columns, nearest first.

    Age, weight, the waiting period and the exact distance are NOT checked here: that is the job
    of matching_rules, which is the authority.
    """
    latitude, longitude = blood_request.latitude, blood_request.longitude
    box = bounding_box(latitude, longitude, radius_km)

    # A flat-earth approximation is good enough to keep the NEAREST donors when the limit bites.
    d_lat = Donor.latitude - latitude
    d_lon = (Donor.longitude - longitude) * math.cos(math.radians(latitude))
    nearness = d_lat * d_lat + d_lon * d_lon

    query = (
        select(Donor, User.is_active)
        .join(User, User.id == Donor.user_id)
        .where(
            Donor.blood_type.in_(
                list(compatible_donor_types(blood_request.blood_type))
            ),
            Donor.is_available.is_(True),
            Donor.verification_status != VerificationStatus.SUSPENDED,
            User.is_active.is_(True),
            Donor.latitude.between(box.min_lat, box.max_lat),
            Donor.longitude.between(box.min_lon, box.max_lon),
        )
        .order_by(nearness, Donor.id)
        .limit(limit)
    )
    if excluded:
        query = query.where(Donor.id.not_in(list(excluded)))
    return [
        _candidate(donor, account_active)
        for donor, account_active in db.execute(query).all()
    ]


def create_next_batch(
    db: Session,
    request_id: uuid.UUID,
    *,
    now: datetime | None = None,
    expected_batch: int | None = None,
) -> BatchOutcome:
    """Create the next batch of matches for a request. Does NOT commit: the caller does.

    expected_batch makes the call idempotent: the batch is only created if the request is
    at exactly that batch number. start_matching() passes 0 ("no batch yet").
    """
    settings = get_settings()
    moment = now or datetime.now(UTC)

    blood_request = db.get(BloodRequest, request_id, populate_existing=True)
    if blood_request is None or blood_request.status != RequestStatus.MATCHING_DONORS:
        return BatchOutcome(BatchStatus.NOT_MATCHING)

    batch_before = blood_request.current_batch
    if expected_batch is not None and batch_before != expected_batch:
        return BatchOutcome(BatchStatus.ALREADY_CLAIMED, batch_number=batch_before)
    if blood_request.units_remaining <= 0:
        return BatchOutcome(BatchStatus.NOTHING_NEEDED)
    if batch_before >= settings.MAX_BATCHES:
        return BatchOutcome(BatchStatus.MAX_BATCHES_REACHED, batch_number=batch_before)
    batch_number = batch_before + 1

    already_matched = set(
        db.scalars(select(Match.donor_id).where(Match.request_id == request_id))
    )
    candidates = find_candidates(
        db,
        blood_request,
        radius_km=settings.MAX_MATCHING_RADIUS_KM,
        excluded=already_matched,
        limit=MAX_CANDIDATES,
    )
    if len(candidates) >= MAX_CANDIDATES:
        logger.warning(
            "Request %s: the candidate limit (%s) was reached",
            request_id,
            MAX_CANDIDATES,
        )

    evaluation = evaluate_candidates(
        candidates,
        requested_type=blood_request.blood_type,
        hospital_latitude=blood_request.latitude,
        hospital_longitude=blood_request.longitude,
        rules=MatchingRules.from_settings(settings),
        today=moment.date(),
        exclude=already_matched,
    )
    chosen = select_batch(evaluation.ranked, settings.DONORS_PER_BATCH)
    if not chosen:
        return BatchOutcome(
            BatchStatus.NO_ELIGIBLE_DONORS,
            batch_number=batch_number,
            rejections=evaluation.rejections,
            candidates_found=len(candidates),
        )

    # Claim the batch: only one caller can move current_batch from batch_before to batch_number.
    deadline = moment + timedelta(minutes=settings.DONOR_RESPONSE_TIMEOUT_MINUTES)
    claim = cast(
        "CursorResult[Any]",
        db.execute(
            update(BloodRequest)
            .where(
                BloodRequest.id == request_id,
                BloodRequest.status == RequestStatus.MATCHING_DONORS,
                BloodRequest.current_batch == batch_before,
            )
            .values(current_batch=batch_number, donor_deadline=deadline)
        ),
    )
    if claim.rowcount != 1:
        return BatchOutcome(BatchStatus.ALREADY_CLAIMED, batch_number=batch_number)

    matches = [
        Match(
            request_id=request_id,
            donor_id=item.candidate.donor_id,
            batch_number=batch_number,
            distance_km=round(item.distance_km, 2),
            notified_at=moment,
        )
        for item in chosen
    ]
    db.add_all(matches)
    db.flush()
    add_batch_notifications(db, blood_request, matches)
    return BatchOutcome(
        BatchStatus.CREATED,
        batch_number=batch_number,
        matches=matches,
        rejections=evaluation.rejections,
        candidates_found=len(candidates),
    )


def _no_donors_note(radius_km: float, rejections: Counter[Rejection]) -> str:
    details = describe_rejections(rejections)
    base = f"No eligible donors within {radius_km:g} km"
    return f"{base} ({details})" if details else base


def _notify_safely(
    db: Session, blood_request: BloodRequest, matches: Sequence[Match]
) -> None:
    """The matches are already saved, so a notification problem must never undo them."""
    try:
        notify_batch(db, blood_request, matches)
    except Exception:
        logger.exception("Could not notify the donors of request %s", blood_request.id)


def start_matching(
    db: Session, blood_request: BloodRequest, *, now: datetime | None = None
) -> BatchOutcome:
    """Create the FIRST batch for a request that has just entered matching_donors.

    Safe to call more than once: only the first call creates the batch.
    If nobody is eligible, the request ends as unfulfilled at once (waiting would only delay
    the hospital).
    """
    moment = now or datetime.now(UTC)
    outcome = create_next_batch(db, blood_request.id, now=moment, expected_batch=0)

    if outcome.status == BatchStatus.CREATED:
        db.commit()
        logger.info(
            "Request %s: batch %s created with %s donors (refused: %s)",
            blood_request.id,
            outcome.batch_number,
            len(outcome.matches),
            describe_rejections(outcome.rejections) or "none",
        )
        _notify_safely(db, blood_request, outcome.matches)
        return outcome

    if outcome.status == BatchStatus.NO_ELIGIBLE_DONORS:
        note = _no_donors_note(
            get_settings().MAX_MATCHING_RADIUS_KM, outcome.rejections
        )
        ended = transition_request(
            db,
            blood_request.id,
            RequestStatus.MATCHING_DONORS,
            RequestStatus.UNFULFILLED,
            note=note,
            now=moment,
        )
        db.commit()
        if ended:
            logger.warning(
                "Request %s ended as unfulfilled: %s", blood_request.id, note
            )
        return outcome

    logger.info(
        "Request %s: matching not started (%s)", blood_request.id, outcome.status.value
    )
    return outcome
