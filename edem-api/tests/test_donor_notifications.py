import logging
import re
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from app.core.config import get_settings
from app.models.device_token import DeviceToken
from app.models.enums import BloodType as B
from app.models.enums import RequestStatus as S
from app.models.enums import Urgency as U
from app.models.enums import UserRole
from app.models.match import Match
from app.models.notification import Notification
from app.services import donor_notifications, matching
from app.services.donor_notifications import (
    MAX_HOSPITAL_NAME_LENGTH,
    add_batch_notifications,
    build_message,
    format_distance,
    notify_batch,
)
from app.services.matching import BatchStatus, create_next_batch, start_matching
from app.services.push import PushNotConfiguredError
from app.services.sweeper import process_expired_response_deadlines
from tests.factories import (
    auth_headers,
    make_blood_bank,
    make_blood_request,
    make_device,
    make_donor,
    make_hospital,
    make_match,
    make_user,
)

NOW = datetime(2026, 11, 20, 10, 0, tzinfo=UTC)
SENT_AT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+00:00")


class FakeFirebaseError(Exception):
    def __init__(self, code, message="details"):
        super().__init__(message)
        self.code = code


class FakeClient:
    def __init__(self, errors=None):
        self.errors = errors or {}
        self.calls = []

    def send(self, token, title, body, data, *, ttl):
        self.calls.append(
            SimpleNamespace(token=token, title=title, body=body, data=data, ttl=ttl)
        )
        if token in self.errors:
            raise self.errors[token]


@pytest.fixture(autouse=True)
def fixed_settings(monkeypatch):
    """The same settings everywhere, whatever is in your .env."""
    settings = get_settings().model_copy(
        update={
            "DONOR_RESPONSE_TIMEOUT_MINUTES": 6,
            "DONORS_PER_BATCH": 15,
            "MAX_BATCHES": 3,
            "MAX_MATCHING_RADIUS_KM": 25,
        }
    )
    monkeypatch.setattr(donor_notifications, "get_settings", lambda: settings)
    monkeypatch.setattr(matching, "get_settings", lambda: settings)


def token(number: int) -> str:
    return f"push-token-{number:02d}-" + "x" * 40


def donor_with_devices(db, tokens=(), **donor_options):
    user = make_user(db, UserRole.DONOR)
    donor = make_donor(db, user=user, **donor_options)
    devices = [make_device(db, user=user, token=value) for value in tokens]
    return donor, user, devices


def batch(
    db,
    donors,
    *,
    urgency=U.URGENT,
    units_needed=2,
    hospital_name="Tikur Anbessa Hospital",
    notes=None,
):
    """A request in matching_donors with one match per donor (distances 2.5, 3.5, 4.5 ... km)."""
    hospital = make_hospital(db, name=hospital_name)
    blood_request = make_blood_request(
        db,
        hospital=hospital,
        status=S.MATCHING_DONORS,
        urgency=urgency,
        units_needed=units_needed,
        notes=notes,
    )
    matches = [
        make_match(
            db, blood_request=blood_request, donor=donor, distance_km=2.5 + index
        )
        for index, donor in enumerate(donors)
    ]
    return blood_request, matches


def count(db, model) -> int:
    return db.scalar(select(func.count()).select_from(model))


def stored_tokens(db) -> set[str]:
    return set(db.scalars(select(DeviceToken.token)))


# ===================================================== building the message


@pytest.mark.parametrize(
    "urgency,expected",
    [
        (U.NORMAL, "O+ blood needed"),
        (U.URGENT, "Urgent: O+ blood needed"),
        (U.CRITICAL, "CRITICAL: O+ blood needed"),
    ],
)
def test_the_title_shows_the_urgency(urgency, expected):
    title, _ = build_message(
        blood_type=B.O_POS,
        urgency=urgency,
        units_remaining=2,
        hospital_name="H",
        distance_km=3.0,
    )
    assert title == expected


@pytest.mark.parametrize(
    "blood_type", list(B), ids=[blood_type.value for blood_type in B]
)
def test_the_title_names_the_blood_type(blood_type):
    title, _ = build_message(
        blood_type=blood_type,
        urgency=U.NORMAL,
        units_remaining=2,
        hospital_name="H",
        distance_km=3.0,
    )
    assert title == f"{blood_type.value} blood needed"


