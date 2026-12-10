import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import event, update

from app.core.config import get_settings
from app.core.exceptions import InvalidStatusTransitionException
from app.models.enums import MatchStatus as M
from app.models.enums import RequestStatus as R
from app.models.enums import UserRole
from app.models.enums import VerificationStatus as V
from app.models.match import Match
from app.services import donor_responses
from app.services.donor_responses import accept_match, decline_match
from tests.factories import (
    auth_headers,
    make_blood_request,
    make_donor,
    make_hospital,
    make_match,
    make_user,
)

NOT_WAITING = [
    M.DECLINED,
    M.EXPIRED,
    M.ARRIVED,
    M.DONATED,
    M.DEFERRED,
    M.NO_SHOW,
    M.RELEASED,
]
SLOT_FREE = [M.DONATED, M.DECLINED, M.EXPIRED, M.DEFERRED, M.NO_SHOW, M.RELEASED]
DECLINE_BLOCKED = [M.EXPIRED, M.ARRIVED, M.DONATED, M.DEFERRED, M.NO_SHOW, M.RELEASED]
CLOSED = [R.FULFILLED, R.UNFULFILLED, R.CANCELLED]
OTHER_ROLES = [UserRole.HOSPITAL, UserRole.BLOOD_BANK, UserRole.ADMIN]
WHEN = datetime(2026, 11, 20, 10, 5, tzinfo=UTC)


@pytest.fixture(autouse=True)
def fixed_settings(monkeypatch):
    settings = get_settings().model_copy(update={"ACCEPTANCE_CAP_MULTIPLIER": 1.5})
    monkeypatch.setattr(donor_responses, "get_settings", lambda: settings)


def use_multiplier(monkeypatch, value):
    settings = get_settings().model_copy(update={"ACCEPTANCE_CAP_MULTIPLIER": value})
    monkeypatch.setattr(donor_responses, "get_settings", lambda: settings)


# ------------------------------------------------------------------ helpers


def donor_account(db, **options):
    user = make_user(db, UserRole.DONOR)
    return user, make_donor(db, user=user, **options)


def open_request(db, *, units_needed=2, status=R.MATCHING_DONORS, **options):
    return make_blood_request(
        db,
        hospital=make_hospital(db),
        status=status,
        units_needed=units_needed,
        **options,
    )


def notified(db, blood_request, donor=None, status=M.NOTIFIED):
    return make_match(
        db, blood_request=blood_request, donor=donor or make_donor(db), status=status
    )


def crowd(db, blood_request, count, status=M.ACCEPTED):
    """`count` other donors with a match in the given status."""
    return [notified(db, blood_request, status=status) for _ in range(count)]


def respond(client, user, match, action):
    return client.post(
        f"/v1/donors/requests/{match.id}/{action}", headers=auth_headers(user)
    )


def status_of(db, match):
    db.refresh(match)
    return match.status


def error_code(response) -> str:
    return response.json()["error"]["code"]


def message_of(response) -> str:
    return response.json()["error"]["message"]


# ================================================================== accept


def test_a_donor_accepts_a_notified_request(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    response = respond(client, user, match, "accept")
    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert "hospital" in body["message"]
    assert body["data"]["match_id"] == str(match.id)
    assert body["data"]["match_status"] == "accepted"
    assert body["data"]["can_respond"] is False
    assert body["data"]["responded_at"] is not None
    db.refresh(match)
    assert match.status == M.ACCEPTED
    assert match.responded_at is not None


def test_the_response_has_what_the_donor_needs_to_get_there(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db, units_needed=2), donor)
    data = respond(client, user, match, "accept").json()["data"]
    assert data["hospital"]["contact_phone"] == "+251111234568"
    assert data["hospital"]["address"] and data["hospital"]["name"]
    assert data["request"]["units_remaining"] == 2


def test_accepting_does_not_touch_the_request(client, db):
    user, donor = donor_account(db)
    blood_request = open_request(db, units_needed=3)
    respond(client, user, notified(db, blood_request, donor), "accept")
    db.refresh(blood_request)
    assert blood_request.status == R.MATCHING_DONORS
    assert (blood_request.units_confirmed, blood_request.units_from_inventory) == (0, 0)


def test_accepting_twice_is_harmless(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    first = respond(client, user, match, "accept")
    second = respond(client, user, match, "accept")
    assert first.status_code == second.status_code == 200
    assert "already" in second.json()["message"]
    assert second.json()["data"]["responded_at"] == first.json()["data"]["responded_at"]


@pytest.mark.parametrize("match_status", NOT_WAITING)
def test_a_match_that_is_not_waiting_for_an_answer_cannot_be_accepted(
    client, db, match_status
):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor, status=match_status)
    response = respond(client, user, match, "accept")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert status_of(db, match) == match_status


