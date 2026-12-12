from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import update

from app.core.config import get_settings
from app.models.enums import MatchStatus as M
from app.models.enums import RequestStatus as S
from app.models.enums import UserRole
from app.models.match import Match
from app.services import arrival_window, donor_notifications, escalation, matching
from app.services.arrival_window import (
    find_overdue_acceptances,
    process_arrival_windows,
)
from app.services.sweeper import SweepResult, run_sweep
from tests.factories import (
    auth_headers,
    make_blood_request,
    make_donor,
    make_hospital,
    make_match,
    make_user,
)

NOW = datetime(2026, 11, 20, 10, 0, tzinfo=UTC)
NOT_ACCEPTED = [M.NOTIFIED, M.DECLINED, M.EXPIRED, M.DONATED, M.DEFERRED, M.RELEASED]
CLOSED = [S.FULFILLED, S.CANCELLED, S.UNFULFILLED]


def use_settings(monkeypatch, **changes):
    settings = get_settings().model_copy(
        update={
            "ARRIVAL_WINDOW_MINUTES": 45,
            "MAX_BATCHES": 3,
            "DONORS_PER_BATCH": 15,
            "DONOR_RESPONSE_TIMEOUT_MINUTES": 6,
            "MAX_MATCHING_RADIUS_KM": 25,
            **changes,
        }
    )
    for module in (arrival_window, escalation, matching, donor_notifications):
        monkeypatch.setattr(module, "get_settings", lambda: settings)


@pytest.fixture(autouse=True)
def fixed_settings(monkeypatch):
    use_settings(monkeypatch)


def matching_request(db, *, status=S.MATCHING_DONORS, units_needed=2):
    blood_request = make_blood_request(
        db, hospital=make_hospital(db), status=status, units_needed=units_needed
    )
    blood_request.current_batch = 1
    db.commit()
    return blood_request


def accepted_ago(
    db, blood_request, minutes, status=M.ACCEPTED, *, use_responded_at=True
):
    """A match whose donor answered (or was notified) this many minutes before NOW."""
    match = make_match(
        db, blood_request=blood_request, donor=make_donor(db), status=status
    )
    moment = NOW - timedelta(minutes=minutes)
    if use_responded_at:
        match.responded_at = moment
    else:
        match.notified_at = moment
    db.commit()
    return match


def status_of(db, match):
    db.refresh(match)
    return match.status


def test_an_acceptance_older_than_the_window_becomes_a_no_show(db):
    late = accepted_ago(db, matching_request(db), 46)
    assert process_arrival_windows(db, now=NOW) == 1
    assert status_of(db, late) == M.NO_SHOW


def test_an_acceptance_exactly_at_the_window_becomes_a_no_show(db):
    late = accepted_ago(db, matching_request(db), 45)
    assert process_arrival_windows(db, now=NOW) == 1
    assert status_of(db, late) == M.NO_SHOW


def test_an_acceptance_inside_the_window_is_left_alone(db):
    on_time = accepted_ago(db, matching_request(db), 44)
    assert process_arrival_windows(db, now=NOW) == 0
    assert status_of(db, on_time) == M.ACCEPTED


def test_a_donor_who_arrived_is_never_a_no_show(db):
    arrived = accepted_ago(db, matching_request(db), 300, M.ARRIVED)
    assert process_arrival_windows(db, now=NOW) == 0
    assert status_of(db, arrived) == M.ARRIVED


@pytest.mark.parametrize("match_status", NOT_ACCEPTED)
def test_only_accepted_donors_can_become_no_shows(db, match_status):
    match = accepted_ago(db, matching_request(db), 300, match_status)
    assert process_arrival_windows(db, now=NOW) == 0
    assert status_of(db, match) == match_status


@pytest.mark.parametrize("request_status", CLOSED)
def test_donors_of_a_closed_request_are_left_alone(db, request_status):
    match = accepted_ago(db, matching_request(db, status=request_status), 300)
    assert process_arrival_windows(db, now=NOW) == 0
    assert status_of(db, match) == M.ACCEPTED


def test_the_time_the_donor_was_notified_is_used_when_the_answer_time_is_missing(db):
    late = accepted_ago(db, matching_request(db), 60, use_responded_at=False)
    assert process_arrival_windows(db, now=NOW) == 1
    assert status_of(db, late) == M.NO_SHOW


