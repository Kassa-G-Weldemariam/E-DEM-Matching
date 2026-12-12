"""The whole emergency story through the real endpoints, in three versions.

Time is moved forward by giving the sweeper a later "now", so nothing waits. Every account is
created through the register and login endpoints, so these tests are a little slower than the others.
"""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from sqlalchemy import select, update

from app.core.config import get_settings
from app.models.blood_bank import BloodBank
from app.models.enums import ApprovalStatus, UserRole
from app.models.hospital import Hospital
from app.models.notification import Notification
from app.models.user import User
from app.services import (
    arrival_window,
    donor_notifications,
    donor_responses,
    escalation,
    matching,
)
from app.services.sweeper import (
    SweepResult,
    process_expired_response_deadlines,
    run_sweep,
)
from tests.factories import make_user

PASSWORD = "Correct-horse-9"
DOMAIN = "edem-demo.org"
BANK_NAME = "End To End Blood Bank"
HOSPITAL_NAME = "End To End Hospital"
LATITUDE, LONGITUDE = 9.03, 38.74
DEGREES_PER_KM = 1 / 111.32


class FakeClient:
    def __init__(self):
        self.calls = []

    def send(self, token, title, body, data, *, ttl):
        self.calls.append(
            SimpleNamespace(token=token, title=title, body=body, data=data, ttl=ttl)
        )


def start_story(monkeypatch, **changes):
    """The same settings for every story, and a fake push service. Returns the fake."""
    settings = get_settings().model_copy(
        update={
            "MAX_BATCHES": 3,
            "DONORS_PER_BATCH": 15,
            "DONOR_RESPONSE_TIMEOUT_MINUTES": 6,
            "MAX_MATCHING_RADIUS_KM": 25,
            "ACCEPTANCE_CAP_MULTIPLIER": 1.5,
            "ARRIVAL_WINDOW_MINUTES": 45,
            "MIN_AGE_YEARS": 18,
            "UPPER_AGE_LIMIT_YEARS": 65,
            "MIN_WEIGHT_KG": 50,
            "MIN_DAYS_BETWEEN_DONATIONS_MALE": 90,
            "MIN_DAYS_BETWEEN_DONATIONS_FEMALE": 120,
            "DISTANCE_BAND_KM": 2,
            **changes,
        }
    )
    for module in (
        matching,
        escalation,
        donor_notifications,
        donor_responses,
        arrival_window,
    ):
        monkeypatch.setattr(module, "get_settings", lambda: settings)
    fake = FakeClient()
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: fake)
    return fake


# ------------------------------------------------------------------ helpers


def sign_up(client, role, email, phone=None) -> dict:
    body = {"email": email, "password": PASSWORD, "role": role}
    if phone:
        body["phone"] = phone
    assert client.post("/v1/auth/register", json=body).status_code == 201
    login = client.post("/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['data']['access_token']}"}


def approve(db, model, name):
    db.execute(
        update(model)
        .where(model.name == name)
        .values(approval_status=ApprovalStatus.APPROVED)
    )
    db.commit()


def onboard(client, db, distances_km):
    """A blood bank, a hospital and one donor per distance (in km north of the hospital), all approved and ready."""
    bank = sign_up(client, "blood_bank", f"e2e-bank@{DOMAIN}")
    created = client.post(
        "/v1/blood-banks/profile",
        json={
            "name": BANK_NAME,
            "address": "Churchill Avenue",
            "city": "Addis Ababa",
            "latitude": LATITUDE,
            "longitude": LONGITUDE,
            "contact_phone": "+251111234567",
        },
        headers=bank,
    )
    assert created.status_code == 201
    bank_id = created.json()["data"]["id"]
    approve(db, BloodBank, BANK_NAME)

    hospital = sign_up(client, "hospital", f"e2e-hospital@{DOMAIN}")
    profile = client.post(
        "/v1/hospitals/profile",
        json={
            "blood_bank_id": bank_id,
            "name": HOSPITAL_NAME,
            "address": "Bole Road",
            "city": "Addis Ababa",
            "latitude": LATITUDE,
            "longitude": LONGITUDE,
            "contact_phone": "+251111234568",
        },
        headers=hospital,
    )
    assert profile.status_code == 201
    approve(db, Hospital, HOSPITAL_NAME)

    donors = []
    for number, km in enumerate(distances_km, start=1):
        email = f"e2e-donor{number}@{DOMAIN}"
        headers = sign_up(client, "donor", email, phone=f"+25191100000{number}")
        name = f"Demo Donor {number}"
        created = client.post(
            "/v1/donors/profile",
            json={
                "blood_bank_id": bank_id,
                "full_name": name,
                "blood_type": "O+",
                "gender": "male",
                "date_of_birth": "1995-04-12",
                "weight_kg": 68.5,
                "latitude": LATITUDE + km * DEGREES_PER_KM,
                "longitude": LONGITUDE,
            },
            headers=headers,
        )
        assert created.status_code == 201
        token = f"e2e-device-token-{number}-" + "x" * 30
        assert (
            client.post(
                "/v1/devices",
                json={"token": token, "platform": "android"},
                headers=headers,
            ).status_code
            == 201
        )
        donors.append(
            SimpleNamespace(headers=headers, email=email, name=name, token=token)
        )
    return SimpleNamespace(
        bank=bank,
        hospital=hospital,
        hospital_email=f"e2e-hospital@{DOMAIN}",
        donors=donors,
    )


