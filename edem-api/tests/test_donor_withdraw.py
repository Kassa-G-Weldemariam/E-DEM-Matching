import uuid
from datetime import UTC, datetime

import pytest

from app.core.config import get_settings
from app.core.exceptions import InvalidStatusTransitionException
from app.models.enums import MatchStatus as M
from app.models.enums import RequestStatus as R
from app.models.enums import UserRole
from app.models.enums import VerificationStatus as V
from app.services import donor_responses
from app.services.donor_responses import withdraw_match
from tests.factories import (
    auth_headers,
    make_blood_request,
    make_donor,
    make_hospital,
    make_match,
    make_user,
)

NOT_WITHDRAWABLE = [M.EXPIRED, M.ARRIVED, M.DONATED, M.DEFERRED, M.NO_SHOW, M.RELEASED]
OTHER_ROLES = [UserRole.HOSPITAL, UserRole.BLOOD_BANK, UserRole.ADMIN]
WHEN = datetime(2026, 11, 20, 10, 5, tzinfo=UTC)


@pytest.fixture(autouse=True)
def fixed_settings(monkeypatch):
    settings = get_settings().model_copy(update={"ACCEPTANCE_CAP_MULTIPLIER": 1.5})
    monkeypatch.setattr(donor_responses, "get_settings", lambda: settings)


def donor_account(db, **options):
    user = make_user(db, UserRole.DONOR)
    return user, make_donor(db, user=user, **options)


def open_request(db, *, units_needed=2, status=R.MATCHING_DONORS):
    return make_blood_request(
        db, hospital=make_hospital(db), status=status, units_needed=units_needed
    )


def joined(db, blood_request, donor=None, status=M.NOTIFIED):
    return make_match(
        db, blood_request=blood_request, donor=donor or make_donor(db), status=status
    )


def call(client, user, match, action):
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


# ================================================================ withdrawing


def test_a_donor_withdraws_an_accepted_request(client, db):
    user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.ACCEPTED)
    response = call(client, user, match, "withdraw")
    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert "withdrew" in body["message"]
    assert body["data"]["match_status"] == "declined"
    assert body["data"]["can_respond"] is False
    assert status_of(db, match) == M.DECLINED


def test_withdrawing_frees_the_slot_for_another_donor(client, db):
    blood_request = open_request(db, units_needed=1)  # 2 slots
    first_user, first = donor_account(db)
    accepted = joined(db, blood_request, first, M.ACCEPTED)
    joined(db, blood_request, make_donor(db), M.ACCEPTED)
    waiting_user, waiting = donor_account(db)
    waiting_match = joined(db, blood_request, waiting)

    assert (
        call(client, waiting_user, waiting_match, "accept").status_code == 409
    )  # no slot left
    assert call(client, first_user, accepted, "withdraw").status_code == 200
    assert (
        call(client, waiting_user, waiting_match, "accept").status_code == 200
    )  # now there is one


def test_withdrawing_twice_is_harmless(client, db):
    user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.ACCEPTED)
    first = call(client, user, match, "withdraw")
    second = call(client, user, match, "withdraw")
    assert first.status_code == second.status_code == 200
    assert "already" in second.json()["message"]


def test_a_request_that_was_not_accepted_cannot_be_withdrawn(client, db):
    user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.NOTIFIED)
    response = call(client, user, match, "withdraw")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert "decline" in message_of(response).lower()
    assert status_of(db, match) == M.NOTIFIED


@pytest.mark.parametrize("match_status", NOT_WITHDRAWABLE)
def test_a_match_in_this_status_cannot_be_withdrawn(client, db, match_status):
    user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, match_status)
    response = call(client, user, match, "withdraw")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert status_of(db, match) == match_status


def test_a_donor_who_arrived_is_told_to_speak_to_the_hospital(client, db):
    user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.ARRIVED)
    assert "hospital staff" in message_of(call(client, user, match, "withdraw"))


def test_a_donor_who_withdrew_cannot_accept_again(client, db):
    user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.ACCEPTED)
    call(client, user, match, "withdraw")
    response = call(client, user, match, "accept")
    assert response.status_code == 409
    assert error_code(response) == "INVALID_STATUS_TRANSITION"
    assert "declined" in message_of(response).lower()
    assert status_of(db, match) == M.DECLINED


def test_a_withdrawn_request_leaves_the_open_list_but_stays_in_the_full_list(
    client, db
):
    user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.ACCEPTED)
    call(client, user, match, "withdraw")
    open_items = client.get(
        "/v1/donors/requests?open_only=true", headers=auth_headers(user)
    ).json()["data"]["items"]
    all_items = client.get("/v1/donors/requests", headers=auth_headers(user)).json()[
        "data"
    ]["items"]
    assert open_items == []
    assert [item["match_status"] for item in all_items] == ["declined"]


