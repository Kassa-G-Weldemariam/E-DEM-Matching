import { describe, expect, test } from "@jest/globals";

import type { BloodBank } from "../api/donor";
import { bankDistanceText, bankSubtitle } from "../bloodbanks/format";

const bank = (distance: number | null): BloodBank => ({
  id: "b1",
  name: "Demo Blood Bank",
  address: "Churchill Avenue",
  city: "Addis Ababa",
  latitude: 9.03,
  longitude: 38.74,
  distance_km: distance,
});

describe("blood bank text", () => {
  test.each<[number | null, string]>([
    [null, ""],
    [4.2, "4.2 km away"],
    [0.04, "under 0.1 km away"],
  ])("a distance of %p is shown as '%s'", (distance, expected) => {
    expect(bankDistanceText(bank(distance))).toBe(expected);
  });

  test("the address line joins the address and the city", () => {
    expect(bankSubtitle(bank(1))).toBe("Churchill Avenue, Addis Ababa");
  });
});
