import uuid
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import event, select

from app.core.config import get_settings
from app.models.enums import ApprovalStatus, UserRole
from app.models.enums import MatchStatus as M
from app.models.enums import RequestStatus as S
from app.models.enums import VerificationStatus as V
from app.models.match import Match
from app.models.notification import Notification
from app.models.request_status_history import RequestStatusHistory
from app.services import donor_notifications, escalation, hospital_actions, matching
from app.services.escalation import process_donor_deadlines
from app.services.sweeper import SweepResult, run_sweep
from tests.factories import (
    auth_headers,
    make_blood_request,
    make_device,
    make_donor,
    make_hospital,
    make_match,
    make_user,
)

NOW = datetime(2026, 11, 20, 10, 0, tzinfo=UTC)
ACTIONS = ["arrived", "confirm", "defer"]
OTHER_ROLES = [UserRole.DONOR, UserRole.BLOOD_BANK, UserRole.ADMIN]
NOT_APPROVED = [ApprovalStatus.PENDING, ApprovalStatus.SUSPENDED]
CLOSED = [S.FULFILLED, S.CANCELLED, S.UNFULFILLED]


@pytest.fixture(autouse=True)
def fixed_settings(monkeypatch):
    settings = get_settings().model_copy(
        update={
            "MAX_BATCHES": 3,
            "DONORS_PER_BATCH": 15,
            "DONOR_RESPONSE_TIMEOUT_MINUTES": 6,
            "MAX_MATCHING_RADIUS_KM": 25,
            "ARRIVAL_WINDOW_MINUTES": 45,
        }
    )
    for module in (escalation, matching, donor_notifications):
        monkeypatch.setattr(module, "get_settings", lambda: settings)


class FakeClient:
    def __init__(self):
        self.calls = []

    def send(self, token, title, body, data, *, ttl):
        self.calls.append(
            SimpleNamespace(token=token, title=title, body=body, data=data, ttl=ttl)
        )


# ------------------------------------------------------------------ helpers


def hospital_account(db, approval=ApprovalStatus.APPROVED):
    user = make_user(db, UserRole.HOSPITAL)
    return user, make_hospital(db, user=user, approval_status=approval)


def open_request(db, hospital, *, units_needed=2, status=S.MATCHING_DONORS, **options):
    blood_request = make_blood_request(
        db, hospital=hospital, status=status, units_needed=units_needed, **options
    )
    blood_request.current_batch = 1
    db.commit()
    return blood_request


def joined(db, blood_request, status=M.ACCEPTED, donor=None):
    return make_match(
        db, blood_request=blood_request, donor=donor or make_donor(db), status=status
    )


def act(client, user, blood_request, match, action):
    return client.post(
        f"/v1/hospitals/requests/{blood_request.id}/matches/{match.id}/{action}",
        headers=auth_headers(user),
    )


def cancel(client, user, blood_request):
    return client.post(
        f"/v1/hospitals/requests/{blood_request.id}/cancel", headers=auth_headers(user)
    )


def status_of(db, obj):
    db.refresh(obj)
    return obj.status


def error_code(response) -> str:
    return response.json()["error"]["code"]


def message_of(response) -> str:
    return response.json()["error"]["message"]


def history_of(db, blood_request):
    return list(
        db.scalars(
            select(RequestStatusHistory).where(
                RequestStatusHistory.request_id == blood_request.id
            )
        )
    )


def donor_with_device(db, number=1):
    user = make_user(db, UserRole.DONOR)
    donor = make_donor(db, user=user)
    make_device(db, user=user, token=f"push-token-{number:02d}-" + "x" * 40)
    return user, donor


# ===================================================== who may use the actions


@pytest.mark.parametrize("action", ACTIONS)
@pytest.mark.parametrize("role", OTHER_ROLES)
def test_other_roles_cannot_use_the_donor_actions(client, db, role, action):
    _, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    match = joined(db, blood_request)
    response = act(client, make_user(db, role), blood_request, match, action)
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"
    assert status_of(db, match) == M.ACCEPTED


