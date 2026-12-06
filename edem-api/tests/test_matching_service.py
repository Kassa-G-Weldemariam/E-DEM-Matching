import uuid
from collections import Counter
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select, update

from app.core.config import Settings, get_settings
from app.models.blood_request import BloodRequest
from app.models.enums import BloodType as B
from app.models.enums import Gender as G
from app.models.enums import RequestStatus as S
from app.models.enums import UserRole
from app.models.enums import VerificationStatus as V
from app.models.match import Match
from app.models.request_status_history import RequestStatusHistory
from app.schemas.blood_request import BloodRequestCreate
from app.services import matching
from app.services.blood_requests import create_blood_request
from app.services.matching import (
    BatchStatus,
    create_next_batch,
    describe_rejections,
    start_matching,
)
from app.services.matching_rules import Rejection
from app.services.sweeper import process_expired_response_deadlines
from tests.factories import (
    LATITUDE,
    LONGITUDE,
    auth_headers,
    make_blood_bank,
    make_blood_request,
    make_donor,
    make_hospital,
    make_match,
    make_user,
)
from tests.geo_helpers import destination

NOW = datetime(2026, 11, 20, 10, 0, tzinfo=UTC)
TODAY = NOW.date()

BASELINE = {
    "MAX_MATCHING_RADIUS_KM": 25,
    "DONORS_PER_BATCH": 15,
    "MAX_BATCHES": 3,
    "DONOR_RESPONSE_TIMEOUT_MINUTES": 6,
    "MIN_AGE_YEARS": 18,
    "UPPER_AGE_LIMIT_YEARS": 65,
    "MIN_WEIGHT_KG": 50,
    "MIN_DAYS_BETWEEN_DONATIONS_MALE": 90,
    "MIN_DAYS_BETWEEN_DONATIONS_FEMALE": 120,
    "DISTANCE_BAND_KM": 2,
}


def configure(monkeypatch, **overrides) -> Settings:
    """Makes the matching service use fixed settings, so the tests do not depend on your .env."""
    settings = get_settings().model_copy(update={**BASELINE, **overrides})
    monkeypatch.setattr(matching, "get_settings", lambda: settings)
    return settings


@pytest.fixture(autouse=True)
def baseline_settings(monkeypatch):
    return configure(monkeypatch)


# ------------------------------------------------------------------ helpers


def donor_at(db, km, bearing=90, **options):
    latitude, longitude = destination(LATITUDE, LONGITUDE, bearing, km)
    return make_donor(db, latitude=latitude, longitude=longitude, **options)


def matching_request(db, **options):
    return make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS, **options
    )


def matched_donor_ids(db, blood_request) -> set[uuid.UUID]:
    return set(
        db.scalars(select(Match.donor_id).where(Match.request_id == blood_request.id))
    )


def run(db, blood_request, **kwargs):
    return create_next_batch(db, blood_request.id, now=NOW, **kwargs)


# ======================================================== creating a batch


def test_a_batch_has_one_notified_match_for_each_eligible_donor(db):
    blood_request = matching_request(db)
    donors = [donor_at(db, km) for km in (1, 3, 5)]
    outcome = run(db, blood_request)
    assert outcome.status == BatchStatus.CREATED
    assert outcome.batch_number == 1
    assert len(outcome.matches) == 3
    assert {match.status.value for match in outcome.matches} == {"notified"}
    assert {match.batch_number for match in outcome.matches} == {1}
    assert matched_donor_ids(db, blood_request) == {donor.id for donor in donors}


def test_the_request_records_the_batch_number_and_the_donor_deadline(db):
    blood_request = matching_request(db)
    donor_at(db, 1)
    run(db, blood_request)
    db.refresh(blood_request)
    assert blood_request.current_batch == 1
    assert blood_request.donor_deadline == NOW + timedelta(minutes=6)
    assert blood_request.status == S.MATCHING_DONORS


