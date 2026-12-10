from datetime import UTC, datetime

from sqlalchemy import select

from app.models.enums import RequestStatus as S
from app.models.enums import UserRole
from app.models.notification import Notification
from app.models.request_status_history import RequestStatusHistory
from app.services.request_endings import (
    UNFULFILLED_TITLE,
    UNFULFILLED_TYPE,
    end_unfulfilled,
)
from tests.factories import make_blood_request, make_hospital, make_user

NOW = datetime(2026, 11, 20, 10, 0, tzinfo=UTC)
NOTE = "No eligible donors within 25 km"


def matching(db, hospital=None, **options):
    return make_blood_request(
        db, hospital=hospital or make_hospital(db), status=S.MATCHING_DONORS, **options
    )


def test_ending_a_request_changes_its_status_and_records_why(db):
    blood_request = matching(db)
    assert end_unfulfilled(db, blood_request, NOTE, now=NOW) is True
    db.commit()
    db.refresh(blood_request)
    assert blood_request.status == S.UNFULFILLED
    [row] = db.scalars(
        select(RequestStatusHistory).where(
            RequestStatusHistory.request_id == blood_request.id
        )
    )
    assert (row.from_status, row.to_status) == (S.MATCHING_DONORS, S.UNFULFILLED)
    assert row.changed_by is None
    assert row.note == NOTE


def test_a_request_that_is_not_matching_is_left_alone_and_nobody_is_told(db):
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=S.FULFILLED
    )
    assert end_unfulfilled(db, blood_request, NOTE, now=NOW) is False
    db.refresh(blood_request)
    assert blood_request.status == S.FULFILLED
    assert list(db.scalars(select(Notification))) == []
    assert list(db.scalars(select(RequestStatusHistory))) == []


def test_the_hospital_is_told_what_is_missing_and_why(db):
    hospital = make_hospital(db)
    blood_request = matching(db, hospital, units_needed=3)
    end_unfulfilled(db, blood_request, NOTE, now=NOW)
    [row] = db.scalars(select(Notification))
    assert row.user_id == hospital.user_id
    assert row.title == UNFULFILLED_TITLE
    assert row.type == UNFULFILLED_TYPE
    assert row.related_request_id == blood_request.id
    assert row.is_read is False
    assert (
        row.message
        == f"Your O+ request could not be fulfilled (3 units still missing). Reason: {NOTE}."
    )


def test_one_missing_unit_is_written_in_the_singular(db):
    blood_request = matching(db, units_needed=1)
    end_unfulfilled(db, blood_request, NOTE, now=NOW)
    [row] = db.scalars(select(Notification))
    assert "(1 unit still missing)" in row.message


def test_every_active_admin_is_told_and_inactive_ones_are_not(db):
    hospital = make_hospital(db, name="Tikur Anbessa Hospital")
    blood_request = matching(db, hospital, units_needed=2)
    first, second = make_user(db, UserRole.ADMIN), make_user(db, UserRole.ADMIN)
    inactive = make_user(db, UserRole.ADMIN, is_active=False)
    end_unfulfilled(db, blood_request, NOTE, now=NOW)

    rows = {row.user_id: row for row in db.scalars(select(Notification))}
    assert set(rows) == {hospital.user_id, first.id, second.id}
    assert inactive.id not in rows
    assert rows[first.id].message == (
        f"Tikur Anbessa Hospital: the O+ request could not be fulfilled (2 units still missing). Reason: {NOTE}."
    )


def test_without_any_admin_only_the_hospital_is_told(db):
    hospital = make_hospital(db)
    blood_request = matching(db, hospital)
    end_unfulfilled(db, blood_request, NOTE, now=NOW)
    assert [row.user_id for row in db.scalars(select(Notification))] == [
        hospital.user_id
    ]