@pytest.mark.parametrize("action", ACTIONS)
@pytest.mark.parametrize("approval", NOT_APPROVED)
def test_a_hospital_that_is_not_approved_cannot_use_the_donor_actions(
    client, db, approval, action
):
    user, hospital = hospital_account(db, approval)
    blood_request = open_request(db, hospital)
    match = joined(db, blood_request)
    response = act(client, user, blood_request, match, action)
    assert response.status_code == 403
    assert error_code(response) == "ACCOUNT_NOT_APPROVED"
    assert status_of(db, match) == M.ACCEPTED


@pytest.mark.parametrize("action", ACTIONS)
def test_another_hospitals_request_is_forbidden(client, db, action):
    user, _ = hospital_account(db)
    _, other = hospital_account(db)
    blood_request = open_request(db, other)
    match = joined(db, blood_request)
    response = act(client, user, blood_request, match, action)
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"
    assert status_of(db, match) == M.ACCEPTED


@pytest.mark.parametrize("action", ACTIONS)
def test_the_donor_actions_require_a_login(client, db, action):
    _, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    match = joined(db, blood_request)
    response = client.post(
        f"/v1/hospitals/requests/{blood_request.id}/matches/{match.id}/{action}"
    )
    assert response.status_code == 401


@pytest.mark.parametrize("action", ACTIONS)
def test_an_unknown_request_is_not_found(client, db, action):
    user, _ = hospital_account(db)
    response = client.post(
        f"/v1/hospitals/requests/{uuid.uuid4()}/matches/{uuid.uuid4()}/{action}",
        headers=auth_headers(user),
    )
    assert response.status_code == 404
    assert error_code(response) == "NOT_FOUND"


@pytest.mark.parametrize("action", ACTIONS)
def test_an_unknown_match_is_not_found(client, db, action):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    response = client.post(
        f"/v1/hospitals/requests/{blood_request.id}/matches/{uuid.uuid4()}/{action}",
        headers=auth_headers(user),
    )
    assert response.status_code == 404
    assert error_code(response) == "NOT_FOUND"


@pytest.mark.parametrize("action", ACTIONS)
def test_a_match_of_another_request_is_not_found(client, db, action):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    other_request = open_request(db, hospital)
    foreign = joined(db, other_request)
    response = act(client, user, blood_request, foreign, action)
    assert response.status_code == 404
    assert status_of(db, foreign) == M.ACCEPTED


@pytest.mark.parametrize("action", ACTIONS)
def test_malformed_ids_are_rejected(client, db, action):
    user, _ = hospital_account(db)
    response = client.post(
        f"/v1/hospitals/requests/not-a-uuid/matches/also-bad/{action}",
        headers=auth_headers(user),
    )
    assert response.status_code == 422
    assert error_code(response) == "VALIDATION_ERROR"


# ============================================================== marking arrival

ARRIVED_BLOCKED = [
    M.NOTIFIED,
    M.DECLINED,
    M.EXPIRED,
    M.DONATED,
    M.DEFERRED,
    M.NO_SHOW,
    M.RELEASED,
]