def test_the_distance_is_stored_on_each_match(db):
    blood_request = matching_request(db)
    donor_at(db, 5)
    [match] = run(db, blood_request).matches
    assert match.distance_km == pytest.approx(5.0, abs=0.05)


def test_the_match_time_is_the_time_of_the_batch(db):
    blood_request = matching_request(db)
    donor_at(db, 1)
    [match] = run(db, blood_request).matches
    assert match.notified_at == NOW


def test_only_the_nearest_donors_fill_a_batch(db, monkeypatch):
    configure(monkeypatch, DONORS_PER_BATCH=3)
    blood_request = matching_request(db)
    donors = [donor_at(db, km) for km in (0.5, 2.5, 4.5, 6.5, 8.5, 10.5)]
    outcome = run(db, blood_request)
    assert len(outcome.matches) == 3
    assert matched_donor_ids(db, blood_request) == {donor.id for donor in donors[:3]}


def test_inside_a_distance_band_a_verified_donor_is_chosen_first(db, monkeypatch):
    configure(monkeypatch, DONORS_PER_BATCH=1)
    blood_request = matching_request(db)
    donor_at(db, 0.5)
    farther_verified = donor_at(db, 1.5, verification_status=V.VERIFIED)
    run(db, blood_request)
    assert matched_donor_ids(db, blood_request) == {farther_verified.id}


@pytest.mark.parametrize("donor_type", [B.A_POS, B.B_POS, B.AB_POS, B.A_NEG])
def test_an_incompatible_blood_type_is_never_matched(db, donor_type):
    blood_request = matching_request(db, blood_type=B.O_POS)
    donor_at(db, 1, blood_type=donor_type)
    assert run(db, blood_request).status == BatchStatus.NO_ELIGIBLE_DONORS
    assert matched_donor_ids(db, blood_request) == set()


def test_a_compatible_but_different_blood_type_is_matched(db):
    blood_request = matching_request(db, blood_type=B.A_POS)
    universal = donor_at(db, 1, blood_type=B.O_NEG)
    run(db, blood_request)
    assert matched_donor_ids(db, blood_request) == {universal.id}


UNREACHABLE = {
    "unavailable": lambda db: donor_at(db, 1, is_available=False),
    "suspended": lambda db: donor_at(db, 1, verification_status=V.SUSPENDED),
    "inactive account": lambda db: donor_at(
        db, 1, user=make_user(db, UserRole.DONOR, is_active=False)
    ),
}


@pytest.mark.parametrize("build", UNREACHABLE.values(), ids=UNREACHABLE.keys())
def test_donors_who_cannot_receive_requests_are_never_matched(db, build):
    blood_request = matching_request(db)
    build(db)
    assert run(db, blood_request).status == BatchStatus.NO_ELIGIBLE_DONORS
    assert matched_donor_ids(db, blood_request) == set()


RULE_CASES = [
    ("too young", 1, 90, {"date_of_birth": date(2015, 1, 1)}, Rejection.TOO_YOUNG),
    ("too old", 1, 90, {"date_of_birth": date(1950, 1, 1)}, Rejection.TOO_OLD),
    ("exactly 65", 1, 90, {"date_of_birth": date(1961, 11, 20)}, Rejection.TOO_OLD),
    ("underweight", 1, 90, {"weight_kg": 45.0}, Rejection.UNDERWEIGHT),
    (
        "man 89 days",
        1,
        90,
        {"gender": G.MALE, "last_donation_date": TODAY - timedelta(days=89)},
        Rejection.DONATED_RECENTLY,
    ),
    (
        "woman 119 days",
        1,
        90,
        {"gender": G.FEMALE, "last_donation_date": TODAY - timedelta(days=119)},
        Rejection.DONATED_RECENTLY,
    ),
    ("too far", 26, 45, {}, Rejection.TOO_FAR),
]