@pytest.mark.parametrize(
    "units,expected",
    [(1, "1 unit needed"), (2, "2 units needed"), (5, "5 units needed")],
)
def test_the_body_gives_the_hospital_the_distance_and_the_units_still_needed(
    units, expected
):
    _, body = build_message(
        blood_type=B.A_POS,
        urgency=U.URGENT,
        units_remaining=units,
        hospital_name="Black Lion Hospital",
        distance_km=3.46,
    )
    assert body == f"Black Lion Hospital, 3.5 km away. {expected}."


def test_a_very_long_hospital_name_is_shortened():
    _, body = build_message(
        blood_type=B.A_POS,
        urgency=U.URGENT,
        units_remaining=1,
        hospital_name="H" * 200,
        distance_km=3.0,
    )
    shortened = body.split(", ")[0]
    assert len(shortened) == MAX_HOSPITAL_NAME_LENGTH
    assert shortened.endswith("…")


def test_a_short_hospital_name_is_kept_as_it_is():
    _, body = build_message(
        blood_type=B.A_POS,
        urgency=U.URGENT,
        units_remaining=1,
        hospital_name="St. Paul's",
        distance_km=3.0,
    )
    assert body.startswith("St. Paul's, ")


@pytest.mark.parametrize(
    "km,expected",
    [
        (0.0, "under 0.1 km"),
        (0.04, "under 0.1 km"),
        (0.1, "0.1 km"),
        (3.46, "3.5 km"),
        (24.99, "25.0 km"),
    ],
)
def test_distances_are_shown_with_one_decimal(km, expected):
    assert format_distance(km) == expected


# ============================================== in-app notifications


def test_each_donor_of_the_batch_gets_one_in_app_notification(db):
    donors = [make_donor(db) for _ in range(3)]
    blood_request, matches = batch(db, donors, urgency=U.CRITICAL, units_needed=3)
    rows = add_batch_notifications(db, blood_request, matches)
    stored = list(db.scalars(select(Notification)))
    assert len(rows) == len(stored) == 3
    assert {row.user_id for row in stored} == {donor.user_id for donor in donors}
    for row in stored:
        assert row.type == "blood_request"
        assert row.related_request_id == blood_request.id
        assert row.is_read is False
        assert row.title == "CRITICAL: O+ blood needed"


def test_donors_outside_the_batch_get_nothing(db):
    in_batch, outside = make_donor(db), make_donor(db)
    blood_request, matches = batch(db, [in_batch])
    add_batch_notifications(db, blood_request, matches)
    assert {row.user_id for row in db.scalars(select(Notification))} == {
        in_batch.user_id
    }
    assert outside.user_id not in {
        row.user_id for row in db.scalars(select(Notification))
    }


def test_the_in_app_text_is_the_text_of_the_push(db):
    donor = make_donor(db)
    blood_request, [match] = batch(
        db, [donor], units_needed=2, hospital_name="Black Lion Hospital"
    )
    [row] = add_batch_notifications(db, blood_request, [match])
    title, body = build_message(
        blood_type=B.O_POS,
        urgency=U.URGENT,
        units_remaining=2,
        hospital_name="Black Lion Hospital",
        distance_km=match.distance_km,
    )
    assert (row.title, row.message) == (title, body)


def test_the_request_notes_never_reach_a_donor(db):
    donor = make_donor(db)
    blood_request, matches = batch(db, [donor], notes="Patient: confidential details")
    add_batch_notifications(db, blood_request, matches)
    [row] = db.scalars(select(Notification))
    assert "confidential" not in row.title + row.message


def test_the_notifications_are_part_of_the_batch_transaction(db):
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS
    )
    make_donor(db)
    outcome = create_next_batch(db, blood_request.id, now=NOW)
    assert outcome.status == BatchStatus.CREATED
    db.rollback()  # the caller did not commit
    assert count(db, Match) == 0
    assert count(db, Notification) == 0