def get(client, headers, path) -> dict:
    response = client.get(path, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def create_request(client, headers, **changes) -> dict:
    body = {"blood_type": "O+", "units_needed": 1, "urgency": "critical", **changes}
    response = client.post("/v1/hospitals/requests", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()["data"]


def when(text: str) -> datetime:
    return datetime.fromisoformat(text)


def my_match_id(client, donor) -> str:
    items = get(client, donor.headers, "/v1/donors/requests?open_only=true")["items"]
    assert len(items) == 1
    return items[0]["match_id"]


def donor_post(client, donor, match_id, action):
    return client.post(
        f"/v1/donors/requests/{match_id}/{action}", headers=donor.headers
    )


def hospital_post(client, hospital, request_id, match_id, action):
    return client.post(
        f"/v1/hospitals/requests/{request_id}/matches/{match_id}/{action}",
        headers=hospital,
    )


def timeline(client, hospital, request_id) -> set[tuple]:
    items = get(client, hospital, f"/v1/hospitals/requests/{request_id}/history")[
        "items"
    ]
    # Compared as a set: inside one test transaction the rows share a timestamp, so their order is not fixed.
    return {(item["from_status"], item["to_status"], item["actor"]) for item in items}


# ===================================================== story 1: a request is fulfilled


def test_a_request_goes_from_the_hospital_to_fulfilled(client, db, monkeypatch):
    fake = start_story(monkeypatch)
    world = onboard(client, db, [1.0, 3.0, 6.0])
    near, middle, far = world.donors

    # 1. The hospital asks for one unit of O+ blood. The blood bank is asked first.
    request = create_request(client, world.hospital)
    request_id = request["id"]
    assert request["status"] == "pending_blood_bank"
    deadline = when(request["response_deadline"])

    # 2. The blood bank does not answer in time. Matching starts and all three donors are asked.
    assert (
        process_expired_response_deadlines(db, now=deadline + timedelta(seconds=1)) == 1
    )
    detail = get(client, world.hospital, f"/v1/hospitals/requests/{request_id}")
    assert detail["status"] == "matching_donors"
    assert detail["current_batch"] == 1
    assert detail["donor_deadline"] is not None
    assert {call.token for call in fake.calls} == {near.token, middle.token, far.token}
    assert {call.data["type"] for call in fake.calls} == {"blood_request"}

    # 3. Every donor sees the request, with the hospital's details, and can answer it.
    match_ids = {}
    for donor in world.donors:
        items = get(client, donor.headers, "/v1/donors/requests?open_only=true")[
            "items"
        ]
        assert len(items) == 1
        assert items[0]["can_respond"] is True
        assert items[0]["hospital"]["name"] == HOSPITAL_NAME
        match_ids[donor.name] = items[0]["match_id"]

    # 4. Two donors accept. One unit is needed, so only two may be on their way: the third is refused.
    assert donor_post(client, near, match_ids[near.name], "accept").status_code == 200
    assert (
        donor_post(client, middle, match_ids[middle.name], "accept").status_code == 200
    )
    refused = donor_post(client, far, match_ids[far.name], "accept")
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "ACCEPTANCE_LIMIT_REACHED"
    assert donor_post(client, far, match_ids[far.name], "decline").status_code == 200

    # 5. The hospital sees who is coming. It sees details only for donors it deals with in person.
    listing = get(
        client, world.hospital, f"/v1/hospitals/requests/{request_id}/matches"
    )
    assert listing["counts"] == {"accepted": 2, "declined": 1}
    by_match = {item["match_id"]: item for item in listing["items"]}
    assert by_match[match_ids[near.name]]["donor"]["full_name"] == near.name
    assert by_match[match_ids[far.name]]["donor"] is None

    # 6. The nearest donor arrives and donates. The one unit is covered, so the request is fulfilled.
    arrived = hospital_post(
        client, world.hospital, request_id, match_ids[near.name], "arrived"
    )
    assert arrived.status_code == 200
    assert arrived.json()["data"]["match"]["status"] == "arrived"
    confirmed = hospital_post(
        client, world.hospital, request_id, match_ids[near.name], "confirm"
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["data"]["request"]["status"] == "fulfilled"
    assert confirmed.json()["data"]["request"]["units_confirmed"] == 1

    # 7. The other accepted donor is released and told. Nobody else gets a message.
    released = get(
        client, middle.headers, f"/v1/donors/requests/{match_ids[middle.name]}"
    )
    assert released["match_status"] == "released"
    assert released["can_respond"] is False
    closed = [call for call in fake.calls if call.data["type"] == "request_closed"]
    assert [call.token for call in closed] == [middle.token]
    assert closed[0].title == "Request closed: enough donors"
    assert len(fake.calls) == 4  # three requests, one closing message

    # 8. The donation is on the donor's record, and the donor is now verified.
    profile = get(client, near.headers, "/v1/donors/profile")
    assert profile["verification_status"] == "verified"
    assert profile["last_donation_date"] == datetime.now(UTC).date().isoformat()

    # 9. The timeline shows who did what, and the sweeper has nothing left to do.
    assert timeline(client, world.hospital, request_id) == {
        (None, "pending_blood_bank", "hospital"),
        ("pending_blood_bank", "matching_donors", "system"),
        ("matching_donors", "fulfilled", "hospital"),
    }
    assert run_sweep(db, now=datetime.now(UTC) + timedelta(hours=3)) == SweepResult()


# ===================================================== story 2: nobody answers


def test_a_request_nobody_answers_ends_unfulfilled_and_the_hospital_and_admin_are_told(
    client, db, monkeypatch
):
    start_story(monkeypatch)
    admin = make_user(db, UserRole.ADMIN)
    world = onboard(client, db, [2.0])
    (donor,) = world.donors

    request = create_request(client, world.hospital)
    request_id = request["id"]
    assert (
        process_expired_response_deadlines(
            db, now=when(request["response_deadline"]) + timedelta(seconds=1)
        )
        == 1
    )
    detail = get(client, world.hospital, f"/v1/hospitals/requests/{request_id}")
    assert detail["status"] == "matching_donors"

    # The donor ignores it. When the timer ends there is nobody else to ask.
    result = run_sweep(db, now=when(detail["donor_deadline"]) + timedelta(seconds=1))
    assert result == SweepResult(response_timeouts=0, no_shows=0, donor_escalations=1)

    detail = get(client, world.hospital, f"/v1/hospitals/requests/{request_id}")
    assert detail["status"] == "unfulfilled"
    history = get(
        client, world.hospital, f"/v1/hospitals/requests/{request_id}/history"
    )["items"]
    final = next(item for item in history if item["to_status"] == "unfulfilled")
    assert final["actor"] == "system"
    assert final["note"] == "No more eligible donors within 25 km after 1 batch"

    # The donor's request left the open list, and shows as expired in the full list.
    assert (
        get(client, donor.headers, "/v1/donors/requests?open_only=true")["items"] == []
    )
    assert [
        item["match_status"]
        for item in get(client, donor.headers, "/v1/donors/requests")["items"]
    ] == ["expired"]

    # The hospital and the admin were told, and nobody else.
    hospital_user = db.scalar(select(User.id).where(User.email == world.hospital_email))
    told = {
        row.user_id
        for row in db.scalars(
            select(Notification).where(Notification.type == "request_unfulfilled")
        )
    }
    assert told == {hospital_user, admin.id}


# ===================================================== story 3: a no-show is replaced


def test_a_donor_who_does_not_arrive_is_replaced_by_the_next_one(
    client, db, monkeypatch
):
    fake = start_story(monkeypatch, DONORS_PER_BATCH=2)
    world = onboard(client, db, [1.0, 3.0, 6.0])
    first, second, third = world.donors

    request = create_request(client, world.hospital)
    request_id = request["id"]
    assert (
        process_expired_response_deadlines(
            db, now=when(request["response_deadline"]) + timedelta(seconds=1)
        )
        == 1
    )

    # Batches hold two donors: the two nearest are asked first.
    assert {call.token for call in fake.calls} == {first.token, second.token}
    first_match = my_match_id(client, first)
    assert donor_post(client, first, first_match, "accept").status_code == 200

    # 46 minutes later the first donor has not arrived and the second never answered.
    # One sweep marks the no-show and asks the next donor.
    result = run_sweep(db, now=datetime.now(UTC) + timedelta(minutes=46))
    assert result == SweepResult(response_timeouts=0, no_shows=1, donor_escalations=1)

    listing = get(
        client, world.hospital, f"/v1/hospitals/requests/{request_id}/matches"
    )
    statuses = {item["batch_number"]: [] for item in listing["items"]}
    for item in listing["items"]:
        statuses[item["batch_number"]].append(item["status"])
    assert sorted(statuses[1]) == ["expired", "no_show"]
    assert statuses[2] == ["notified"]
    assert fake.calls[-1].token == third.token
    assert fake.calls[-1].data["type"] == "blood_request"

    # The no-show cannot take their place back.
    assert donor_post(client, first, first_match, "accept").status_code == 409

    # The next donor accepts and donates. The request is fulfilled.
    third_match = my_match_id(client, third)
    assert donor_post(client, third, third_match, "accept").status_code == 200
    confirmed = hospital_post(
        client, world.hospital, request_id, third_match, "confirm"
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["data"]["request"]["status"] == "fulfilled"
    assert confirmed.json()["data"]["match"]["status"] == "donated"
    assert not [
        call for call in fake.calls if call.data["type"] == "request_closed"
    ]  # nobody was left to release

    assert timeline(client, world.hospital, request_id) == {
        (None, "pending_blood_bank", "hospital"),
        ("pending_blood_bank", "matching_donors", "system"),
        ("matching_donors", "fulfilled", "hospital"),
    }