@pytest.mark.parametrize(
    "name,km,bearing,options,expected", RULE_CASES, ids=[case[0] for case in RULE_CASES]
)
def test_the_matching_rules_are_applied(db, name, km, bearing, options, expected):
    blood_request = matching_request(db)
    donor_at(db, km, bearing, **options)
    outcome = run(db, blood_request)
    assert outcome.status == BatchStatus.NO_ELIGIBLE_DONORS
    assert outcome.rejections == Counter({expected: 1})
    assert matched_donor_ids(db, blood_request) == set()


EDGE_CASES = [
    ("never donated", {}),
    (
        "man exactly 90 days",
        {"gender": G.MALE, "last_donation_date": TODAY - timedelta(days=90)},
    ),
    (
        "woman exactly 120 days",
        {"gender": G.FEMALE, "last_donation_date": TODAY - timedelta(days=120)},
    ),
    ("turns 18 today", {"date_of_birth": date(2008, 11, 20)}),
    ("a day before turning 65", {"date_of_birth": date(1961, 11, 21)}),
    ("exactly 50 kg", {"weight_kg": 50.0}),
]


@pytest.mark.parametrize(
    "name,options", EDGE_CASES, ids=[case[0] for case in EDGE_CASES]
)
def test_donors_at_the_edge_of_the_rules_are_matched(db, name, options):
    blood_request = matching_request(db)
    donor = donor_at(db, 1, **options)
    outcome = run(db, blood_request)
    assert outcome.status == BatchStatus.CREATED
    assert matched_donor_ids(db, blood_request) == {donor.id}


def test_a_donor_far_outside_the_search_area_is_not_even_a_candidate(db):
    blood_request = matching_request(db)
    donor_at(db, 100)
    outcome = run(db, blood_request)
    assert outcome.status == BatchStatus.NO_ELIGIBLE_DONORS
    assert outcome.candidates_found == 0
    assert outcome.rejections == Counter()


def test_every_refusal_is_counted(db):
    blood_request = matching_request(db)
    donor_at(db, 1, weight_kg=45.0)
    donor_at(db, 2, weight_kg=40.0)
    donor_at(db, 3, date_of_birth=date(2015, 1, 1))
    donor_at(db, 4)
    outcome = run(db, blood_request)
    assert outcome.status == BatchStatus.CREATED
    assert len(outcome.matches) == 1
    assert outcome.rejections == Counter(
        {Rejection.UNDERWEIGHT: 2, Rejection.TOO_YOUNG: 1}
    )


def test_donors_already_matched_are_never_matched_again(db):
    blood_request = matching_request(db)
    first = donor_at(db, 1)
    make_match(db, blood_request=blood_request, donor=first, batch_number=1)
    blood_request.current_batch = 1
    db.commit()
    second = donor_at(db, 2)

    outcome = run(db, blood_request)

    assert outcome.status == BatchStatus.CREATED
    assert outcome.batch_number == 2
    assert {match.donor_id for match in outcome.matches} == {second.id}
    assert len(list(db.scalars(select(Match).where(Match.donor_id == first.id)))) == 1


def test_a_second_batch_gets_the_next_number_and_a_fresh_deadline(db):
    blood_request = matching_request(db)
    donor_at(db, 1)
    create_next_batch(db, blood_request.id, now=NOW)
    second = donor_at(db, 2)
    later = NOW + timedelta(minutes=6)

    outcome = create_next_batch(db, blood_request.id, now=later)

    db.refresh(blood_request)
    assert outcome.batch_number == 2
    assert [match.donor_id for match in outcome.matches] == [second.id]
    assert blood_request.current_batch == 2
    assert blood_request.donor_deadline == later + timedelta(minutes=6)


def test_no_batch_is_created_after_the_maximum(db):
    blood_request = matching_request(db)
    blood_request.current_batch = 3
    db.commit()
    donor_at(db, 1)
    outcome = run(db, blood_request)
    assert outcome.status == BatchStatus.MAX_BATCHES_REACHED
    assert matched_donor_ids(db, blood_request) == set()


