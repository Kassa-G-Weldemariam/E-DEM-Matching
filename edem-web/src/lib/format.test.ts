import { describe, expect, test } from "vitest";

import {
  formatAge,
  formatClock,
  formatDateTime,
  formatDistance,
  phoneHref,
  timeLeftText,
  unitsText,
} from "./format";

describe("clock and date", () => {
  test("the clock is shown in the given time zone", () => {
    expect(formatClock("2026-11-20T10:03:00Z", "UTC")).toBe("10:03");
    expect(formatClock("2026-11-20T10:03:00Z", "Africa/Addis_Ababa")).toBe("13:03");
  });

  test("midnight is 00:00 and not 24:00", () => {
    expect(formatClock("2026-11-20T21:00:00Z", "Africa/Addis_Ababa")).toBe("00:00");
  });

  test("something that is not a date is returned as it is", () => {
    expect(formatClock("garbage")).toBe("garbage");
    expect(formatDateTime("garbage")).toBe("garbage");
  });

  test("the date and time are shown together, in the right day", () => {
    expect(formatDateTime("2026-11-20T10:03:00Z", "UTC")).toBe("20 Nov 2026, 10:03");
    expect(formatDateTime("2026-11-20T22:30:00Z", "Africa/Addis_Ababa")).toBe("21 Nov 2026, 01:30");
  });
});

describe("timeLeftText", () => {
  const now = Date.parse("2026-11-20T10:00:00Z");
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();

  test.each<[number, string]>([
    [-5, "any moment now"],
    [0, "any moment now"],
    [30, "in under a minute"],
    [60, "in 1 min"],
    [61, "in 2 min"],
    [360, "in 6 min"],
    [119 * 60, "in 119 min"],
    [7200, "in 2 h"],
  ])("%p seconds left is '%s'", (seconds, expected) => {
    expect(timeLeftText(at(seconds), now)).toBe(expected);
  });
});

describe("formatAge", () => {
  const base = Date.parse("2026-11-20T10:00:00Z");
  test.each<[number, string]>([
    [10, "just now"],
    [60, "1 min ago"],
    [3599, "59 min ago"],
    [3600, "1 h ago"],
    [86400, "1 day ago"],
    [259200, "3 days ago"],
    [-30, "just now"],
  ])("%p seconds ago is '%s'", (seconds, expected) => {
    expect(formatAge("2026-11-20T10:00:00Z", base + seconds * 1000)).toBe(expected);
  });

  test("something that is not a date is 'just now'", () => {
    expect(formatAge("garbage", base)).toBe("just now");
  });
});

describe("small formats", () => {
  test.each<[number, string]>([
    [0.04, "under 0.1 km"],
    [3.46, "3.5 km"],
  ])("a distance of %p is '%s'", (km, expected) => {
    expect(formatDistance(km)).toBe(expected);
  });

  test.each<[number, string]>([
    [1, "1 unit"],
    [2, "2 units"],
  ])("%p units is '%s'", (units, expected) => {
    expect(unitsText(units)).toBe(expected);
  });

  test("a phone number becomes a dialling link", () => {
    expect(phoneHref("+251 91-123 4567")).toBe("tel:+251911234567");
  });
});