def test_the_notifications_are_saved_together_with_the_batch(db):
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS
    )
    make_donor(db)
    create_next_batch(db, blood_request.id, now=NOW)
    db.commit()
    assert count(db, Match) == 1
    assert count(db, Notification) == 1


def test_start_matching_creates_a_notification_for_every_donor_of_the_first_batch(db):
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS
    )
    donors = [make_donor(db) for _ in range(2)]
    start_matching(db, blood_request, now=NOW)
    assert {row.user_id for row in db.scalars(select(Notification))} == {
        donor.user_id for donor in donors
    }


def test_only_the_hospital_is_notified_when_nobody_is_eligible(db):
    hospital = make_hospital(db)
    blood_request = make_blood_request(db, hospital=hospital, status=S.MATCHING_DONORS)
    start_matching(db, blood_request, now=NOW)
    [row] = db.scalars(select(Notification))
    assert row.user_id == hospital.user_id
    assert row.type == "request_unfulfilled"


def test_an_empty_batch_adds_nothing(db):
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS
    )
    assert add_batch_notifications(db, blood_request, []) == []
    assert count(db, Notification) == 0


def test_a_second_batch_notifies_only_the_new_donors(db):
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS
    )
    first = make_donor(db)
    create_next_batch(db, blood_request.id, now=NOW)
    second = make_donor(db)
    create_next_batch(db, blood_request.id, now=NOW + timedelta(minutes=6))
    db.commit()
    users = [row.user_id for row in db.scalars(select(Notification))]
    assert sorted(users) == sorted([first.user_id, second.user_id])


# ============================================================ push messages


def test_a_push_goes_to_every_device_of_every_donor_in_the_batch(db):
    first, _, _ = donor_with_devices(db, [token(1), token(2)])
    second, _, _ = donor_with_devices(db, [token(3)])
    blood_request, matches = batch(db, [first, second])
    client = FakeClient()
    summary = notify_batch(db, blood_request, matches, client=client)
    assert sorted(call.token for call in client.calls) == sorted(
        [token(1), token(2), token(3)]
    )
    assert summary.sent == 3


def test_the_push_carries_the_message_the_ids_and_the_time_limit(db):
    donor, _, _ = donor_with_devices(db, [token(1)])
    blood_request, [match] = batch(
        db,
        [donor],
        urgency=U.CRITICAL,
        units_needed=3,
        hospital_name="Black Lion Hospital",
    )
    client = FakeClient()
    notify_batch(db, blood_request, [match], client=client)
    [call] = client.calls
    assert call.title == "CRITICAL: O+ blood needed"
    assert call.body == "Black Lion Hospital, 2.5 km away. 3 units needed."
    assert call.ttl == timedelta(minutes=6)
    assert set(call.data) == {"type", "request_id", "match_id", "sent_at"}
    assert call.data["type"] == "blood_request"
    assert call.data["request_id"] == str(blood_request.id)
    assert call.data["match_id"] == str(match.id)


def test_the_push_text_is_the_text_of_the_in_app_notification(db):
    donor, _, _ = donor_with_devices(db, [token(1)])
    blood_request, matches = batch(db, [donor])
    [row] = add_batch_notifications(db, blood_request, matches)
    client = FakeClient()
    notify_batch(db, blood_request, matches, client=client)
    assert (client.calls[0].title, client.calls[0].body) == (row.title, row.message)


def test_a_donor_without_a_device_is_skipped_and_counted(db):
    with_device, _, _ = donor_with_devices(db, [token(1)])
    without = make_donor(db)
    blood_request, matches = batch(db, [with_device, without])
    client = FakeClient()
    summary = notify_batch(db, blood_request, matches, client=client)
    assert len(client.calls) == 1
    assert (summary.sent, summary.donors_without_devices) == (1, 1)


def test_the_push_service_is_not_needed_when_nobody_has_a_device(db, monkeypatch):
    def must_not_be_called():
        raise AssertionError(
            "the push client was requested although nobody has a device"
        )

    monkeypatch.setattr(donor_notifications, "get_push_client", must_not_be_called)
    blood_request, matches = batch(db, [make_donor(db)])
    summary = notify_batch(db, blood_request, matches)
    assert summary.donors_without_devices == 1


