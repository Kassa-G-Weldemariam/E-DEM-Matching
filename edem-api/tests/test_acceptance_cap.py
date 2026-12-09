import pytest

from app.services.matching_rules import acceptance_cap


@pytest.mark.parametrize(
    "remaining,multiplier,expected",
    [
        (1, 1.5, 2),
        (2, 1.5, 3),
        (3, 1.5, 5),
        (4, 1.5, 6),
        (5, 1.5, 8),
        (10, 1.1, 11),
        (30, 1.1, 33),
        (3, 1.1, 4),
        (10, 1.0, 10),
        (0, 1.5, 0),
        (20, 2.0, 40),
    ],
)
def test_the_cap_is_the_units_times_the_multiplier_rounded_up(
    remaining, multiplier, expected
):
    assert acceptance_cap(remaining, multiplier) == expected


def test_a_negative_number_of_units_gives_no_slots():
    assert acceptance_cap(-3, 1.5) == 0


def test_a_multiplier_below_one_is_refused():
    with pytest.raises(ValueError, match="below 1"):
        acceptance_cap(2, 0.9)


def test_the_cap_is_never_below_the_units_still_needed():
    for multiplier in (1.0, 1.1, 1.25, 1.5, 2.0):
        for remaining in range(51):
            assert acceptance_cap(remaining, multiplier) >= remaining