def test_a_hospital_marks_an_accepted_donor_as_arrived(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    match = joined(db, blood_request, donor=make_donor(db, full_name="Abebe Kebede"))
    response = act(client, user, blood_request, match, "arrived")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["match"]["status"] == "arrived"
    assert data["match"]["arrived_at"] is not None
    assert data["match"]["donor"]["full_name"] == "Abebe Kebede"
    assert data["request"]["id"] == str(blood_request.id)
    assert status_of(db, match) == M.ARRIVED


def test_marking_arrival_twice_is_harmless(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    match = joined(db, blood_request)
    first = act(client, user, blood_request, match, "arrived")
    second = act(client, user, blood_request, match, "arrived")
    assert first.status_code == second.status_code == 200
    assert "already" in second.json()["message"]
    assert (
        second.json()["data"]["match"]["arrived_at"]
        == first.json()["data"]["match"]["arrived_at"]
    )


@pytest.mark.parametrize("match_status", ARRIVED_BLOCKED)
def test_only_an_accepted_donor_can_be_marked_as_arrived(client, db, match_status):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    match = joined(db, blood_request, match_status)
    response = act(client, user, blood_request, match, "arrived")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert status_of(db, match) == match_status


@pytest.mark.parametrize("request_status", CLOSED)
def test_nobody_can_be_marked_as_arrived_on_a_closed_request(
    client, db, request_status
):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, status=request_status)
    match = joined(db, blood_request)
    response = act(client, user, blood_request, match, "arrived")
    assert response.status_code == 409
    assert "no longer open" in message_of(response)
    assert status_of(db, match) == M.ACCEPTED


# ================================================================== deferring

DEFER_BLOCKED = [M.NOTIFIED, M.DECLINED, M.EXPIRED, M.DONATED, M.NO_SHOW, M.RELEASED]


@pytest.mark.parametrize("start", [M.ACCEPTED, M.ARRIVED])
def test_a_hospital_defers_a_donor_and_leaves_their_record_alone(client, db, start):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    donor = make_donor(
        db, full_name="Abebe Kebede", last_donation_date=date(2026, 1, 1)
    )
    match = joined(db, blood_request, start, donor)
    response = act(client, user, blood_request, match, "defer")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["match"]["status"] == "deferred"
    assert (
        data["match"]["donor"]["full_name"] == "Abebe Kebede"
    )  # still dealt with in person
    assert data["request"]["units_confirmed"] == 0
    db.refresh(donor)
    assert donor.last_donation_date == date(2026, 1, 1)


def test_deferring_twice_is_harmless(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    match = joined(db, blood_request)
    first = act(client, user, blood_request, match, "defer")
    second = act(client, user, blood_request, match, "defer")
    assert first.status_code == second.status_code == 200
    assert "already" in second.json()["message"]


@pytest.mark.parametrize("match_status", DEFER_BLOCKED)
def test_a_donor_in_this_status_cannot_be_deferred(client, db, match_status):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    match = joined(db, blood_request, match_status)
    response = act(client, user, blood_request, match, "defer")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert status_of(db, match) == match_status


def test_nobody_can_be_deferred_on_a_closed_request(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, status=S.FULFILLED)
    match = joined(db, blood_request)
    response = act(client, user, blood_request, match, "defer")
    assert response.status_code == 409
    assert "no longer open" in message_of(response)


def test_deferring_the_only_donor_asks_the_next_donors(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=1)
    match = joined(db, blood_request, M.ARRIVED)
    fresh = make_donor(db)
    assert act(client, user, blood_request, match, "defer").status_code == 200
    assert process_donor_deadlines(db) == 1
    [new] = db.scalars(
        select(Match).where(
            Match.request_id == blood_request.id, Match.batch_number == 2
        )
    )
    assert new.donor_id == fresh.id


# ========================================================== confirming a donation

CONFIRM_BLOCKED = [M.NOTIFIED, M.DECLINED, M.EXPIRED, M.DEFERRED, M.NO_SHOW, M.RELEASED]


def test_confirming_a_donation_records_it(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=3)
    donor = make_donor(db)
    match = joined(db, blood_request, M.ARRIVED, donor)
    response = act(client, user, blood_request, match, "confirm")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["match"]["status"] == "donated"
    assert data["match"]["donated_at"] is not None
    assert data["request"]["units_confirmed"] == 1
    assert data["request"]["units_remaining"] == 2
    assert data["request"]["status"] == "matching_donors"
    db.refresh(donor)
    assert donor.last_donation_date == datetime.now(UTC).date()


def test_a_hospital_that_skipped_arrived_still_gets_the_arrival_time(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=3)
    match = joined(db, blood_request, M.ACCEPTED)
    data = act(client, user, blood_request, match, "confirm").json()["data"]
    assert data["match"]["status"] == "donated"
    assert data["match"]["arrived_at"] is not None


@pytest.mark.parametrize(
    "before,after",
    [(V.UNVERIFIED, V.VERIFIED), (V.VERIFIED, V.VERIFIED), (V.SUSPENDED, V.SUSPENDED)],
    ids=["unverified", "verified", "suspended"],
)
def test_the_first_confirmed_donation_verifies_an_unverified_donor(
    client, db, before, after
):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=3)
    donor = make_donor(db, verification_status=before)
    match = joined(db, blood_request, M.ARRIVED, donor)
    assert act(client, user, blood_request, match, "confirm").status_code == 200
    db.refresh(donor)
    assert donor.verification_status == after


def test_the_last_unit_fulfills_the_request(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=1)
    match = joined(db, blood_request, M.ARRIVED)
    data = act(client, user, blood_request, match, "confirm").json()["data"]
    assert data["request"]["status"] == "fulfilled"
    assert data["request"]["fulfilled_at"] is not None
    [row] = history_of(db, blood_request)
    assert (row.from_status, row.to_status) == (S.MATCHING_DONORS, S.FULFILLED)
    assert row.changed_by == user.id
    assert row.note == "All units confirmed"


def test_stock_and_a_donation_together_fulfill_the_request(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=2, units_from_inventory=1)
    match = joined(db, blood_request, M.ARRIVED)
    data = act(client, user, blood_request, match, "confirm").json()["data"]
    assert data["request"]["status"] == "fulfilled"
    assert data["request"]["units_remaining"] == 0


def test_fulfilling_a_request_lets_go_of_the_other_donors(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=1)
    confirmed = joined(db, blood_request, M.ARRIVED)
    others = {
        name: joined(db, blood_request, status)
        for name, status in [
            ("accepted", M.ACCEPTED),
            ("arrived", M.ARRIVED),
            ("waiting", M.NOTIFIED),
            ("declined", M.DECLINED),
            ("deferred", M.DEFERRED),
            ("donated", M.DONATED),
        ]
    }
    assert act(client, user, blood_request, confirmed, "confirm").status_code == 200
    assert {name: status_of(db, match) for name, match in others.items()} == {
        "accepted": M.RELEASED,
        "arrived": M.RELEASED,
        "waiting": M.EXPIRED,
        "declined": M.DECLINED,
        "deferred": M.DEFERRED,
        "donated": M.DONATED,
    }


def test_only_donors_who_had_accepted_are_told_in_the_app(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=1)
    accepted_user = make_user(db, UserRole.DONOR)
    joined(db, blood_request, M.ACCEPTED, make_donor(db, user=accepted_user))
    joined(db, blood_request, M.ARRIVED)
    joined(db, blood_request, M.NOTIFIED)
    confirmed = joined(db, blood_request, M.ARRIVED)
    act(client, user, blood_request, confirmed, "confirm")
    [row] = db.scalars(select(Notification))
    assert row.user_id == accepted_user.id
    assert row.type == "request_closed"
    assert row.related_request_id == blood_request.id


def test_the_accepted_donors_are_told_by_push_after_the_commit(client, db, monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: fake)
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=1)
    _, accepted = donor_with_device(db)
    joined(db, blood_request, M.ACCEPTED, accepted)
    confirmed = joined(db, blood_request, M.ARRIVED)
    act(client, user, blood_request, confirmed, "confirm")
    [call] = fake.calls
    assert call.title == "Request closed: enough donors"
    assert call.data["reason"] == "fulfilled"
    assert call.data["request_id"] == str(blood_request.id)


