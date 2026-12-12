from collections import Counter
from contextlib import nullcontext
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.geo import haversine_km
from app.models.blood_bank import BloodBank
from app.models.donor import Donor
from app.models.enums import ApprovalStatus, BloodType, RequestStatus, UserRole
from app.models.hospital import Hospital
from app.models.user import User
from app.services import matching
from app.services.matching import BatchStatus, create_next_batch, find_candidates
from app.services.matching_rules import MatchingRules, Rejection, evaluate_candidates
from scripts import seed_demo as cli
from tests.factories import make_blood_request, make_user

LOGIN = "/v1/auth/login"
FIRST_HOSPITAL = "Demo Hospital (Bole)"


@pytest.fixture(autouse=True)
def fixed_settings(monkeypatch):
    """The seed is designed for these rules, whatever is in your .env."""
    settings = get_settings().model_copy(
        update={
            "MAX_MATCHING_RADIUS_KM": 25,
            "DONORS_PER_BATCH": 50,
            "MAX_BATCHES": 3,
            "DONOR_RESPONSE_TIMEOUT_MINUTES": 6,
            "MIN_AGE_YEARS": 18,
            "UPPER_AGE_LIMIT_YEARS": 65,
            "MIN_WEIGHT_KG": 50,
            "MIN_DAYS_BETWEEN_DONATIONS_MALE": 90,
            "MIN_DAYS_BETWEEN_DONATIONS_FEMALE": 120,
            "DISTANCE_BAND_KM": 2,
        }
    )
    monkeypatch.setattr(matching, "get_settings", lambda: settings)
    return settings


def provider(db):
    return lambda: nullcontext(db)


def seed(db, capsys=None):
    code = cli.main([], provider(db))
    return code


def count(db, model) -> int:
    return db.scalar(select(func.count()).select_from(model))


def users_by_role(db) -> Counter:
    return Counter(role for (role,) in db.execute(select(User.role)).all())


def login(client, email, password=cli.DEFAULT_PASSWORD):
    return client.post(LOGIN, json={"email": email, "password": password})


# ------------------------------------------------------------------ the world


def test_it_creates_every_demo_account(db):
    assert seed(db) == 0
    assert users_by_role(db) == Counter(
        {
            UserRole.ADMIN: 1,
            UserRole.BLOOD_BANK: 2,
            UserRole.HOSPITAL: 3,
            UserRole.DONOR: 22,
        }
    )
    assert count(db, BloodBank) == 2
    assert count(db, Hospital) == 3
    assert count(db, Donor) == 22


def test_the_blood_banks_and_two_hospitals_are_approved_and_one_hospital_is_pending(db):
    seed(db)
    assert {bank.approval_status for bank in db.scalars(select(BloodBank))} == {
        ApprovalStatus.APPROVED
    }
    assert all(bank.is_active for bank in db.scalars(select(BloodBank)))
    states = {
        hospital.name: hospital.approval_status
        for hospital in db.scalars(select(Hospital))
    }
    assert states == {
        "Demo Hospital (Bole)": ApprovalStatus.APPROVED,
        "Demo Hospital (Piassa)": ApprovalStatus.APPROVED,
        "Demo Hospital (Pending)": ApprovalStatus.PENDING,
    }


def test_every_donor_and_hospital_belongs_to_a_demo_blood_bank(db):
    seed(db)
    bank_ids = set(db.scalars(select(BloodBank.id)))
    assert {donor.blood_bank_id for donor in db.scalars(select(Donor))} <= bank_ids
    assert {
        hospital.blood_bank_id for hospital in db.scalars(select(Hospital))
    } <= bank_ids


def test_running_it_twice_changes_nothing(db, capsys):
    seed(db)
    before = (
        count(db, User),
        count(db, Donor),
        count(db, Hospital),
        count(db, BloodBank),
    )
    capsys.readouterr()
    assert seed(db) == 0
    assert "already there" in capsys.readouterr().out
    assert (
        count(db, User),
        count(db, Donor),
        count(db, Hospital),
        count(db, BloodBank),
    ) == before


def test_a_partly_seeded_database_is_refused_and_nothing_is_added(db, capsys):
    make_user(db, UserRole.DONOR, email=cli.email_for("donor05"))
    assert seed(db) == 1
    assert "only partly there" in capsys.readouterr().err
    assert count(db, User) == 1
    assert count(db, Donor) == 0


# -------------------------------------------------------------- the passwords


@pytest.mark.parametrize("name", ["admin", "bank1", "hospital1", "donor01"])
def test_the_demo_password_works_for_every_role(client, db, name):
    seed(db)
    assert login(client, cli.email_for(name)).status_code == 200