def test_the_maximum_comes_from_the_settings(db, monkeypatch):
    configure(monkeypatch, MAX_BATCHES=1)
    blood_request = matching_request(db)
    donor_at(db, 1)
    assert run(db, blood_request).status == BatchStatus.CREATED
    donor_at(db, 2)
    assert run(db, blood_request).status == BatchStatus.MAX_BATCHES_REACHED


@pytest.mark.parametrize(
    "status", [S.PENDING_BLOOD_BANK, S.FULFILLED, S.UNFULFILLED, S.CANCELLED]
)
def test_only_a_request_in_matching_donors_gets_a_batch(db, status):
    blood_request = make_blood_request(db, hospital=make_hospital(db), status=status)
    donor_at(db, 1)
    assert run(db, blood_request).status == BatchStatus.NOT_MATCHING
    assert matched_donor_ids(db, blood_request) == set()


def test_an_unknown_request_gets_no_batch(db):
    assert (
        create_next_batch(db, uuid.uuid4(), now=NOW).status == BatchStatus.NOT_MATCHING
    )


@pytest.mark.parametrize(
    "needed,from_inventory,confirmed",
    [(2, 0, 2), (2, 1, 1), (1, 1, 0)],
    ids=["donors", "mixed", "stock"],
)
def test_nothing_is_matched_when_no_units_remain(db, needed, from_inventory, confirmed):
    blood_request = matching_request(
        db,
        units_needed=needed,
        units_from_inventory=from_inventory,
        units_confirmed=confirmed,
    )
    donor_at(db, 1)
    assert run(db, blood_request).status == BatchStatus.NOTHING_NEEDED
    assert matched_donor_ids(db, blood_request) == set()


def test_a_request_without_eligible_donors_is_left_unchanged(db):
    blood_request = matching_request(db)
    assert run(db, blood_request).status == BatchStatus.NO_ELIGIBLE_DONORS
    db.refresh(blood_request)
    assert blood_request.current_batch == 0
    assert blood_request.donor_deadline is None
    assert blood_request.status == S.MATCHING_DONORS


def test_a_lost_race_creates_no_matches(db, monkeypatch):
    blood_request = matching_request(db)
    donor_at(db, 1)
    real_select_batch = matching.select_batch

    def another_worker_wins_first(ranked, size):
        db.execute(
            update(BloodRequest)
            .where(BloodRequest.id == blood_request.id)
            .values(current_batch=1)
        )
        db.commit()
        return real_select_batch(ranked, size)

    monkeypatch.setattr(matching, "select_batch", another_worker_wins_first)

    outcome = run(db, blood_request)

    db.refresh(blood_request)
    assert outcome.status == BatchStatus.ALREADY_CLAIMED
    assert matched_donor_ids(db, blood_request) == set()
    assert blood_request.current_batch == 1


def test_the_expected_batch_must_match(db):
    blood_request = matching_request(db)
    donor_at(db, 1)
    assert (
        run(db, blood_request, expected_batch=1).status == BatchStatus.ALREADY_CLAIMED
    )
    assert matched_donor_ids(db, blood_request) == set()


def test_the_expected_batch_can_be_zero(db):
    blood_request = matching_request(db)
    donor_at(db, 1)
    assert run(db, blood_request, expected_batch=0).status == BatchStatus.CREATED


def test_only_the_nearest_candidates_are_read_when_there_are_too_many(db, monkeypatch):
    monkeypatch.setattr(matching, "MAX_CANDIDATES", 3)
    blood_request = matching_request(db)
    donors = [donor_at(db, km) for km in (0.5, 2.5, 4.5, 6.5, 8.5)]
    run(db, blood_request)
    assert matched_donor_ids(db, blood_request) == {donor.id for donor in donors[:3]}