def test_a_push_failure_does_not_undo_the_confirmation(client, db, monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("push service down")

    monkeypatch.setattr(hospital_actions, "notify_release", broken)
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=1)
    joined(db, blood_request, M.ACCEPTED)
    confirmed = joined(db, blood_request, M.ARRIVED)
    response = act(client, user, blood_request, confirmed, "confirm")
    assert response.status_code == 200
    assert response.json()["data"]["request"]["status"] == "fulfilled"


def test_confirming_twice_counts_the_donation_once(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=1)
    match = joined(db, blood_request, M.ARRIVED)
    first = act(client, user, blood_request, match, "confirm")
    second = act(client, user, blood_request, match, "confirm")
    assert first.status_code == second.status_code == 200
    assert "already" in second.json()["message"]
    assert second.json()["data"]["request"]["units_confirmed"] == 1
    assert second.json()["data"]["request"]["status"] == "fulfilled"


@pytest.mark.parametrize("match_status", CONFIRM_BLOCKED)
def test_a_donation_cannot_be_confirmed_for_a_donor_in_this_status(
    client, db, match_status
):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=3)
    match = joined(db, blood_request, match_status)
    response = act(client, user, blood_request, match, "confirm")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert status_of(db, match) == match_status
    db.refresh(blood_request)
    assert blood_request.units_confirmed == 0


