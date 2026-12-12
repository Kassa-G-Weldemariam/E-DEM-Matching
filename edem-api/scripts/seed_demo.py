"""Create demo data for development: an admin, blood banks, hospitals and donors.

Run from the edem-api folder:

    uv run python -m scripts.seed_demo

Every account gets the same password: DEFAULT_PASSWORD, or SEED_PASSWORD from the environment.
The same password hash is reused for every account, so seeding takes about a second. That is
fine for demo data and wrong for real accounts. It refuses to run when ENVIRONMENT=production.

Safe to run again: if all the demo accounts exist it changes nothing, and if only some of them
exist it stops without adding anything.
"""

import argparse
import math
import os
import sys
from collections.abc import Callable, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import TypedDict

from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.session import get_session_factory
from app.models.blood_bank import BloodBank
from app.models.donor import Donor
from app.models.enums import (
    ApprovalStatus,
    BloodType,
    Gender,
    UserRole,
    VerificationStatus,
)
from app.models.hospital import Hospital
from app.models.user import User
from app.schemas.auth import PASSWORD_MAX_LENGTH

SessionProvider = Callable[[], AbstractContextManager[Session]]

DEMO_DOMAIN = "edem-demo.org"
DEFAULT_PASSWORD = "Demo-Pass-2026"
MIN_PASSWORD_LENGTH = (
    12  # the admin minimum, because one password is shared by every account
)
CITY = "Addis Ababa"

# The first hospital sits here. The regular donors are placed around this point.
BASE_LATITUDE, BASE_LONGITUDE = 9.03, 38.74
KM_PER_DEGREE = 111.32

# key, name, address, latitude, longitude
BANKS = [
    ("bank1", "Demo Blood Bank (Churchill)", "Churchill Avenue", 9.0310, 38.7500),
    ("bank2", "Demo Blood Bank (Mexico)", "Mexico Square", 9.0120, 38.7440),
]

# key, name, address, latitude, longitude, blood bank key, approval
HOSPITALS = [
    (
        "hospital1",
        "Demo Hospital (Bole)",
        "Bole Road",
        BASE_LATITUDE,
        BASE_LONGITUDE,
        "bank1",
        ApprovalStatus.APPROVED,
    ),
    (
        "hospital2",
        "Demo Hospital (Piassa)",
        "Piassa",
        9.0350,
        38.7500,
        "bank2",
        ApprovalStatus.APPROVED,
    ),
    (
        "hospital3",
        "Demo Hospital (Pending)",
        "Kazanchis",
        9.0200,
        38.7600,
        "bank1",
        ApprovalStatus.PENDING,
    ),
]

B = BloodType
# Four O+ and two O- among 16 regular donors, so an O+ request matches exactly six of them.
REGULAR_BLOOD_TYPES = [
    B.O_POS,
    B.O_POS,
    B.A_POS,
    B.B_POS,
    B.O_NEG,
    B.A_POS,
    B.O_POS,
    B.B_POS,
    B.AB_POS,
    B.A_NEG,
    B.O_POS,
    B.B_NEG,
    B.A_POS,
    B.O_NEG,
    B.B_POS,
    B.AB_NEG,
]
FIRST_NAMES = [
    "Abebe",
    "Almaz",
    "Bekele",
    "Chaltu",
    "Dawit",
    "Eden",
    "Fikru",
    "Genet",
    "Hana",
    "Kebede",
    "Lemlem",
    "Mulugeta",
    "Nardos",
    "Samuel",
    "Tigist",
    "Yonas",
]
FATHER_NAMES = [
    "Alemu",
    "Bekele",
    "Girma",
    "Haile",
    "Kassa",
    "Mekonnen",
    "Tadesse",
    "Wolde",
]

REGULAR_DONOR_COUNT = len(REGULAR_BLOOD_TYPES)
RULE_DEMO_COUNT = 6
DONOR_COUNT = REGULAR_DONOR_COUNT + RULE_DEMO_COUNT


class SeedError(Exception):
    """The demo data could not be created. The message is meant to be shown to a person."""


class DonorProfile(TypedDict):
    """The add_donor fields that the rule demo donors share."""

    blood_type: BloodType
    gender: Gender
    age: int
    weight_kg: float
    latitude: float
    longitude: float