def test_a_password_from_the_environment_is_used(client, db, monkeypatch):
    monkeypatch.setenv("SEED_PASSWORD", "A-different-password-9")
    seed(db)
    assert (
        login(client, cli.email_for("hospital1"), "A-different-password-9").status_code
        == 200
    )
    assert login(client, cli.email_for("hospital1")).status_code == 401


def test_a_short_password_is_refused(db, monkeypatch, capsys):
    monkeypatch.setenv("SEED_PASSWORD", "short")
    assert seed(db) == 1
    assert "between 12 and" in capsys.readouterr().err
    assert count(db, User) == 0


# ------------------------------------------------------------- safety rules


def test_it_refuses_to_run_in_production(db, monkeypatch, capsys):
    monkeypatch.setattr(
        cli,
        "get_settings",
        lambda: SimpleNamespace(
            ENVIRONMENT="production",
            active_database_url="postgresql+psycopg://u:p@dbhost/edem",
        ),
    )
    assert seed(db) == 1
    assert "production" in capsys.readouterr().err
    assert count(db, User) == 0


def test_it_shows_the_database_without_its_password(db, monkeypatch, capsys):
    monkeypatch.setattr(
        cli,
        "get_settings",
        lambda: SimpleNamespace(
            ENVIRONMENT="development",
            active_database_url="postgresql+psycopg://someuser:top-secret-db-pw@dbhost:5433/edem_matching",
        ),
    )
    seed(db)
    out = capsys.readouterr().out
    assert "dbhost" in out
    assert "top-secret-db-pw" not in out


def test_the_summary_lists_the_accounts_and_the_password(db, capsys):
    seed(db)
    out = capsys.readouterr().out
    assert cli.DEFAULT_PASSWORD in out
    for name in ("admin", "hospital1", "hospital3", "donor01", "donor22"):
        assert cli.email_for(name) in out
    assert "Created 28 demo accounts" in out


# ----------------------------------------------------- the matching showcase


def test_the_regular_donors_cover_every_blood_type(db):
    seed(db)
    regular = [
        donor
        for donor in db.scalars(
            select(Donor).join(User, User.id == Donor.user_id).order_by(User.email)
        )
        if "(rule demo)" not in donor.full_name
    ]
    assert len(regular) == 16
    assert {donor.blood_type for donor in regular} == set(BloodType)
    base = (cli.BASE_LATITUDE, cli.BASE_LONGITUDE)
    assert all(
        haversine_km(*base, donor.latitude, donor.longitude) <= 12.5
        for donor in regular
    )


def test_every_regular_donor_is_eligible_and_each_rule_demo_is_refused_for_its_reason(
    db, fixed_settings
):
    seed(db)
    hospital = db.scalar(select(Hospital).where(Hospital.name == FIRST_HOSPITAL))
    blood_request = make_blood_request(
        db, hospital=hospital, blood_type=BloodType.AB_POS
    )  # AB+ accepts everyone
    candidates = find_candidates(
        db, blood_request, radius_km=25, excluded=set(), limit=2000
    )
    evaluation = evaluate_candidates(
        candidates,
        requested_type=BloodType.AB_POS,
        hospital_latitude=blood_request.latitude,
        hospital_longitude=blood_request.longitude,
        rules=MatchingRules.from_settings(fixed_settings),
        today=datetime.now(UTC).date(),
    )
    assert len(evaluation.ranked) == 16
    # Unavailable and suspended donors never reach the rules (the database filter drops them),
    # and the far-away donor is outside the search area.
    assert evaluation.rejections == Counter(
        {Rejection.UNDERWEIGHT: 1, Rejection.TOO_OLD: 1, Rejection.DONATED_RECENTLY: 1}
    )


def test_an_o_positive_request_at_the_first_hospital_is_matched_with_six_donors(db):
    seed(db)
    hospital = db.scalar(select(Hospital).where(Hospital.name == FIRST_HOSPITAL))
    blood_request = make_blood_request(
        db,
        hospital=hospital,
        blood_type=BloodType.O_POS,
        status=RequestStatus.MATCHING_DONORS,
    )
    outcome = create_next_batch(db, blood_request.id)
    assert outcome.status == BatchStatus.CREATED
    assert len(outcome.matches) == 6  # four O+ and two O-
    assert outcome.rejections == Counter(
        {Rejection.UNDERWEIGHT: 1, Rejection.TOO_OLD: 1, Rejection.DONATED_RECENTLY: 1}
    )