@pytest.mark.parametrize(
    "match_status,word", [(M.DECLINED, "declined"), (M.EXPIRED, "time")]
)
def test_the_donor_is_told_why_they_cannot_accept(client, db, match_status, word):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor, status=match_status)
    assert word in message_of(respond(client, user, match, "accept")).lower()


@pytest.mark.parametrize("request_status", CLOSED)
def test_a_closed_request_cannot_be_accepted(client, db, request_status):
    user, donor = donor_account(db)
    match = notified(db, open_request(db, status=request_status), donor)
    response = respond(client, user, match, "accept")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert "no longer open" in message_of(response)
    assert status_of(db, match) == M.NOTIFIED


def test_a_suspended_donor_cannot_accept(client, db):
    user, donor = donor_account(db, verification_status=V.SUSPENDED)
    match = notified(db, open_request(db), donor)
    response = respond(client, user, match, "accept")
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"
    assert "suspended" in message_of(response)
    assert status_of(db, match) == M.NOTIFIED


def test_another_donors_match_cannot_be_accepted(client, db):
    user, _ = donor_account(db)
    others = notified(db, open_request(db), make_donor(db))
    response = respond(client, user, others, "accept")
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"
    assert status_of(db, others) == M.NOTIFIED


def test_an_unknown_match_is_not_found(client, db):
    user, _ = donor_account(db)
    response = client.post(
        f"/v1/donors/requests/{uuid.uuid4()}/accept", headers=auth_headers(user)
    )
    assert response.status_code == 404
    assert error_code(response) == "NOT_FOUND"


def test_a_malformed_match_id_is_rejected(client, db):
    user, _ = donor_account(db)
    response = client.post(
        "/v1/donors/requests/not-a-uuid/accept", headers=auth_headers(user)
    )
    assert response.status_code == 422
    assert error_code(response) == "VALIDATION_ERROR"


def test_accepting_requires_a_login(client, db):
    assert client.post(f"/v1/donors/requests/{uuid.uuid4()}/accept").status_code == 401


@pytest.mark.parametrize("role", OTHER_ROLES)
def test_other_roles_cannot_accept(client, db, role):
    match = notified(db, open_request(db), make_donor(db))
    response = respond(client, make_user(db, role), match, "accept")
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"


def test_a_donor_without_a_profile_cannot_accept(client, db):
    match = notified(db, open_request(db), make_donor(db))
    response = respond(client, make_user(db, UserRole.DONOR), match, "accept")
    assert response.status_code == 404
    assert error_code(response) == "NOT_FOUND"


# =========================================================== the acceptance cap


def test_the_last_free_slot_can_be_taken(client, db):
    # 2 units still needed: up to 3 donors may be on their way (2 x 1.5)
    blood_request = open_request(db, units_needed=2)
    crowd(db, blood_request, 2)
    user, donor = donor_account(db)
    match = notified(db, blood_request, donor)
    assert respond(client, user, match, "accept").status_code == 200
    assert status_of(db, match) == M.ACCEPTED


def test_when_no_slot_is_left_the_donor_is_refused_and_can_still_try_later(client, db):
    blood_request = open_request(db, units_needed=2)
    crowd(db, blood_request, 3)
    user, donor = donor_account(db)
    match = notified(db, blood_request, donor)
    response = respond(client, user, match, "accept")
    assert response.status_code == 409
    assert error_code(response) == "ACCEPTANCE_LIMIT_REACHED"
    assert "on their way" in message_of(response)
    assert status_of(db, match) == M.NOTIFIED


def test_donors_who_arrived_also_use_a_slot(client, db):
    blood_request = open_request(db, units_needed=1)  # 2 slots
    crowd(db, blood_request, 1, status=M.ACCEPTED)
    crowd(db, blood_request, 1, status=M.ARRIVED)
    user, donor = donor_account(db)
    response = respond(client, user, notified(db, blood_request, donor), "accept")
    assert response.status_code == 409
    assert error_code(response) == "ACCEPTANCE_LIMIT_REACHED"


@pytest.mark.parametrize("other_status", SLOT_FREE)
def test_donors_in_other_statuses_do_not_use_a_slot(client, db, other_status):
    blood_request = open_request(db, units_needed=1)  # 2 slots
    crowd(db, blood_request, 2, status=other_status)
    user, donor = donor_account(db)
    match = notified(db, blood_request, donor)
    assert respond(client, user, match, "accept").status_code == 200


