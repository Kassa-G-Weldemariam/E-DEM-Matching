import logging
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import event, func, select

from app.core.config import get_settings
from app.models.enums import MatchStatus as M
from app.models.enums import RequestStatus as S
from app.models.enums import UserRole
from app.models.match import Match
from app.models.notification import Notification
from app.models.request_status_history import RequestStatusHistory
from app.services import donor_notifications, donor_responses, escalation, matching
from app.services.escalation import (
    Action,
    escalate_request,
    find_requests_needing_attention,
    is_due,
    process_donor_deadlines,
    status_counts,
)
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
PAST = NOW - timedelta(minutes=1)
FUTURE = NOW + timedelta(minutes=3)
MAX_BATCHES = 3
NOT_MATCHING = [S.PENDING_BLOOD_BANK, S.FULFILLED, S.UNFULFILLED, S.CANCELLED]


@pytest.fixture(autouse=True)
def fixed_settings(monkeypatch):
    """The same settings everywhere, whatever is in your .env."""
    settings = get_settings().model_copy(
        update={
            "MAX_BATCHES": MAX_BATCHES,
            "DONORS_PER_BATCH": 15,
            "DONOR_RESPONSE_TIMEOUT_MINUTES": 6,
            "MAX_MATCHING_RADIUS_KM": 25,
            "MIN_AGE_YEARS": 18,
            "UPPER_AGE_LIMIT_YEARS": 65,
            "MIN_WEIGHT_KG": 50,
            "MIN_DAYS_BETWEEN_DONATIONS_MALE": 90,
            "MIN_DAYS_BETWEEN_DONATIONS_FEMALE": 120,
            "DISTANCE_BAND_KM": 2,
            "ACCEPTANCE_CAP_MULTIPLIER": 1.5,
        }
    )
    for module in (escalation, matching, donor_notifications, donor_responses):
        monkeypatch.setattr(module, "get_settings", lambda: settings)


class FakeClient:
    def __init__(self):
        self.calls = []

    def send(self, token, title, body, data, *, ttl):
        self.calls.append(
            SimpleNamespace(token=token, title=title, body=body, data=data, ttl=ttl)
        )


# ------------------------------------------------------------------ helpers


def matching_request(
    db,
    *,
    hospital=None,
    units_needed=2,
    current_batch=1,
    deadline=PAST,
    status=S.MATCHING_DONORS,
    **options,
):
    blood_request = make_blood_request(
        db,
        hospital=hospital or make_hospital(db),
        status=status,
        units_needed=units_needed,
        donor_deadline=deadline,
        **options,
    )
    blood_request.current_batch = current_batch
    db.commit()
    return blood_request


def add_match(db, blood_request, status=M.NOTIFIED, batch=1, donor=None):
    return make_match(
        db,
        blood_request=blood_request,
        donor=donor or make_donor(db),
        batch_number=batch,
        status=status,
    )


def donor_with_user(db):
    user = make_user(db, UserRole.DONOR)
    return user, make_donor(db, user=user)


def refreshed(db, obj):
    db.refresh(obj)
    return obj


def match_count(db, blood_request=None) -> int:
    query = select(func.count()).select_from(Match)
    if blood_request is not None:
        query = query.where(Match.request_id == blood_request.id)
    return db.scalar(query)


def history_of(db, blood_request):
    return list(
        db.scalars(
            select(RequestStatusHistory).where(
                RequestStatusHistory.request_id == blood_request.id
            )
        )
    )


def due_ids(db, limit=100):
    return find_requests_needing_attention(
        db, now=NOW, limit=limit, max_batches=MAX_BATCHES
    )


# =========================================================== which requests are due