def test_only_the_devices_of_the_matched_donor_are_used(db):
    donor, _, _ = donor_with_devices(db, [token(1)])
    stranger = make_user(db, UserRole.DONOR)
    make_device(db, user=stranger, token=token(9))
    blood_request, matches = batch(db, [donor])
    client = FakeClient()
    notify_batch(db, blood_request, matches, client=client)
    assert [call.token for call in client.calls] == [token(1)]


def test_one_failing_donor_does_not_stop_the_others(db):
    donors = [donor_with_devices(db, [token(number)])[0] for number in (1, 2, 3)]
    blood_request, matches = batch(db, donors)
    client = FakeClient({token(1): FakeFirebaseError("UNAVAILABLE")})
    summary = notify_batch(db, blood_request, matches, client=client)
    assert len(client.calls) == 3
    assert (summary.sent, summary.retryable) == (2, 1)


def test_a_dead_token_is_removed_and_the_in_app_notification_stays(db):
    donor, _, _ = donor_with_devices(db, [token(1)])
    blood_request, matches = batch(db, [donor])
    add_batch_notifications(db, blood_request, matches)
    client = FakeClient({token(1): FakeFirebaseError("NOT_FOUND")})
    summary = notify_batch(db, blood_request, matches, client=client)
    assert summary.removed == 1
    assert stored_tokens(db) == set()
    assert count(db, Notification) == 1


def test_a_temporary_failure_keeps_the_token(db):
    donor, _, _ = donor_with_devices(db, [token(1)])
    blood_request, matches = batch(db, [donor])
    client = FakeClient({token(1): FakeFirebaseError("INTERNAL")})
    summary = notify_batch(db, blood_request, matches, client=client)
    assert (summary.retryable, summary.removed) == (1, 0)
    assert stored_tokens(db) == {token(1)}


def test_missing_push_configuration_skips_the_push_but_keeps_the_in_app_notification(
    db, monkeypatch
):
    calls = []

    def not_configured():
        calls.append(1)
        raise PushNotConfiguredError("FIREBASE_CREDENTIALS_PATH is not set")

    monkeypatch.setattr(donor_notifications, "get_push_client", not_configured)
    donors = [donor_with_devices(db, [token(number)])[0] for number in (1, 2)]
    blood_request, matches = batch(db, donors)
    add_batch_notifications(db, blood_request, matches)

    summary = notify_batch(db, blood_request, matches)

    assert summary.sent == 0
    assert summary.donors_not_configured == 2
    assert len(calls) == 1  # asked once, not once per donor
    assert count(db, Notification) == 2


def test_an_unexpected_error_for_one_donor_does_not_stop_the_next(db, monkeypatch):
    real_send = donor_notifications.send_push_to_user
    attempts = []

    def flaky(session, user_id, title, body, **kwargs):
        attempts.append(user_id)
        if len(attempts) == 1:
            raise RuntimeError("database hiccup")
        return real_send(session, user_id, title, body, **kwargs)

    monkeypatch.setattr(donor_notifications, "send_push_to_user", flaky)
    donors = [donor_with_devices(db, [token(number)])[0] for number in (1, 2)]
    blood_request, matches = batch(db, donors)
    client = FakeClient()
    summary = notify_batch(db, blood_request, matches, client=client)
    assert summary.donors_errored == 1
    assert summary.sent == 1
    assert len(client.calls) == 1


def test_tokens_and_donor_names_never_appear_in_the_log(db, caplog):
    donor, _, _ = donor_with_devices(db, [token(1)], full_name="Abebe Kebede")
    blood_request, matches = batch(db, [donor])
    client = FakeClient({token(1): FakeFirebaseError("UNAVAILABLE")})
    with caplog.at_level(logging.DEBUG):
        notify_batch(db, blood_request, matches, client=client)
    assert caplog.text
    assert token(1) not in caplog.text
    assert "Abebe Kebede" not in caplog.text