def test_the_hospital_stops_seeing_the_donors_details_after_a_withdrawal(client, db):
    hospital_user = make_user(db, UserRole.HOSPITAL)
    hospital = make_hospital(db, user=hospital_user)
    blood_request = make_blood_request(
        db, hospital=hospital, status=R.MATCHING_DONORS, units_needed=2
    )
    user, donor = donor_account(db, full_name="Abebe Kebede")
    match = joined(db, blood_request, donor, M.ACCEPTED)
    url = f"/v1/hospitals/requests/{blood_request.id}/matches"

    before = client.get(url, headers=auth_headers(hospital_user)).json()["data"][
        "items"
    ][0]
    assert before["donor"]["full_name"] == "Abebe Kebede"

    call(client, user, match, "withdraw")

    after = client.get(url, headers=auth_headers(hospital_user)).json()["data"][
        "items"
    ][0]
    assert after["status"] == "declined"
    assert after["donor"] is None


def test_withdrawing_does_not_touch_the_request(client, db):
    user, donor = donor_account(db)
    blood_request = open_request(db, units_needed=3)
    call(client, user, joined(db, blood_request, donor, M.ACCEPTED), "withdraw")
    db.refresh(blood_request)
    assert blood_request.status == R.MATCHING_DONORS
    assert (blood_request.units_confirmed, blood_request.units_from_inventory) == (0, 0)


def test_a_donor_can_still_withdraw_after_the_request_closed(client, db):
    user, donor = donor_account(db)
    match = joined(db, open_request(db, status=R.FULFILLED), donor, M.ACCEPTED)
    assert call(client, user, match, "withdraw").status_code == 200
    assert status_of(db, match) == M.DECLINED


def test_a_suspended_donor_cannot_withdraw(client, db):
    user, donor = donor_account(db, verification_status=V.SUSPENDED)
    match = joined(db, open_request(db), donor, M.ACCEPTED)
    response = call(client, user, match, "withdraw")
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"
    assert "suspended" in message_of(response)
    assert status_of(db, match) == M.ACCEPTED


def test_another_donors_match_cannot_be_withdrawn(client, db):
    user, _ = donor_account(db)
    others = joined(db, open_request(db), make_donor(db), M.ACCEPTED)
    response = call(client, user, others, "withdraw")
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"
    assert status_of(db, others) == M.ACCEPTED


def test_withdrawing_an_unknown_match_is_not_found(client, db):
    user, _ = donor_account(db)
    response = client.post(
        f"/v1/donors/requests/{uuid.uuid4()}/withdraw", headers=auth_headers(user)
    )
    assert response.status_code == 404
    assert error_code(response) == "NOT_FOUND"


def test_withdrawing_requires_a_login(client, db):
    assert (
        client.post(f"/v1/donors/requests/{uuid.uuid4()}/withdraw").status_code == 401
    )


@pytest.mark.parametrize("role", OTHER_ROLES)
def test_other_roles_cannot_withdraw(client, db, role):
    match = joined(db, open_request(db), make_donor(db), M.ACCEPTED)
    response = call(client, make_user(db, role), match, "withdraw")
    assert response.status_code == 403
    assert error_code(response) == "FORBIDDEN"


def test_a_donor_without_a_profile_cannot_withdraw(client, db):
    match = joined(db, open_request(db), make_donor(db), M.ACCEPTED)
    response = call(client, make_user(db, UserRole.DONOR), match, "withdraw")
    assert response.status_code == 404


# ========================================================== the service itself


def test_withdrawing_reports_whether_anything_changed(db):
    _user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.ACCEPTED)
    _, first = withdraw_match(db, donor, match)
    _, second = withdraw_match(db, donor, match)
    assert (first, second) == (True, False)


def test_the_time_of_a_withdrawal_is_stored(db):
    _user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.ACCEPTED)
    withdraw_match(db, donor, match, now=WHEN)
    db.refresh(match)
    assert match.responded_at == WHEN


def test_the_status_change_is_conditional(db):
    _user, donor = donor_account(db)
    match = joined(db, open_request(db), donor, M.RELEASED)
    with pytest.raises(InvalidStatusTransitionException, match="changed"):
        donor_responses._change_status(
            db,
            match,
            expected=M.ACCEPTED,
            new=M.DECLINED,
            moment=WHEN,
            message="the match changed",
        )
    assert status_of(db, match) == M.RELEASED