# (name, due?, request options, statuses of the matches)
SCENARIOS = [
    ("deadline passed", True, {"deadline": PAST}, [M.NOTIFIED]),
    ("deadline exactly now", True, {"deadline": NOW}, [M.NOTIFIED]),
    ("still waiting for answers", False, {"deadline": FUTURE}, [M.NOTIFIED]),
    ("everyone answered early", True, {"deadline": FUTURE}, [M.DECLINED, M.ACCEPTED]),
    (
        "one donor still answering",
        False,
        {"deadline": FUTURE},
        [M.DECLINED, M.NOTIFIED],
    ),
    ("covered, no timer", False, {"deadline": None}, [M.ACCEPTED, M.ACCEPTED]),
    (
        "covered by a donor who arrived",
        False,
        {"deadline": None, "units_needed": 1},
        [M.ARRIVED],
    ),
    ("not covered, no timer", True, {"deadline": None}, [M.ACCEPTED]),
    ("first batch never created", True, {"deadline": None, "current_batch": 0}, []),
    (
        "all batches used, donors on their way",
        False,
        {"deadline": None, "current_batch": 3},
        [M.ACCEPTED],
    ),
    (
        "all batches used, nobody left",
        True,
        {"deadline": None, "current_batch": 3},
        [M.DECLINED],
    ),
    (
        "all batches used, nobody at all",
        True,
        {"deadline": None, "current_batch": 3},
        [],
    ),
    (
        "last batch, deadline passed",
        True,
        {"deadline": PAST, "current_batch": 3},
        [M.NOTIFIED],
    ),
    (
        "no units left (donations)",
        False,
        {"deadline": PAST, "units_confirmed": 2},
        [M.NOTIFIED],
    ),
    (
        "no units left (stock)",
        False,
        {"deadline": PAST, "units_from_inventory": 2},
        [M.NOTIFIED],
    ),
    (
        "one unit still missing after stock and donations",
        True,
        {
            "deadline": PAST,
            "units_needed": 3,
            "units_from_inventory": 1,
            "units_confirmed": 1,
        },
        [M.NOTIFIED],
    ),
    (
        "pending blood bank",
        False,
        {"deadline": PAST, "status": S.PENDING_BLOOD_BANK},
        [M.NOTIFIED],
    ),
    ("fulfilled", False, {"deadline": PAST, "status": S.FULFILLED}, [M.NOTIFIED]),
    ("unfulfilled", False, {"deadline": PAST, "status": S.UNFULFILLED}, [M.NOTIFIED]),
    ("cancelled", False, {"deadline": PAST, "status": S.CANCELLED}, [M.NOTIFIED]),
    (
        "donors who donated do not cover",
        True,
        {"deadline": None},
        [M.DONATED, M.DONATED],
    ),
    (
        "closed matches do not cover",
        True,
        {"deadline": None, "units_needed": 1},
        [M.DECLINED, M.EXPIRED, M.DEFERRED, M.NO_SHOW, M.RELEASED],
    ),
]
SCENARIO_IDS = [scenario[0] for scenario in SCENARIOS]


def build(db, options, statuses):
    blood_request = matching_request(db, **options)
    for status in statuses:
        add_match(db, blood_request, status)
    return blood_request


@pytest.mark.parametrize("name,expected,options,statuses", SCENARIOS, ids=SCENARIO_IDS)
def test_which_requests_need_attention(db, name, expected, options, statuses):
    blood_request = build(db, options, statuses)
    assert (blood_request.id in due_ids(db)) is expected


@pytest.mark.parametrize("name,expected,options,statuses", SCENARIOS, ids=SCENARIO_IDS)
def test_the_python_rule_agrees_with_the_database_rule(
    db, name, expected, options, statuses
):
    blood_request = build(db, options, statuses)
    assert (
        is_due(blood_request, status_counts(db, blood_request.id), NOW, MAX_BATCHES)
        is expected
    )


def test_the_oldest_deadlines_come_first_and_the_limit_is_respected(db):
    newest = matching_request(db, deadline=NOW - timedelta(minutes=10))
    oldest = matching_request(db, deadline=NOW - timedelta(minutes=30))
    middle = matching_request(db, deadline=NOW - timedelta(minutes=20))
    for blood_request in (newest, oldest, middle):
        add_match(db, blood_request)
    assert due_ids(db) == [oldest.id, middle.id, newest.id]
    assert due_ids(db, limit=2) == [oldest.id, middle.id]


# ============================================================ escalate_request


def test_unanswered_matches_expire_and_answered_ones_are_left_alone(db):
    blood_request = matching_request(db, units_needed=3)
    waiting = add_match(db, blood_request, M.NOTIFIED)
    accepted = add_match(db, blood_request, M.ACCEPTED)
    declined = add_match(db, blood_request, M.DECLINED)
    make_donor(db)  # someone for the next batch, so the request stays open
    result = escalate_request(db, blood_request.id, now=NOW)
    assert result.expired == 1
    assert [refreshed(db, match).status for match in (waiting, accepted, declined)] == [
        M.EXPIRED,
        M.ACCEPTED,
        M.DECLINED,
    ]