def test_the_summary_counts_every_kind_of_outcome(db):
    sent, _, _ = donor_with_devices(db, [token(1)])
    dead, _, _ = donor_with_devices(db, [token(2)])
    retry, _, _ = donor_with_devices(db, [token(3)])
    failed, _, _ = donor_with_devices(db, [token(4)])
    nobody = make_donor(db)
    blood_request, matches = batch(db, [sent, dead, retry, failed, nobody])
    client = FakeClient(
        {
            token(2): FakeFirebaseError("NOT_FOUND"),
            token(3): FakeFirebaseError("UNAVAILABLE"),
            token(4): FakeFirebaseError("UNAUTHENTICATED"),
        }
    )
    summary = notify_batch(db, blood_request, matches, client=client)
    assert (summary.sent, summary.removed, summary.retryable, summary.failed) == (
        1,
        1,
        1,
        1,
    )
    assert summary.donors_without_devices == 1


def test_the_send_time_in_the_push_is_current_and_has_millisecond_precision(db):
    donor, _, _ = donor_with_devices(db, [token(1)])
    blood_request, matches = batch(db, [donor])
    client = FakeClient()
    notify_batch(db, blood_request, matches, client=client)
    sent_at = client.calls[0].data["sent_at"]
    assert SENT_AT.fullmatch(sent_at)
    assert (
        abs((datetime.now(UTC) - datetime.fromisoformat(sent_at)).total_seconds()) < 10
    )


# ===================================================== the whole flows


def test_start_matching_pushes_to_the_donors_of_the_first_batch(db, monkeypatch):
    client = FakeClient()
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: client)
    donor_with_devices(db, [token(1)])
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS, units_needed=2
    )
    start_matching(db, blood_request, now=NOW)
    [call] = client.calls
    assert call.token == token(1)
    assert call.data["request_id"] == str(blood_request.id)


def test_a_push_failure_does_not_undo_the_batch_or_the_in_app_notification(
    db, monkeypatch
):
    def broken(*args, **kwargs):
        raise RuntimeError("push service down")

    monkeypatch.setattr(donor_notifications, "send_push_to_user", broken)
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: FakeClient())
    donor_with_devices(db, [token(1)])
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS
    )
    outcome = start_matching(db, blood_request, now=NOW)
    assert outcome.status == BatchStatus.CREATED
    assert count(db, Match) == 1
    assert count(db, Notification) == 1


def test_a_request_to_an_unavailable_blood_bank_reaches_the_donors_phone(
    client, db, monkeypatch
):
    fake = FakeClient()
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: fake)
    _, donor_user, _ = donor_with_devices(db, [token(1)])
    hospital_user = make_user(db, UserRole.HOSPITAL)
    make_hospital(
        db,
        user=hospital_user,
        blood_bank=make_blood_bank(db, is_active=False),
        name="Tikur Anbessa Hospital",
    )

    response = client.post(
        "/v1/hospitals/requests",
        json={"blood_type": "O+", "units_needed": 2, "urgency": "critical"},
        headers=auth_headers(hospital_user),
    )

    assert response.status_code == 201
    [call] = fake.calls
    assert call.title == "CRITICAL: O+ blood needed"
    assert call.body.startswith("Tikur Anbessa Hospital, ")
    listed = client.get(
        "/v1/donors/requests?open_only=true", headers=auth_headers(donor_user)
    ).json()["data"]["items"]
    assert len(listed) == 1
    assert listed[0]["match_id"] == call.data["match_id"]
    assert listed[0]["request"]["id"] == call.data["request_id"]
    assert listed[0]["can_respond"] is True


def test_a_blood_bank_timeout_ends_with_a_push_to_the_donors(db, monkeypatch):
    client = FakeClient()
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: client)
    donor_with_devices(db, [token(1)])
    make_blood_request(
        db, hospital=make_hospital(db), response_deadline=NOW - timedelta(minutes=5)
    )
    assert process_expired_response_deadlines(db, now=NOW) == 1
    assert [call.token for call in client.calls] == [token(1)]


def test_a_donor_whose_phone_is_gone_still_has_the_in_app_notification(db, monkeypatch):
    client = FakeClient({token(1): FakeFirebaseError("NOT_FOUND")})
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: client)
    donor_with_devices(db, [token(1)])
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.MATCHING_DONORS
    )
    start_matching(db, blood_request, now=NOW)
    assert stored_tokens(db) == set()
    assert count(db, Notification) == 1
    assert count(db, Match) == 1
