from types import SimpleNamespace

from sqlalchemy import select

from app.models.enums import BloodType as B
from app.models.enums import MatchStatus as M
from app.models.enums import RequestStatus as S
from app.models.enums import UserRole
from app.models.notification import Notification
from app.services import donor_notifications
from app.services.donor_notifications import (
    MAX_HOSPITAL_NAME_LENGTH,
    RELEASE_NOTIFICATION_TYPE,
    add_release_notifications,
    build_release_message,
    notify_release,
)
from app.services.push import PushNotConfiguredError
from tests.factories import (
    make_blood_request,
    make_device,
    make_donor,
    make_hospital,
    make_match,
    make_user,
)

FULFILLED = donor_notifications.CloseReason.FULFILLED
CANCELLED = donor_notifications.CloseReason.CANCELLED


class FakeClient:
    def __init__(self):
        self.calls = []

    def send(self, token, title, body, data, *, ttl):
        self.calls.append(
            SimpleNamespace(token=token, title=title, body=body, data=data, ttl=ttl)
        )


def closed_request(db, *, hospital_name="Black Lion Hospital", blood_type=B.A_POS):
    hospital = make_hospital(db, name=hospital_name)
    return make_blood_request(
        db, hospital=hospital, status=S.FULFILLED, blood_type=blood_type
    )


def released_donor(db, blood_request, *, with_device=True, number=1):
    user = make_user(db, UserRole.DONOR)
    donor = make_donor(db, user=user)
    if with_device:
        make_device(db, user=user, token=f"push-token-{number:02d}-" + "x" * 40)
    return user, make_match(
        db, blood_request=blood_request, donor=donor, status=M.RELEASED
    )


def test_the_message_for_a_fulfilled_request():
    title, body = build_release_message(
        FULFILLED, blood_type=B.A_POS, hospital_name="Black Lion Hospital"
    )
    assert title == "Request closed: enough donors"
    assert body == (
        "Black Lion Hospital has all the A+ blood it needs. Thank you for responding, you no longer need to come."
    )


def test_the_message_for_a_cancelled_request():
    title, body = build_release_message(
        CANCELLED, blood_type=B.O_NEG, hospital_name="Black Lion Hospital"
    )
    assert title == "Request cancelled"
    assert (
        body
        == "Black Lion Hospital cancelled its O- request. Thank you for responding, you no longer need to come."
    )


def test_a_very_long_hospital_name_is_shortened():
    _, body = build_release_message(
        FULFILLED, blood_type=B.A_POS, hospital_name="H" * 200
    )
    shortened = body.split(" has all")[0]
    assert len(shortened) == MAX_HOSPITAL_NAME_LENGTH
    assert shortened.endswith("…")


def test_each_released_donor_gets_one_in_app_notification(db):
    blood_request = closed_request(db)
    first_user, first = released_donor(db, blood_request, number=1)
    second_user, second = released_donor(db, blood_request, number=2)
    rows = add_release_notifications(db, blood_request, [first, second], FULFILLED)
    stored = list(db.scalars(select(Notification)))
    assert len(rows) == len(stored) == 2
    assert {row.user_id for row in stored} == {first_user.id, second_user.id}
    assert {row.type for row in stored} == {RELEASE_NOTIFICATION_TYPE}
    assert {row.related_request_id for row in stored} == {blood_request.id}
    assert all(row.is_read is False for row in stored)


def test_no_released_donors_means_no_notifications(db):
    blood_request = closed_request(db)
    assert add_release_notifications(db, blood_request, [], FULFILLED) == []
    assert notify_release(db, blood_request, [], FULFILLED).sent == 0
    assert list(db.scalars(select(Notification))) == []


def test_the_push_goes_to_every_device_with_the_ids_and_the_reason(db):
    blood_request = closed_request(db)
    _, first = released_donor(db, blood_request, number=1)
    _, second = released_donor(db, blood_request, number=2)
    client = FakeClient()
    summary = notify_release(
        db, blood_request, [first, second], CANCELLED, client=client
    )
    assert summary.sent == 2
    assert {call.data["match_id"] for call in client.calls} == {
        str(first.id),
        str(second.id),
    }
    for call in client.calls:
        assert call.title == "Request cancelled"
        assert call.data["type"] == RELEASE_NOTIFICATION_TYPE
        assert call.data["reason"] == "cancelled"
        assert call.data["request_id"] == str(blood_request.id)


def test_a_donor_without_a_device_is_skipped_and_counted(db):
    blood_request = closed_request(db)
    _, with_device = released_donor(db, blood_request, number=1)
    _, without = released_donor(db, blood_request, with_device=False)
    client = FakeClient()
    summary = notify_release(
        db, blood_request, [with_device, without], FULFILLED, client=client
    )
    assert len(client.calls) == 1
    assert (summary.sent, summary.donors_without_devices) == (1, 1)


def test_missing_push_configuration_skips_the_push_without_an_error(db, monkeypatch):
    calls = []

    def not_configured():
        calls.append(1)
        raise PushNotConfiguredError("FIREBASE_CREDENTIALS_PATH is not set")

    monkeypatch.setattr(donor_notifications, "get_push_client", not_configured)
    blood_request = closed_request(db)
    matches = [released_donor(db, blood_request, number=number)[1] for number in (1, 2)]
    summary = notify_release(db, blood_request, matches, FULFILLED)
    assert summary.sent == 0
    assert summary.donors_not_configured == 2
    assert len(calls) == 1  # asked once, not once per donor


def test_one_failing_donor_does_not_stop_the_next(db, monkeypatch):
    real_send = donor_notifications.send_push_to_user
    attempts = []

    def flaky(session, user_id, title, body, **kwargs):
        attempts.append(user_id)
        if len(attempts) == 1:
            raise RuntimeError("database hiccup")
        return real_send(session, user_id, title, body, **kwargs)

    monkeypatch.setattr(donor_notifications, "send_push_to_user", flaky)
    blood_request = closed_request(db)
    matches = [released_donor(db, blood_request, number=number)[1] for number in (1, 2)]
    client = FakeClient()
    summary = notify_release(db, blood_request, matches, FULFILLED, client=client)
    assert summary.donors_errored == 1
    assert summary.sent == 1
    assert len(client.calls) == 1