@dataclass
class SeedReport:
    already_seeded: bool = False
    accounts: list[tuple[str, str]] = field(
        default_factory=list
    )  # (role, email) of the accounts created


def email_for(name: str) -> str:
    return f"seed-{name}@{DEMO_DOMAIN}"


def demo_emails() -> list[str]:
    names = [
        "admin",
        *(bank[0] for bank in BANKS),
        *(hospital[0] for hospital in HOSPITALS),
    ]
    names += [f"donor{number:02d}" for number in range(1, DONOR_COUNT + 1)]
    return [email_for(name) for name in names]


def _offset(km: float, bearing_degrees: float) -> tuple[float, float]:
    """A point `km` kilometres from the base point (flat-earth maths: fine for a demo)."""
    north = km * math.cos(math.radians(bearing_degrees))
    east = km * math.sin(math.radians(bearing_degrees))
    latitude = BASE_LATITUDE + north / KM_PER_DEGREE
    longitude = BASE_LONGITUDE + east / (
        KM_PER_DEGREE * math.cos(math.radians(BASE_LATITUDE))
    )
    return latitude, longitude


def seed_demo_data(
    db: Session, password: str, *, today: date | None = None
) -> SeedReport:
    """Create the demo world. Commits at the end, or changes nothing."""
    if not MIN_PASSWORD_LENGTH <= len(password) <= PASSWORD_MAX_LENGTH:
        raise SeedError(
            f"The password must be between {MIN_PASSWORD_LENGTH} and {PASSWORD_MAX_LENGTH} characters"
        )
    day = today or datetime.now(UTC).date()

    wanted = demo_emails()
    existing = set(db.scalars(select(User.email).where(User.email.in_(wanted))))
    if existing == set(wanted):
        return SeedReport(already_seeded=True)
    if existing:
        raise SeedError(
            f"{len(existing)} of the {len(wanted)} demo accounts already exist (for example {min(existing)}), "
            "so the demo data is only partly there. Remove them, or start from a fresh database"
        )

    report = SeedReport()
    password_hash = hash_password(password)
    phone_numbers = iter(range(1, 10_000))

    def new_user(name: str, role: UserRole, phone: str | None = None) -> User:
        user = User(
            email=email_for(name),
            phone=phone,
            password_hash=password_hash,
            role=role,
            is_active=True,
        )
        db.add(user)
        db.flush()
        report.accounts.append((role.value, user.email))
        return user

    def contact_phone() -> str:
        return f"+2511100{next(phone_numbers):05d}"

    admin = new_user("admin", UserRole.ADMIN)

    banks: dict[str, BloodBank] = {}
    for key, name, address, latitude, longitude in BANKS:
        owner = new_user(key, UserRole.BLOOD_BANK)
        bank = BloodBank(
            user_id=owner.id,
            name=name,
            address=address,
            city=CITY,
            latitude=latitude,
            longitude=longitude,
            contact_phone=contact_phone(),
            is_active=True,
            approval_status=ApprovalStatus.APPROVED,
        )
        db.add(bank)
        db.flush()
        banks[key] = bank

    for key, name, address, latitude, longitude, bank_key, approval in HOSPITALS:
        owner = new_user(key, UserRole.HOSPITAL)
        db.add(
            Hospital(
                user_id=owner.id,
                blood_bank_id=banks[bank_key].id,
                name=name,
                address=address,
                city=CITY,
                latitude=latitude,
                longitude=longitude,
                contact_phone=contact_phone(),
                approval_status=approval,
            )
        )
    db.flush()

    def add_donor(
        number: int,
        name: str,
        bank: BloodBank,
        *,
        blood_type: BloodType,
        gender: Gender,
        age: int,
        weight_kg: float,
        latitude: float,
        longitude: float,
        verified: bool = False,
        is_available: bool = True,
        last_donation_date: date | None = None,
        suspended: bool = False,
    ) -> None:
        owner = new_user(
            f"donor{number:02d}", UserRole.DONOR, phone=f"+251911{number:06d}"
        )
        status = (
            VerificationStatus.SUSPENDED
            if suspended
            else VerificationStatus.VERIFIED
            if verified
            else VerificationStatus.UNVERIFIED
        )
        donor = Donor(
            user_id=owner.id,
            blood_bank_id=bank.id,
            full_name=name,
            blood_type=blood_type,
            gender=gender,
            date_of_birth=date(day.year - age, 6, 15),
            weight_kg=weight_kg,
            latitude=latitude,
            longitude=longitude,
            is_available=is_available,
            last_donation_date=last_donation_date,
            verification_status=status,
        )
        if suspended:  # the database requires who, when and why
            donor.suspended_by = admin.id
            donor.suspended_at = datetime.now(UTC)
            donor.suspension_reason = "Demo: a suspended account"
        db.add(donor)

    # Regular donors: eligible, spread around the first hospital.
    for number, blood_type in enumerate(REGULAR_BLOOD_TYPES, start=1):
        latitude, longitude = _offset(1.5 + (number - 1) * 0.7, (number * 53) % 360)
        add_donor(
            number,
            f"{FIRST_NAMES[number - 1]} {FATHER_NAMES[(number * 3) % 8]}",
            banks["bank1" if number % 2 else "bank2"],
            blood_type=blood_type,
            gender=Gender.FEMALE if number % 2 else Gender.MALE,
            age=24 + (number * 3) % 20,
            weight_kg=float(55 + (number * 7) % 31),
            latitude=latitude,
            longitude=longitude,
            verified=number % 3 == 1,
        )

    # Rule demos: each one fails exactly one matching rule. All are O+.
    nearby_latitude, nearby_longitude = _offset(4.0, 200)
    base: DonorProfile = {
        "blood_type": BloodType.O_POS,
        "gender": Gender.MALE,
        "age": 30,
        "weight_kg": 70.0,
        "latitude": nearby_latitude,
        "longitude": nearby_longitude,
    }
    first = REGULAR_DONOR_COUNT + 1
    add_donor(
        first, "Underweight (rule demo)", banks["bank1"], **(base | {"weight_kg": 45.0})
    )
    add_donor(first + 1, "Too old (rule demo)", banks["bank1"], **(base | {"age": 70}))
    add_donor(
        first + 2,
        "Donated recently (rule demo)",
        banks["bank1"],
        **base,
        last_donation_date=day - timedelta(days=10),
    )
    add_donor(
        first + 3, "Unavailable (rule demo)", banks["bank1"], **base, is_available=False
    )
    add_donor(
        first + 4, "Suspended (rule demo)", banks["bank1"], **base, suspended=True
    )
    add_donor(
        first + 5,
        "Far away (rule demo)",
        banks["bank1"],
        **(base | {"latitude": 8.54, "longitude": 39.27}),
    )

    db.commit()
    return report


