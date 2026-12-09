"""Real parallel accepts. Switched off by default; run it deliberately:

    RUN_CONCURRENCY_TESTS=1 uv run pytest tests/test_donor_responses_concurrency.py -v

It uses committed data and cleans up by deleting every row of the TEST database.
"""

import os
import threading

import pytest
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.exceptions import AcceptanceLimitReachedException
from app.db.base import Base
from app.models.donor import Donor
from app.models.enums import MatchStatus as M
from app.models.enums import RequestStatus as R
from app.models.match import Match
from app.services import donor_responses
from app.services.donor_responses import accept_match
from tests.conftest import TestingSessionLocal, engine
from tests.factories import make_blood_request, make_donor, make_hospital, make_match

pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_CONCURRENCY_TESTS") != "1",
    reason="set RUN_CONCURRENCY_TESTS=1 to run the parallel tests",
)

DONORS = 6


@pytest.fixture(autouse=True)
def fixed_settings(monkeypatch):
    settings = get_settings().model_copy(update={"ACCEPTANCE_CAP_MULTIPLIER": 1.5})
    monkeypatch.setattr(donor_responses, "get_settings", lambda: settings)


def wipe_the_test_database() -> None:
    assert str(engine.url.database).endswith("_test"), (
        "refusing to wipe a database that is not a test database"
    )
    with engine.begin() as connection:
        for table in reversed(Base.metadata.sorted_tables):
            connection.execute(table.delete())


@pytest.fixture()
def committed_request(request):
    """A request needing `units_needed` units, with six notified donors. All of it committed."""
    wipe_the_test_database()
    session = TestingSessionLocal()
    try:
        blood_request = make_blood_request(
            session,
            hospital=make_hospital(session),
            status=R.MATCHING_DONORS,
            units_needed=request.param,
        )
        pairs = []
        for _ in range(DONORS):
            donor = make_donor(session)
            match = make_match(session, blood_request=blood_request, donor=donor)
            pairs.append((donor.id, match.id))
        yield blood_request.id, pairs
    finally:
        session.close()
        wipe_the_test_database()


def try_to_accept(donor_id, match_id, barrier, results):
    session = TestingSessionLocal()
    try:
        donor = session.get(Donor, donor_id)
        match = session.get(Match, match_id)
        barrier.wait(timeout=15)  # everyone starts at the same moment
        accept_match(session, donor, match)
        results.append("accepted")
    except AcceptanceLimitReachedException:
        results.append("limit")
    except Exception as error:  # noqa: BLE001
        results.append(f"unexpected: {error!r}")
    finally:
        session.close()


# units needed -> slots: 1 -> 2, 2 -> 3, 4 -> 6
@pytest.mark.parametrize(
    "committed_request,slots", [(1, 2), (2, 3), (4, 6)], indirect=["committed_request"]
)
def test_parallel_accepts_never_exceed_the_cap(committed_request, slots):
    request_id, pairs = committed_request
    barrier = threading.Barrier(len(pairs))
    results: list[str] = []
    threads = [
        threading.Thread(
            target=try_to_accept, args=(donor_id, match_id, barrier, results)
        )
        for donor_id, match_id in pairs
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)

    assert not [result for result in results if result.startswith("unexpected")], (
        results
    )
    assert results.count("accepted") == slots
    assert results.count("limit") == len(pairs) - slots

    with TestingSessionLocal() as session:
        accepted = session.scalar(
            select(func.count())
            .select_from(Match)
            .where(Match.request_id == request_id, Match.status == M.ACCEPTED)
        )
    assert accepted == slots