def test_the_window_comes_from_the_settings(db, monkeypatch):
    use_settings(monkeypatch, ARRIVAL_WINDOW_MINUTES=30)
    late = accepted_ago(db, matching_request(db), 35)
    assert process_arrival_windows(db, now=NOW) == 1
    assert status_of(db, late) == M.NO_SHOW


def test_the_limit_is_respected_and_the_oldest_go_first(db):
    blood_request = matching_request(db)
    matches = [accepted_ago(db, blood_request, minutes) for minutes in (90, 60, 50)]
    assert find_overdue_acceptances(
        db, now=NOW, window=timedelta(minutes=45), limit=2
    ) == [matches[0].id, matches[1].id]
    assert process_arrival_windows(db, now=NOW, limit=2) == 2
    assert [status_of(db, match) for match in matches] == [
        M.NO_SHOW,
        M.NO_SHOW,
        M.ACCEPTED,
    ]
    assert process_arrival_windows(db, now=NOW, limit=2) == 1


def test_running_twice_does_nothing_the_second_time(db):
    accepted_ago(db, matching_request(db), 60)
    assert process_arrival_windows(db, now=NOW) == 1
    assert process_arrival_windows(db, now=NOW) == 0


def test_a_donor_the_hospital_marks_as_arrived_first_is_not_a_no_show(db, monkeypatch):
    late = accepted_ago(db, matching_request(db), 60)
    real = arrival_window._mark_no_show

    def arrived_just_before(session, match_id):
        session.execute(
            update(Match).where(Match.id == match_id).values(status=M.ARRIVED)
        )
        session.commit()
        return real(session, match_id)

    monkeypatch.setattr(arrival_window, "_mark_no_show", arrived_just_before)
    assert process_arrival_windows(db, now=NOW) == 0
    assert status_of(db, late) == M.ARRIVED


def test_one_failing_match_does_not_stop_the_others(db, monkeypatch):
    blood_request = matching_request(db)
    first = accepted_ago(db, blood_request, 90)
    second = accepted_ago(db, blood_request, 80)
    real = arrival_window._mark_no_show

    def fails_for_the_first(session, match_id):
        if match_id == first.id:
            raise RuntimeError("database hiccup")
        return real(session, match_id)

    monkeypatch.setattr(arrival_window, "_mark_no_show", fails_for_the_first)
    assert process_arrival_windows(db, now=NOW) == 1
    assert status_of(db, first) == M.ACCEPTED
    assert status_of(db, second) == M.NO_SHOW


def test_a_no_show_that_uncovers_the_request_asks_the_next_donors_in_the_same_sweep(db):
    blood_request = matching_request(db, units_needed=1)
    accepted_ago(db, blood_request, 60)
    fresh = make_donor(db)
    assert run_sweep(db, now=NOW) == SweepResult(
        response_timeouts=0, no_shows=1, donor_escalations=1
    )
    new = (
        db.query(Match)
        .filter(Match.request_id == blood_request.id, Match.batch_number == 2)
        .one()
    )
    assert new.donor_id == fresh.id


def test_marking_arrival_in_time_stops_the_clock(client, db):
    user = make_user(db, UserRole.HOSPITAL)
    hospital = make_hospital(db, user=user)
    blood_request = make_blood_request(
        db, hospital=hospital, status=S.MATCHING_DONORS, units_needed=2
    )
    match = make_match(
        db, blood_request=blood_request, donor=make_donor(db), status=M.ACCEPTED
    )
    response = client.post(
        f"/v1/hospitals/requests/{blood_request.id}/matches/{match.id}/arrived",
        headers=auth_headers(user),
    )
    assert response.status_code == 200
    assert process_arrival_windows(db, now=datetime.now(UTC) + timedelta(hours=3)) == 0
    assert status_of(db, match) == M.ARRIVED


def test_the_default_time_is_the_current_time(db):
    blood_request = matching_request(db)
    match = make_match(
        db, blood_request=blood_request, donor=make_donor(db), status=M.ACCEPTED
    )
    match.responded_at = datetime.now(UTC) - timedelta(hours=2)
    db.commit()
    assert process_arrival_windows(db) == 1
    assert status_of(db, match) == M.NO_SHOW