@pytest.mark.parametrize("request_status", CLOSED)
def test_a_donation_cannot_be_confirmed_on_a_closed_request(client, db, request_status):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, status=request_status)
    match = joined(db, blood_request, M.ARRIVED)
    response = act(client, user, blood_request, match, "confirm")
    assert response.status_code == 409
    assert "no longer open" in message_of(response)
    assert status_of(db, match) == M.ARRIVED


def test_a_request_that_already_has_all_its_units_cannot_take_another_donation(
    client, db
):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=2, units_confirmed=2)
    match = joined(db, blood_request, M.ARRIVED)
    response = act(client, user, blood_request, match, "confirm")
    assert response.status_code == 409
    assert "all the blood it needs" in message_of(response)
    assert status_of(db, match) == M.ARRIVED


def test_the_units_never_exceed_the_units_needed(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=1)
    first = joined(db, blood_request, M.ARRIVED)
    second = joined(db, blood_request, M.ARRIVED)
    assert act(client, user, blood_request, first, "confirm").status_code == 200
    response = act(client, user, blood_request, second, "confirm")
    assert response.status_code == 409
    assert status_of(db, second) == M.RELEASED
    db.refresh(blood_request)
    assert blood_request.units_confirmed == 1


def test_the_request_is_locked_before_anything_is_changed(db):
    _, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=3)
    match = joined(db, blood_request, M.ARRIVED)
    statements: list[str] = []

    def record(connection, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    connection = db.get_bind()
    event.listen(connection, "before_cursor_execute", record)
    try:
        hospital_actions.confirm_donation(db, hospital, blood_request, match)
    finally:
        event.remove(connection, "before_cursor_execute", record)

    lock = next(i for i, sql in enumerate(statements) if "FOR UPDATE" in sql.upper())
    first_update = next(
        i
        for i, sql in enumerate(statements)
        if sql.lstrip().upper().startswith("UPDATE MATCHES")
    )
    assert lock < first_update


# ===================================================================== cancelling

NOT_CANCELLABLE = [S.FULFILLED, S.UNFULFILLED]


def test_a_hospital_cancels_a_request_that_is_waiting_for_the_blood_bank(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, status=S.PENDING_BLOOD_BANK)
    response = cancel(client, user, blood_request)
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["status"] == "cancelled"
    assert data["cancelled_at"] is not None
    [row] = history_of(db, blood_request)
    assert (row.from_status, row.to_status) == (S.PENDING_BLOOD_BANK, S.CANCELLED)
    assert row.changed_by == user.id
    assert row.note == "Cancelled by the hospital"


def test_cancelling_lets_go_of_the_donors_and_keeps_the_donations(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, units_needed=3, units_confirmed=1)
    matches = {
        name: joined(db, blood_request, status)
        for name, status in [
            ("accepted", M.ACCEPTED),
            ("arrived", M.ARRIVED),
            ("waiting", M.NOTIFIED),
            ("declined", M.DECLINED),
            ("donated", M.DONATED),
        ]
    }
    data = cancel(client, user, blood_request).json()["data"]
    assert data["status"] == "cancelled"
    assert data["units_confirmed"] == 1  # confirmed donations stay recorded
    assert {name: status_of(db, match) for name, match in matches.items()} == {
        "accepted": M.RELEASED,
        "arrived": M.RELEASED,
        "waiting": M.EXPIRED,
        "declined": M.DECLINED,
        "donated": M.DONATED,
    }


def test_the_accepted_donors_are_told_when_a_request_is_cancelled(
    client, db, monkeypatch
):
    fake = FakeClient()
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: fake)
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    accepted_user, accepted = donor_with_device(db)
    joined(db, blood_request, M.ACCEPTED, accepted)
    joined(db, blood_request, M.ARRIVED)
    cancel(client, user, blood_request)
    [row] = db.scalars(select(Notification))
    assert (row.user_id, row.type) == (accepted_user.id, "request_closed")
    [call] = fake.calls
    assert call.title == "Request cancelled"
    assert call.data["reason"] == "cancelled"


