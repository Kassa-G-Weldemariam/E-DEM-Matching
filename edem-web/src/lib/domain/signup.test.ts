import { describe, expect, test } from "vitest";

import { normalizeEmail, validateEmail, validatePassword, validateSignup } from "./signup";

describe("email", () => {
  test.each(["name@hospital.org", "  Name@Hospital.ORG ", "a.b+c@sub.example.org", "x@y.et"])(
    "%p is accepted",
    (value) => {
      expect(validateEmail(value)).toBeNull();
    },
  );

  test.each(["", "   ", "no-at.com", "a@b", "a b@c.com", "a@b.c"])("%p is refused", (value) => {
    expect(validateEmail(value)).not.toBeNull();
  });

  test("it is trimmed and lower-cased", () => {
    expect(normalizeEmail("  Name@Hospital.ORG ")).toBe("name@hospital.org");
  });
});

describe("password", () => {
  test("a long enough password is accepted", () => {
    expect(validatePassword("long-enough-9")).toBeNull();
  });

  test("a short password is refused", () => {
    expect(validatePassword("short1")).toContain("at least 8");
  });

  test("a very long password is refused", () => {
    expect(validatePassword("x".repeat(129))).toContain("at most 128");
  });

  test("a password of only spaces is refused", () => {
    expect(validatePassword("        ")).toContain("blank");
  });
});

describe("validateSignup", () => {
  const valid = { email: "name@hospital.org", password: "long-enough-9", confirm: "long-enough-9" };

  test("valid values give no errors", () => {
    expect(validateSignup(valid)).toEqual({});
  });

  test("every wrong field is reported", () => {
    expect(Object.keys(validateSignup({ email: "x", password: "a", confirm: "a" })).sort()).toEqual([
      "email",
      "password",
    ]);
  });

  test("a different confirmation is reported", () => {
    expect(validateSignup({ ...valid, confirm: "something-else" })).toEqual({
      confirm: "The two passwords do not match",
    });
  });

  test("the confirmation is not checked while the password itself is wrong", () => {
    expect(validateSignup({ ...valid, password: "short", confirm: "other" }).confirm).toBeUndefined();
  });
});