def test_the_request_location_is_the_centre_of_the_search(db):
    blood_request = matching_request(db)
    blood_request.latitude, blood_request.longitude = (
        8.54,
        39.27,
    )  # Adama, about 75 km from Addis Ababa
    db.commit()
    donor_in_addis = donor_at(db, 1)
    latitude, longitude = destination(8.54, 39.27, 90, 3)
    donor_in_adama = make_donor(db, latitude=latitude, longitude=longitude)

    run(db, blood_request)

    matched = matched_donor_ids(db, blood_request)
    assert matched == {donor_in_adama.id}
    assert donor_in_addis.id not in matched


# ====================================================== describing refusals


def test_refusals_are_described_biggest_group_first(db):
    counter = Counter(
        {Rejection.TOO_FAR: 1, Rejection.UNDERWEIGHT: 2, Rejection.TOO_YOUNG: 2}
    )
    assert describe_rejections(counter) == "2 too young, 2 underweight, 1 too far"


def test_no_refusals_give_an_empty_description():
    assert describe_rejections(Counter()) == ""


@pytest.mark.parametrize(
    "reason", list(Rejection), ids=[reason.value for reason in Rejection]
)
def test_every_kind_of_refusal_has_a_readable_label(reason):
    assert describe_rejections(Counter({reason: 1})).startswith("1 ")


# =========================================================== start_matching


def test_start_matching_creates_the_first_batch_and_saves_it(db):
    blood_request = matching_request(db)
    donor = donor_at(db, 1)
    outcome = start_matching(db, blood_request, now=NOW)
    db.rollback()  # anything that was not committed would disappear now
    assert outcome.status == BatchStatus.CREATED
    assert matched_donor_ids(db, blood_request) == {donor.id}
    db.refresh(blood_request)
    assert blood_request.current_batch == 1


def test_the_donors_of_the_batch_are_passed_on_for_notification(db, monkeypatch):
    sent = []
    monkeypatch.setattr(
        matching,
        "notify_batch",
        lambda session, blood_request, matches: sent.append(
            (blood_request.id, [m.donor_id for m in matches])
        ),
    )
    blood_request = matching_request(db)
    donor = donor_at(db, 1)
    start_matching(db, blood_request, now=NOW)
    assert sent == [(blood_request.id, [donor.id])]


def test_a_notification_failure_does_not_undo_the_batch(db, monkeypatch):
    def broken(session, blood_request, matches):
        raise RuntimeError("push service down")

    monkeypatch.setattr(matching, "notify_batch", broken)
    blood_request = matching_request(db)
    donor = donor_at(db, 1)

    outcome = start_matching(db, blood_request, now=NOW)

    assert outcome.status == BatchStatus.CREATED
    assert matched_donor_ids(db, blood_request) == {donor.id}
    db.refresh(blood_request)
    assert blood_request.current_batch == 1


def test_starting_twice_creates_only_one_batch(db, monkeypatch):
    sent = []
    monkeypatch.setattr(
        matching, "notify_batch", lambda session, blood_request, matches: sent.append(1)
    )
    blood_request = matching_request(db)
    donor_at(db, 1)
    first = start_matching(db, blood_request, now=NOW)
    donor_at(db, 2)  # would be found by a second batch
    second = start_matching(db, blood_request, now=NOW)
    assert first.status == BatchStatus.CREATED
    assert second.status == BatchStatus.ALREADY_CLAIMED
    assert len(matched_donor_ids(db, blood_request)) == 1
    assert sent == [1]


def test_no_eligible_donors_ends_the_request_as_unfulfilled(db):
    blood_request = matching_request(db)
    outcome = start_matching(db, blood_request, now=NOW)
    db.refresh(blood_request)
    assert outcome.status == BatchStatus.NO_ELIGIBLE_DONORS
    assert blood_request.status == S.UNFULFILLED