def test_accepted_donors_who_cover_the_units_stop_the_asking(db):
    blood_request = matching_request(db, units_needed=1)
    accepted = add_match(db, blood_request, M.ACCEPTED)
    waiting = [add_match(db, blood_request) for _ in range(2)]
    make_donor(db)  # available, but not needed
    result = escalate_request(db, blood_request.id, now=NOW)
    db.refresh(blood_request)
    assert result.action == Action.COVERED
    assert result.expired == 2
    assert all(refreshed(db, match).status == M.EXPIRED for match in waiting)
    assert refreshed(db, accepted).status == M.ACCEPTED
    assert blood_request.status == S.MATCHING_DONORS
    assert blood_request.donor_deadline is None
    assert blood_request.current_batch == 1
    assert match_count(db, blood_request) == 3


def test_a_donor_who_arrived_counts_as_covering(db):
    blood_request = matching_request(db, units_needed=1)
    add_match(db, blood_request, M.ARRIVED)
    add_match(db, blood_request, M.NOTIFIED)
    assert escalate_request(db, blood_request.id, now=NOW).action == Action.COVERED


def test_the_next_batch_asks_donors_who_were_not_asked_before(db):
    blood_request = matching_request(db, units_needed=2)
    add_match(db, blood_request, M.DECLINED)
    add_match(db, blood_request, M.NOTIFIED)
    fresh = [make_donor(db), make_donor(db)]
    result = escalate_request(db, blood_request.id, now=NOW)
    db.refresh(blood_request)
    assert result.action == Action.NEXT_BATCH
    assert result.batch_number == 2
    assert {match.donor_id for match in result.matches} == {donor.id for donor in fresh}
    assert {match.batch_number for match in result.matches} == {2}
    assert blood_request.current_batch == 2
    assert blood_request.donor_deadline == NOW + timedelta(minutes=6)
    assert match_count(db, blood_request) == 4


def test_the_donors_of_the_next_batch_get_in_app_notifications(db):
    blood_request = matching_request(db)
    add_match(db, blood_request, M.DECLINED)
    user, _ = donor_with_user(db)
    escalate_request(db, blood_request.id, now=NOW)
    db.commit()
    [row] = db.scalars(select(Notification))
    assert row.user_id == user.id
    assert row.related_request_id == blood_request.id


def test_no_more_donors_and_nobody_on_their_way_ends_the_request(db):
    blood_request = matching_request(db, units_needed=2)
    add_match(db, blood_request, M.DECLINED)
    add_match(db, blood_request, M.DECLINED)
    result = escalate_request(db, blood_request.id, now=NOW)
    db.commit()
    assert result.action == Action.UNFULFILLED
    assert refreshed(db, blood_request).status == S.UNFULFILLED
    [row] = history_of(db, blood_request)
    assert (row.from_status, row.to_status) == (S.MATCHING_DONORS, S.UNFULFILLED)
    assert row.changed_by is None
    assert row.note == "No more eligible donors within 25 km after 1 batch"


def test_the_unfulfilled_note_counts_why_donors_were_refused(db):
    blood_request = matching_request(db, units_needed=2)
    add_match(db, blood_request, M.DECLINED)
    make_donor(db, weight_kg=45.0)
    result = escalate_request(db, blood_request.id, now=NOW)
    assert result.action == Action.UNFULFILLED
    assert (
        result.note
        == "No more eligible donors within 25 km after 1 batch (1 underweight)"
    )


def test_the_hospital_and_every_active_admin_are_told_when_the_request_ends(db):
    hospital = make_hospital(db)
    blood_request = matching_request(db, hospital=hospital)
    add_match(db, blood_request, M.DECLINED)
    admins = [make_user(db, UserRole.ADMIN) for _ in range(2)]
    inactive = make_user(db, UserRole.ADMIN, is_active=False)
    escalate_request(db, blood_request.id, now=NOW)
    db.commit()
    rows = list(db.scalars(select(Notification)))
    recipients = {row.user_id for row in rows}
    assert recipients == {hospital.user_id, *(admin.id for admin in admins)}
    assert inactive.id not in recipients
    assert {row.type for row in rows} == {"request_unfulfilled"}


