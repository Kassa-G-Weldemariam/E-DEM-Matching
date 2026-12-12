import uuid
from collections import Counter
from typing import Annotated

from fastapi import APIRouter, Query, status
from sqlalchemy.orm import Session

from app.api.deps import ApprovedHospital, DbSession, HospitalUser
from app.api.pagination import PageDep, paginated
from app.api.request_views import history_item, match_item
from app.core.exceptions import NotFoundException
from app.core.responses import success_response
from app.models.blood_bank import BloodBank
from app.models.enums import RequestStatus
from app.models.hospital import Hospital
from app.schemas.blood_request import BloodRequestCreate, BloodRequestResponse
from app.schemas.hospital import HospitalProfileInput, HospitalProfileResponse
from app.services import blood_requests as blood_request_service
from app.services import hospital_actions, request_queries
from app.services import hospitals as hospital_service
from app.services.ownership import get_match_for_request, get_request_for_hospital

router = APIRouter(prefix="/hospitals", tags=["Hospitals"])

# PROFILE routes use the plain HospitalUser guard, NOT ApprovedHospital: a new hospital has
# to be able to create its profile to get approved, and a pending one has to see its status.
# ACTION routes (requests) use ApprovedHospital.


def _profile_response(db: Session, hospital: Hospital) -> dict:
    blood_bank = db.get(BloodBank, hospital.blood_bank_id)
    response = HospitalProfileResponse.model_validate(hospital).model_copy(
        update={"blood_bank_name": blood_bank.name if blood_bank else None}
    )
    return response.model_dump(mode="json")


@router.post("/profile", status_code=status.HTTP_201_CREATED)
def create_profile(data: HospitalProfileInput, user: HospitalUser, db: DbSession):
    hospital = hospital_service.create_hospital_profile(db, user, data)
    return success_response(
        _profile_response(db, hospital),
        "Profile created. It is waiting for Admin approval",
    )


@router.get("/profile")
def get_profile(user: HospitalUser, db: DbSession):
    hospital = hospital_service.get_hospital_by_user(db, user.id)
    if hospital is None:
        raise NotFoundException("You have not created your hospital profile yet")
    return success_response(_profile_response(db, hospital))


@router.put("/profile")
def update_profile(data: HospitalProfileInput, user: HospitalUser, db: DbSession):
    hospital = hospital_service.get_hospital_by_user(db, user.id)
    if hospital is None:
        raise NotFoundException("You have not created your hospital profile yet")
    hospital = hospital_service.update_hospital_profile(db, hospital, data)
    return success_response(_profile_response(db, hospital), "Profile updated")


# ----------------------------------------------------------------- requests


@router.post("/requests", status_code=status.HTTP_201_CREATED)
def create_request(data: BloodRequestCreate, hospital: ApprovedHospital, db: DbSession):
    blood_request = blood_request_service.create_blood_request(db, hospital, data)
    return success_response(
        BloodRequestResponse.model_validate(blood_request).model_dump(mode="json"),
        "Blood request created",
    )


@router.get("/requests/{request_id}")
def get_request(request_id: uuid.UUID, hospital: ApprovedHospital, db: DbSession):
    blood_request = get_request_for_hospital(db, request_id, hospital)
    return success_response(
        BloodRequestResponse.model_validate(blood_request).model_dump(mode="json")
    )


@router.get("/requests")
def list_requests(
    hospital: ApprovedHospital,
    db: DbSession,
    page: PageDep,
    status_filter: Annotated[
        RequestStatus | None,
        Query(alias="status", description="Only requests in this status"),
    ] = None,
):
    rows, total = request_queries.list_hospital_requests(
        db, hospital.id, status=status_filter, limit=page.page_size, offset=page.offset
    )
    items = [
        BloodRequestResponse.model_validate(row).model_dump(mode="json") for row in rows
    ]
    return success_response(paginated(items, total, page))


@router.get("/requests/{request_id}/history")
def get_request_history(
    request_id: uuid.UUID, hospital: ApprovedHospital, db: DbSession
):
    blood_request = get_request_for_hospital(db, request_id, hospital)
    entries = request_queries.list_request_history(db, blood_request.id)
    return success_response(
        {"items": [history_item(entry).model_dump(mode="json") for entry in entries]}
    )


@router.get("/requests/{request_id}/matches")
def list_request_matches(
    request_id: uuid.UUID, hospital: ApprovedHospital, db: DbSession
):
    blood_request = get_request_for_hospital(db, request_id, hospital)
    entries = request_queries.list_request_matches(db, blood_request.id)
    counts = Counter(entry.match.status.value for entry in entries)
    return success_response(
        {
            "items": [match_item(entry).model_dump(mode="json") for entry in entries],
            "counts": dict(counts),
        }
    )


def _donor_action_response(
    db: Session, result: hospital_actions.ActionResult, message: str
):
    entry = request_queries.get_request_match(db, result.match.id)
    return success_response(
        {
            "match": match_item(entry).model_dump(mode="json"),
            "request": BloodRequestResponse.model_validate(
                result.blood_request
            ).model_dump(mode="json"),
        },
        message,
    )


@router.post("/requests/{request_id}/matches/{match_id}/arrived")
def mark_donor_arrived(
    request_id: uuid.UUID,
    match_id: uuid.UUID,
    hospital: ApprovedHospital,
    db: DbSession,
):
    blood_request = get_request_for_hospital(db, request_id, hospital)
    match = get_match_for_request(db, match_id, blood_request)
    result = hospital_actions.mark_arrived(db, blood_request, match)
    return _donor_action_response(
        db,
        result,
        "Donor marked as arrived"
        if result.changed
        else "This donor was already marked as arrived",
    )


@router.post("/requests/{request_id}/matches/{match_id}/confirm")
def confirm_donor_donation(
    request_id: uuid.UUID,
    match_id: uuid.UUID,
    hospital: ApprovedHospital,
    db: DbSession,
):
    blood_request = get_request_for_hospital(db, request_id, hospital)
    match = get_match_for_request(db, match_id, blood_request)
    result = hospital_actions.confirm_donation(db, hospital, blood_request, match)
    return _donor_action_response(
        db,
        result,
        "Donation confirmed"
        if result.changed
        else "This donation was already confirmed",
    )


@router.post("/requests/{request_id}/matches/{match_id}/defer")
def defer_donor(
    request_id: uuid.UUID,
    match_id: uuid.UUID,
    hospital: ApprovedHospital,
    db: DbSession,
):
    blood_request = get_request_for_hospital(db, request_id, hospital)
    match = get_match_for_request(db, match_id, blood_request)
    result = hospital_actions.defer_match(db, blood_request, match)
    return _donor_action_response(
        db,
        result,
        "Donor deferred" if result.changed else "This donor was already deferred",
    )


@router.post("/requests/{request_id}/cancel")
def cancel_blood_request(
    request_id: uuid.UUID, hospital: ApprovedHospital, db: DbSession
):
    blood_request = get_request_for_hospital(db, request_id, hospital)
    blood_request, changed = hospital_actions.cancel_request(
        db, hospital, blood_request
    )
    return success_response(
        BloodRequestResponse.model_validate(blood_request).model_dump(mode="json"),
        "Request cancelled" if changed else "This request was already cancelled",
    )