@pytest.mark.parametrize(
    "needed,from_stock,confirmed",
    [(3, 0, 2), (3, 2, 0), (3, 1, 1)],
    ids=["confirmed donations", "stock", "both"],
)
def test_stock_and_confirmed_donations_shrink_the_cap(
    client, db, needed, from_stock, confirmed
):
    # 1 unit still needed: 2 slots
    blood_request = open_request(
        db,
        units_needed=needed,
        units_from_inventory=from_stock,
        units_confirmed=confirmed,
    )
    crowd(db, blood_request, 2)
    user, donor = donor_account(db)
    response = respond(client, user, notified(db, blood_request, donor), "accept")
    assert response.status_code == 409
    assert error_code(response) == "ACCEPTANCE_LIMIT_REACHED"


@pytest.mark.parametrize("multiplier,expected_status", [(1.0, 409), (1.5, 200)])
def test_the_cap_follows_the_multiplier_setting(
    client, db, monkeypatch, multiplier, expected_status
):
    use_multiplier(monkeypatch, multiplier)
    blood_request = open_request(db, units_needed=2)
    crowd(db, blood_request, 2)
    user, donor = donor_account(db)
    assert (
        respond(client, user, notified(db, blood_request, donor), "accept").status_code
        == expected_status
    )


def test_donors_on_other_requests_do_not_use_a_slot(client, db):
    other_request = open_request(db, units_needed=1)
    crowd(db, other_request, 5)
    blood_request = open_request(db, units_needed=1)
    user, donor = donor_account(db)
    assert (
        respond(client, user, notified(db, blood_request, donor), "accept").status_code
        == 200
    )


def test_a_refused_donor_can_accept_once_a_slot_frees_up(client, db):
    blood_request = open_request(db, units_needed=1)  # 2 slots
    others = crowd(db, blood_request, 2)
    user, donor = donor_account(db)
    match = notified(db, blood_request, donor)
    assert respond(client, user, match, "accept").status_code == 409

    others[0].status = M.DECLINED
    db.commit()

    assert respond(client, user, match, "accept").status_code == 200


def test_a_request_with_no_units_left_has_no_slots(client, db):
    blood_request = open_request(db, units_needed=2, units_from_inventory=2)
    user, donor = donor_account(db)
    response = respond(client, user, notified(db, blood_request, donor), "accept")
    assert response.status_code == 409
    assert error_code(response) == "ACCEPTANCE_LIMIT_REACHED"


# ================================================================== decline


def test_a_donor_declines_a_notified_request(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    response = respond(client, user, match, "decline")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["match_status"] == "declined"
    assert data["can_respond"] is False
    assert data["responded_at"] is not None
    assert status_of(db, match) == M.DECLINED


def test_declining_twice_is_harmless(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    first = respond(client, user, match, "decline")
    second = respond(client, user, match, "decline")
    assert first.status_code == second.status_code == 200
    assert "already" in second.json()["message"]
    assert second.json()["data"]["responded_at"] == first.json()["data"]["responded_at"]


def test_a_donor_who_accepted_cannot_decline(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor, status=M.ACCEPTED)
    response = respond(client, user, match, "decline")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert "withdraw" in message_of(response)
    assert status_of(db, match) == M.ACCEPTED


@pytest.mark.parametrize("match_status", DECLINE_BLOCKED)
def test_a_match_that_is_not_waiting_for_an_answer_cannot_be_declined(
    client, db, match_status
):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor, status=match_status)
    response = respond(client, user, match, "decline")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert status_of(db, match) == match_status


def test_declining_still_works_after_the_request_closed(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db, status=R.FULFILLED), donor)
    assert respond(client, user, match, "decline").status_code == 200
    assert status_of(db, match) == M.DECLINED


def test_a_suspended_donor_cannot_decline(client, db):
    user, donor = donor_account(db, verification_status=V.SUSPENDED)
    match = notified(db, open_request(db), donor)
    response = respond(client, user, match, "decline")
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"
    assert "suspended" in message_of(response)
    assert status_of(db, match) == M.NOTIFIED


def test_declining_does_not_touch_the_request(client, db):
    user, donor = donor_account(db)
    blood_request = open_request(db, units_needed=3)
    respond(client, user, notified(db, blood_request, donor), "decline")
    db.refresh(blood_request)
    assert blood_request.status == R.MATCHING_DONORS
    assert (blood_request.units_confirmed, blood_request.units_from_inventory) == (0, 0)


def test_another_donors_match_cannot_be_declined(client, db):
    user, _ = donor_account(db)
    others = notified(db, open_request(db), make_donor(db))
    response = respond(client, user, others, "decline")
    assert response.status_code == 403
    assert status_of(db, others) == M.NOTIFIED


def test_declining_an_unknown_match_is_not_found(client, db):
    user, _ = donor_account(db)
    assert (
        client.post(
            f"/v1/donors/requests/{uuid.uuid4()}/decline", headers=auth_headers(user)
        ).status_code
        == 404
    )


