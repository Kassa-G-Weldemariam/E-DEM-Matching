import { describe, expect, test } from "vitest";

import { serverFieldErrors, validateNewRequest, type NewRequestValues } from "./validation";

const valid: NewRequestValues = { bloodType: "O+", units: "2", urgency: "critical", notes: "" };

describe("validateNewRequest", () => {
  test("valid values become the request body, without empty notes", () => {
    expect(validateNewRequest(valid)).toEqual({
      ok: true,
      body: { blood_type: "O+", units_needed: 2, urgency: "critical" },
    });
  });

  test("notes are trimmed and included", () => {
    const checked = validateNewRequest({ ...valid, notes: "  Ward 3  " });
    expect(checked.ok && checked.body.notes).toBe("Ward 3");
  });

  test("notes of only spaces are left out", () => {
    const checked = validateNewRequest({ ...valid, notes: "   " });
    expect(checked.ok && "notes" in checked.body).toBe(false);
  });

  test.each(["1", "20", " 5 "])("%p units is accepted", (units) => {
    expect(validateNewRequest({ ...valid, units }).ok).toBe(true);
  });

  test.each(["", "0", "21", "1.5", "abc", "-1", "100"])("%p units is refused", (units) => {
    const checked = validateNewRequest({ ...valid, units });
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.errors.units).toContain("1 to 20");
  });

  test("a missing blood type is reported", () => {
    const checked = validateNewRequest({ ...valid, bloodType: null });
    expect(!checked.ok && checked.errors.bloodType).toBeTruthy();
  });

  test("a missing urgency is reported", () => {
    const checked = validateNewRequest({ ...valid, urgency: null });
    expect(!checked.ok && checked.errors.urgency).toBeTruthy();
  });

  test("notes that are too long are refused", () => {
    const checked = validateNewRequest({ ...valid, notes: "x".repeat(1001) });
    expect(!checked.ok && checked.errors.notes).toContain("1000");
  });
});

describe("serverFieldErrors", () => {
  test.each([
    ["blood_type", "bloodType"],
    ["units_needed", "units"],
    ["urgency", "urgency"],
    ["notes", "notes"],
  ])("the server field %s belongs to %s", (field, expected) => {
    expect(Object.keys(serverFieldErrors([{ field, message: "bad" }]))).toEqual([expected]);
  });

  test("the first message of a field is kept", () => {
    expect(
      serverFieldErrors([
        { field: "notes", message: "first" },
        { field: "notes", message: "second" },
      ]),
    ).toEqual({ notes: "first" });
  });

  test("fields the form does not have are ignored", () => {
    expect(serverFieldErrors([{ field: "something_else", message: "x" }])).toEqual({});
  });
});