def test_the_unfulfilled_note_explains_why(db):
    blood_request = matching_request(db)
    donor_at(db, 1, weight_kg=45.0)
    donor_at(db, 2, weight_kg=40.0)
    start_matching(db, blood_request, now=NOW)
    [row] = db.scalars(
        select(RequestStatusHistory).where(
            RequestStatusHistory.request_id == blood_request.id
        )
    )
    assert row.from_status == S.MATCHING_DONORS
    assert row.to_status == S.UNFULFILLED
    assert row.changed_by is None
    assert row.note == "No eligible donors within 25 km (2 underweight)"


def test_the_unfulfilled_note_when_there_were_no_candidates_at_all(db):
    blood_request = matching_request(db)
    start_matching(db, blood_request, now=NOW)
    [row] = db.scalars(
        select(RequestStatusHistory).where(
            RequestStatusHistory.request_id == blood_request.id
        )
    )
    assert row.note == "No eligible donors within 25 km"


def test_a_request_that_is_not_matching_is_left_alone(db):
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.PENDING_BLOOD_BANK
    )
    donor_at(db, 1)
    outcome = start_matching(db, blood_request, now=NOW)
    db.refresh(blood_request)
    assert outcome.status == BatchStatus.NOT_MATCHING
    assert blood_request.status == S.PENDING_BLOOD_BANK
    assert matched_donor_ids(db, blood_request) == set()


# ===================================================== the real flows end to end


def paused_bank_hospital(db, user=None):
    return make_hospital(db, user=user, blood_bank=make_blood_bank(db, is_active=False))


REQUEST_DATA = BloodRequestCreate(blood_type=B.O_POS, units_needed=1, urgency="urgent")


def test_a_request_to_an_unavailable_blood_bank_starts_matching_for_real(db):
    hospital = paused_bank_hospital(db)
    donor = donor_at(db, 1)
    blood_request = create_blood_request(db, hospital, REQUEST_DATA, now=NOW)
    assert blood_request.status == S.MATCHING_DONORS
    assert blood_request.current_batch == 1
    assert blood_request.donor_deadline is not None
    assert matched_donor_ids(db, blood_request) == {donor.id}


def test_a_request_that_nobody_can_serve_comes_back_unfulfilled(db):
    blood_request = create_blood_request(
        db, paused_bank_hospital(db), REQUEST_DATA, now=NOW
    )
    assert blood_request.status == S.UNFULFILLED


def test_the_response_to_a_request_nobody_can_serve_says_unfulfilled(client, db):
    user = make_user(db, UserRole.HOSPITAL)
    paused_bank_hospital(db, user=user)
    response = client.post(
        "/v1/hospitals/requests",
        json={"blood_type": "O+", "units_needed": 1, "urgency": "critical"},
        headers=auth_headers(user),
    )
    assert response.status_code == 201
    assert response.json()["data"]["status"] == "unfulfilled"


def test_the_sweeper_starts_matching_after_a_blood_bank_timeout(db):
    hospital = make_hospital(db)
    blood_request = make_blood_request(
        db, hospital=hospital, response_deadline=NOW - timedelta(minutes=5)
    )
    donor = donor_at(db, 1)
    assert process_expired_response_deadlines(db, now=NOW) == 1
    db.refresh(blood_request)
    assert blood_request.status == S.MATCHING_DONORS
    assert blood_request.current_batch == 1
    assert matched_donor_ids(db, blood_request) == {donor.id}


def test_the_sweeper_ends_the_request_when_there_are_no_donors(db):
    hospital = make_hospital(db)
    blood_request = make_blood_request(
        db, hospital=hospital, response_deadline=NOW - timedelta(minutes=5)
    )
    assert process_expired_response_deadlines(db, now=NOW) == 1
    db.refresh(blood_request)
    assert blood_request.status == S.UNFULFILLED
    rows = db.scalars(
        select(RequestStatusHistory).where(
            RequestStatusHistory.request_id == blood_request.id
        )
    )
    assert {(row.from_status, row.to_status) for row in rows} == {
        (S.PENDING_BLOOD_BANK, S.MATCHING_DONORS),
        (S.MATCHING_DONORS, S.UNFULFILLED),
    }