def test_donors_on_their_way_make_the_request_wait_when_nobody_else_can_be_asked(db):
    blood_request = matching_request(db, units_needed=3)
    add_match(db, blood_request, M.ACCEPTED)
    add_match(db, blood_request, M.DECLINED)
    result = escalate_request(db, blood_request.id, now=NOW)
    db.refresh(blood_request)
    assert result.action == Action.WAITING
    assert blood_request.status == S.MATCHING_DONORS
    assert blood_request.current_batch == MAX_BATCHES  # the marker: nobody else to ask
    assert blood_request.donor_deadline is None
    assert list(db.scalars(select(Notification))) == []


def test_a_waiting_request_is_not_picked_up_again(db):
    blood_request = matching_request(db, units_needed=3)
    add_match(db, blood_request, M.ACCEPTED)
    escalate_request(db, blood_request.id, now=NOW)
    db.commit()
    assert due_ids(db) == []
    assert process_donor_deadlines(db, now=NOW) == 0


def test_all_batches_used_and_nobody_on_their_way_ends_the_request(db):
    blood_request = matching_request(db, current_batch=3)
    add_match(db, blood_request, M.DECLINED)
    fresh = make_donor(db)  # there is someone, but the batches are used up
    result = escalate_request(db, blood_request.id, now=NOW)
    assert result.action == Action.UNFULFILLED
    assert (
        result.note
        == "All 3 donor batches were used or no more eligible donors were found"
    )
    assert match_count(db, blood_request) == 1
    assert fresh.id not in {match.donor_id for match in db.scalars(select(Match))}


def test_all_batches_used_but_donors_on_their_way_makes_the_request_wait(db):
    blood_request = matching_request(db, current_batch=3)
    add_match(db, blood_request, M.ACCEPTED)
    make_donor(db)
    result = escalate_request(db, blood_request.id, now=NOW)
    db.refresh(blood_request)
    assert result.action == Action.WAITING
    assert blood_request.donor_deadline is None
    assert blood_request.status == S.MATCHING_DONORS
    assert match_count(db, blood_request) == 1


def test_a_request_that_never_started_matching_gets_its_first_batch(db):
    blood_request = matching_request(db, current_batch=0, deadline=None)
    fresh = [make_donor(db), make_donor(db)]
    result = escalate_request(db, blood_request.id, now=NOW)
    db.refresh(blood_request)
    assert result.action == Action.NEXT_BATCH
    assert result.batch_number == 1
    assert {match.donor_id for match in result.matches} == {donor.id for donor in fresh}
    assert blood_request.current_batch == 1
    assert blood_request.donor_deadline == NOW + timedelta(minutes=6)


def test_a_request_that_never_started_and_has_no_donors_ends_with_the_first_batch_wording(
    db,
):
    blood_request = matching_request(db, current_batch=0, deadline=None)
    result = escalate_request(db, blood_request.id, now=NOW)
    assert result.action == Action.UNFULFILLED
    assert result.note == "No eligible donors within 25 km"


def test_a_request_that_is_not_due_is_left_alone(db):
    blood_request = matching_request(db, deadline=FUTURE)
    waiting = add_match(db, blood_request, M.NOTIFIED)
    make_donor(db)
    result = escalate_request(db, blood_request.id, now=NOW)
    assert result.action == Action.SKIPPED
    assert refreshed(db, waiting).status == M.NOTIFIED
    assert refreshed(db, blood_request).current_batch == 1
    assert match_count(db, blood_request) == 1


@pytest.mark.parametrize("status", NOT_MATCHING)
def test_requests_in_other_statuses_are_skipped(db, status):
    blood_request = matching_request(db, status=status)
    waiting = add_match(db, blood_request, M.NOTIFIED)
    assert escalate_request(db, blood_request.id, now=NOW).action == Action.SKIPPED
    assert refreshed(db, waiting).status == M.NOTIFIED
    assert refreshed(db, blood_request).status == status


def test_an_unknown_request_is_skipped(db):
    assert escalate_request(db, uuid.uuid4(), now=NOW).action == Action.SKIPPED


def test_a_request_with_no_units_left_is_skipped(db):
    blood_request = matching_request(db, units_confirmed=2)
    waiting = add_match(db, blood_request, M.NOTIFIED)
    assert escalate_request(db, blood_request.id, now=NOW).action == Action.SKIPPED
    assert refreshed(db, waiting).status == M.NOTIFIED