def test_declining_requires_a_login(client, db):
    assert client.post(f"/v1/donors/requests/{uuid.uuid4()}/decline").status_code == 401


@pytest.mark.parametrize("role", OTHER_ROLES)
def test_other_roles_cannot_decline(client, db, role):
    match = notified(db, open_request(db), make_donor(db))
    response = respond(client, make_user(db, role), match, "decline")
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"


# ===================================================== what the screens then show


def test_an_accepted_request_stays_in_the_open_list(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    respond(client, user, match, "accept")
    items = client.get(
        "/v1/donors/requests?open_only=true", headers=auth_headers(user)
    ).json()["data"]["items"]
    assert [item["match_id"] for item in items] == [str(match.id)]
    assert items[0]["match_status"] == "accepted"


def test_a_declined_request_leaves_the_open_list_but_stays_in_the_full_list(client, db):
    user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    respond(client, user, match, "decline")
    open_items = client.get(
        "/v1/donors/requests?open_only=true", headers=auth_headers(user)
    ).json()["data"]["items"]
    all_items = client.get("/v1/donors/requests", headers=auth_headers(user)).json()[
        "data"
    ]["items"]
    assert open_items == []
    assert [item["match_status"] for item in all_items] == ["declined"]


def test_the_hospital_sees_the_donor_after_they_accept(client, db):
    hospital_user = make_user(db, UserRole.HOSPITAL)
    hospital = make_hospital(db, user=hospital_user)
    blood_request = make_blood_request(
        db, hospital=hospital, status=R.MATCHING_DONORS, units_needed=2
    )
    user, donor = donor_account(db, full_name="Abebe Kebede")
    match = notified(db, blood_request, donor)
    respond(client, user, match, "accept")
    items = client.get(
        f"/v1/hospitals/requests/{blood_request.id}/matches",
        headers=auth_headers(hospital_user),
    ).json()["data"]["items"]
    assert items[0]["status"] == "accepted"
    assert items[0]["donor"]["full_name"] == "Abebe Kebede"


def test_the_hospital_does_not_see_a_donor_who_declined(client, db):
    hospital_user = make_user(db, UserRole.HOSPITAL)
    hospital = make_hospital(db, user=hospital_user)
    blood_request = make_blood_request(
        db, hospital=hospital, status=R.MATCHING_DONORS, units_needed=2
    )
    user, donor = donor_account(db)
    respond(client, user, notified(db, blood_request, donor), "decline")
    items = client.get(
        f"/v1/hospitals/requests/{blood_request.id}/matches",
        headers=auth_headers(hospital_user),
    ).json()["data"]["items"]
    assert items[0]["status"] == "declined"
    assert items[0]["donor"] is None


# ========================================================== the service itself


def test_accepting_locks_the_request_before_counting_who_is_on_their_way(db):
    _user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    statements: list[str] = []

    def record(connection, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    connection = db.get_bind()
    event.listen(connection, "before_cursor_execute", record)
    try:
        accept_match(db, donor, match)
    finally:
        event.remove(connection, "before_cursor_execute", record)

    lock = next(
        i
        for i, sql in enumerate(statements)
        if "FOR UPDATE" in sql.upper() and "blood_requests" in sql
    )
    count = next(
        i
        for i, sql in enumerate(statements)
        if "count(" in sql.lower() and "matches" in sql
    )
    assert lock < count


def test_a_match_that_expires_during_the_check_is_not_accepted(db, monkeypatch):
    _user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    real_cap = donor_responses.acceptance_cap

    def the_sweeper_expires_the_match_first(units_remaining, multiplier):
        db.execute(update(Match).where(Match.id == match.id).values(status=M.EXPIRED))
        db.commit()
        return real_cap(units_remaining, multiplier)

    monkeypatch.setattr(
        donor_responses, "acceptance_cap", the_sweeper_expires_the_match_first
    )
    with pytest.raises(InvalidStatusTransitionException):
        accept_match(db, donor, match)
    assert status_of(db, match) == M.EXPIRED


def test_the_time_of_an_acceptance_is_stored(db):
    _user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    accept_match(db, donor, match, now=WHEN)
    db.refresh(match)
    assert match.responded_at == WHEN


def test_the_time_of_a_decline_is_stored(db):
    _user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    decline_match(db, donor, match, now=WHEN)
    db.refresh(match)
    assert match.responded_at == WHEN


def test_accepting_reports_whether_anything_changed(db):
    _user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    _, first = accept_match(db, donor, match)
    _, second = accept_match(db, donor, match)
    assert (first, second) == (True, False)


def test_declining_reports_whether_anything_changed(db):
    _user, donor = donor_account(db)
    match = notified(db, open_request(db), donor)
    _, first = decline_match(db, donor, match)
    _, second = decline_match(db, donor, match)
    assert (first, second) == (True, False)