def test_cancelling_twice_is_harmless(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    first = cancel(client, user, blood_request)
    second = cancel(client, user, blood_request)
    assert first.status_code == second.status_code == 200
    assert "already" in second.json()["message"]
    assert len(history_of(db, blood_request)) == 1


@pytest.mark.parametrize("request_status", NOT_CANCELLABLE)
def test_a_request_that_is_over_cannot_be_cancelled(client, db, request_status):
    user, hospital = hospital_account(db)
    blood_request = open_request(db, hospital, status=request_status)
    response = cancel(client, user, blood_request)
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert status_of(db, blood_request) == request_status


def test_another_hospitals_request_cannot_be_cancelled(client, db):
    user, _ = hospital_account(db)
    _, other = hospital_account(db)
    blood_request = open_request(db, other)
    response = cancel(client, user, blood_request)
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"
    assert status_of(db, blood_request) == S.MATCHING_DONORS


@pytest.mark.parametrize("approval", NOT_APPROVED)
def test_a_hospital_that_is_not_approved_cannot_cancel(client, db, approval):
    user, hospital = hospital_account(db, approval)
    blood_request = open_request(db, hospital)
    response = cancel(client, user, blood_request)
    assert response.status_code == 403
    assert error_code(response) == "ACCOUNT_NOT_APPROVED"


@pytest.mark.parametrize("role", OTHER_ROLES)
def test_other_roles_cannot_cancel(client, db, role):
    _, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    response = cancel(client, make_user(db, role), blood_request)
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"


def test_cancelling_requires_a_login(client, db):
    _, hospital = hospital_account(db)
    blood_request = open_request(db, hospital)
    assert (
        client.post(f"/v1/hospitals/requests/{blood_request.id}/cancel").status_code
        == 401
    )


def test_cancelling_an_unknown_or_malformed_request_is_refused(client, db):
    user, _ = hospital_account(db)
    unknown = client.post(
        f"/v1/hospitals/requests/{uuid.uuid4()}/cancel", headers=auth_headers(user)
    )
    malformed = client.post(
        "/v1/hospitals/requests/not-a-uuid/cancel", headers=auth_headers(user)
    )
    assert unknown.status_code == 404
    assert malformed.status_code == 422


def test_the_sweeper_ignores_a_cancelled_request(client, db):
    user, hospital = hospital_account(db)
    blood_request = open_request(
        db, hospital, donor_deadline=NOW - timedelta(minutes=5)
    )
    joined(db, blood_request, M.NOTIFIED)
    cancel(client, user, blood_request)
    assert run_sweep(db, now=NOW) == SweepResult()