def test_the_request_is_locked_before_anything_is_counted(db):
    blood_request = matching_request(db)
    add_match(db, blood_request, M.NOTIFIED)
    statements: list[str] = []

    def record(connection, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    connection = db.get_bind()
    event.listen(connection, "before_cursor_execute", record)
    try:
        escalate_request(db, blood_request.id, now=NOW)
    finally:
        event.remove(connection, "before_cursor_execute", record)

    lock = next(i for i, sql in enumerate(statements) if "FOR UPDATE" in sql.upper())
    count = next(
        i
        for i, sql in enumerate(statements)
        if "count(" in sql.lower() and "matches" in sql
    )
    assert lock < count


def test_escalating_leaves_the_commit_to_the_caller(db):
    blood_request = matching_request(db)
    waiting = add_match(db, blood_request, M.NOTIFIED)
    make_donor(db)
    assert escalate_request(db, blood_request.id, now=NOW).action == Action.NEXT_BATCH
    db.rollback()
    assert refreshed(db, waiting).status == M.NOTIFIED
    assert match_count(db, blood_request) == 1


def test_a_late_accept_after_the_timeout_is_refused(client, db):
    blood_request = matching_request(db, units_needed=2)
    user, donor = donor_with_user(db)
    match = add_match(db, blood_request, M.NOTIFIED, donor=donor)
    make_donor(db)  # the next batch has someone, so the request stays open
    escalate_request(db, blood_request.id, now=NOW)
    db.commit()
    response = client.post(
        f"/v1/donors/requests/{match.id}/accept", headers=auth_headers(user)
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "INVALID_STATUS_TRANSITION"
    assert "time" in response.json()["error"]["message"].lower()


def test_a_withdrawal_that_uncovers_the_request_asks_the_next_donors(client, db):
    blood_request = matching_request(db, units_needed=1, deadline=None)
    user, donor = donor_with_user(db)
    accepted = add_match(db, blood_request, M.ACCEPTED, donor=donor)
    fresh = make_donor(db)
    assert due_ids(db) == []  # covered by the donor on their way

    response = client.post(
        f"/v1/donors/requests/{accepted.id}/withdraw", headers=auth_headers(user)
    )
    assert response.status_code == 200
    assert due_ids(db) == [blood_request.id]

    assert process_donor_deadlines(db, now=NOW) == 1
    [new] = db.scalars(
        select(Match).where(
            Match.request_id == blood_request.id, Match.batch_number == 2
        )
    )
    assert new.donor_id == fresh.id


def test_when_every_donor_has_answered_the_next_batch_does_not_wait_for_the_timer(db):
    blood_request = matching_request(db, deadline=FUTURE)
    add_match(db, blood_request, M.DECLINED)
    add_match(db, blood_request, M.DECLINED)
    make_donor(db)
    assert process_donor_deadlines(db, now=NOW) == 1
    db.refresh(blood_request)
    assert blood_request.current_batch == 2
    assert blood_request.donor_deadline == NOW + timedelta(minutes=6)


# ======================================================= process_donor_deadlines


def test_it_returns_how_many_requests_it_acted_on(db):
    first, second = matching_request(db), matching_request(db)
    for blood_request in (first, second):
        add_match(db, blood_request, M.DECLINED)
    make_donor(db)
    assert process_donor_deadlines(db, now=NOW) == 2


def test_requests_that_are_not_due_are_not_counted(db):
    due = matching_request(db)
    add_match(db, due, M.DECLINED)
    not_due = matching_request(db, deadline=FUTURE)
    add_match(db, not_due, M.NOTIFIED)
    make_donor(db)
    assert process_donor_deadlines(db, now=NOW) == 1


def test_the_results_are_committed(db):
    blood_request = matching_request(db)
    add_match(db, blood_request, M.DECLINED)
    make_donor(db)
    process_donor_deadlines(db, now=NOW)
    db.rollback()  # anything that was not committed would disappear now
    assert match_count(db, blood_request) == 2


def test_running_twice_does_nothing_the_second_time(db):
    blood_request = matching_request(db)
    add_match(db, blood_request, M.DECLINED)
    make_donor(db)
    assert process_donor_deadlines(db, now=NOW) == 1
    assert process_donor_deadlines(db, now=NOW) == 0
    assert match_count(db, blood_request) == 2


def test_the_push_goes_out_after_the_batch_is_saved(db, monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr(donor_notifications, "get_push_client", lambda: fake)
    blood_request = matching_request(db)
    add_match(db, blood_request, M.DECLINED)
    user = make_user(db, UserRole.DONOR)
    make_donor(db, user=user)
    make_device(db, user=user, token="push-token-" + "x" * 40)
    process_donor_deadlines(db, now=NOW)
    [call] = fake.calls
    assert call.data["request_id"] == str(blood_request.id)
    assert call.title == "O+ blood needed"


def test_a_push_failure_does_not_undo_the_batch(db, monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("push service down")

    monkeypatch.setattr(matching, "notify_batch", broken)
    blood_request = matching_request(db)
    add_match(db, blood_request, M.DECLINED)
    make_donor(db)
    assert process_donor_deadlines(db, now=NOW) == 1
    assert match_count(db, blood_request) == 2
    assert refreshed(db, blood_request).current_batch == 2


def test_one_failing_request_does_not_stop_the_others(db, monkeypatch, caplog):
    broken = matching_request(
        db, deadline=NOW - timedelta(minutes=10)
    )  # the oldest, so it goes first
    healthy = matching_request(db, deadline=NOW - timedelta(minutes=5))
    add_match(db, broken)
    add_match(db, healthy)
    make_donor(db)
    real = escalation.escalate_request

    def fails_for_one(session, request_id, **kwargs):
        if request_id == broken.id:
            raise RuntimeError("database hiccup")
        return real(session, request_id, **kwargs)

    monkeypatch.setattr(escalation, "escalate_request", fails_for_one)

    with caplog.at_level(logging.ERROR, logger="app.escalation"):
        assert process_donor_deadlines(db, now=NOW) == 1

    assert refreshed(db, broken).current_batch == 1
    assert refreshed(db, healthy).current_batch == 2
    errors = [record for record in caplog.records if record.name == "app.escalation"]
    assert len(errors) == 1 and errors[0].exc_info is not None


def test_the_limit_is_respected_and_the_oldest_go_first(db):
    requests = [
        matching_request(db, deadline=NOW - timedelta(minutes=minutes))
        for minutes in (30, 20, 10)
    ]
    for blood_request in requests:
        add_match(db, blood_request)
    make_donor(db)
    assert process_donor_deadlines(db, now=NOW, limit=2) == 2
    assert [
        refreshed(db, blood_request).current_batch for blood_request in requests
    ] == [2, 2, 1]
    assert process_donor_deadlines(db, now=NOW, limit=2) == 1


def test_the_default_time_is_the_current_time(db):
    blood_request = matching_request(
        db, deadline=datetime.now(UTC) - timedelta(minutes=1)
    )
    add_match(db, blood_request)
    make_donor(db)
    assert process_donor_deadlines(db) == 1


# ============================================================ in the sweep


def test_run_sweep_escalates_donor_deadlines(db):
    blood_request = matching_request(db)
    add_match(db, blood_request, M.DECLINED)
    make_donor(db)
    assert run_sweep(db, now=NOW) == SweepResult(
        response_timeouts=0, donor_escalations=1
    )
    assert refreshed(db, blood_request).current_batch == 2


def test_run_sweep_runs_both_passes(db):
    pending = make_blood_request(
        db, hospital=make_hospital(db), response_deadline=NOW - timedelta(minutes=5)
    )
    due = matching_request(db)
    add_match(db, due, M.DECLINED)
    make_donor(db)  # eligible for both requests
    assert run_sweep(db, now=NOW) == SweepResult(
        response_timeouts=1, donor_escalations=1
    )
    assert refreshed(db, pending).status == S.MATCHING_DONORS
    assert refreshed(db, due).current_batch == 2


def test_run_sweep_recovers_a_request_whose_first_batch_was_never_created(db):
    blood_request = matching_request(db, current_batch=0, deadline=None)
    make_donor(db)
    assert run_sweep(db, now=NOW).donor_escalations == 1
    db.refresh(blood_request)
    assert blood_request.current_batch == 1
    assert blood_request.donor_deadline == NOW + timedelta(minutes=6)