def main(
    argv: Sequence[str] | None = None, session_provider: SessionProvider | None = None
) -> int:
    parser = argparse.ArgumentParser(description="Create demo data for development.")
    parser.parse_args(argv)

    settings = get_settings()
    if settings.ENVIRONMENT == "production":
        print(
            "Error: this development helper refuses to run when ENVIRONMENT=production.",
            file=sys.stderr,
        )
        return 1
    print(
        f"Database: {make_url(settings.active_database_url).render_as_string(hide_password=True)}"
    )

    password = os.environ.get("SEED_PASSWORD") or DEFAULT_PASSWORD
    provider = session_provider or get_session_factory()
    try:
        with provider() as db:
            report = seed_demo_data(db, password)
    except SeedError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1

    if report.already_seeded:
        print("The demo data is already there. Nothing was changed.")
        return 0

    print(
        f"Created {len(report.accounts)} demo accounts. Every account uses the password: {password}"
    )
    print()
    print(f"  Admin                   {email_for('admin')}")
    print(f"  Blood banks             {email_for('bank1')}, {email_for('bank2')}")
    print(
        f"  Hospitals (approved)    {email_for('hospital1')}, {email_for('hospital2')}"
    )
    print(f"  Hospital (pending)      {email_for('hospital3')}")
    print(f"  Donors                  {email_for('donor01')} to {email_for('donor16')}")
    print(f"  Rule demos (all O+)     {email_for('donor17')} to {email_for('donor22')}")
    print()
    print(
        f"Log in on your phone as {email_for('donor01')} (O+, verified, 1.5 km from the first hospital)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
