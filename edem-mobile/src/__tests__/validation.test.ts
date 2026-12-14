import { describe, expect, test } from "@jest/globals";

import {
  ageOn,
  belowDonationWeight,
  normalizeEmail,
  normalizePhone,
  splitIsoDate,
  toIsoDate,
  validateBirthDate,
  validateEmail,
  validateLastDonation,
  validateName,
  validatePassword,
  validatePhone,
  validateRegistration,
  validateWeight,
} from "../forms/validation";

const TODAY = "2026-11-20";
const parts = (day: string, month: string, year: string) => ({ day, month, year });

describe("email", () => {
  test.each(["name@example.com", "  Name@Example.COM ", "a.b+c@sub.example.org", "x@y.et"])(
    "%p is accepted",
    (value) => {
      expect(validateEmail(value)).toBeNull();
    },
  );

  test.each(["", "   ", "no-at.com", "a@b", "a b@c.com", "a@b.c"])("%p is refused", (value) => {
    expect(validateEmail(value)).not.toBeNull();
  });

  test("it is trimmed and lower-cased", () => {
    expect(normalizeEmail("  Name@Example.COM ")).toBe("name@example.com");
  });
});

describe("phone", () => {
  test.each(["+251911234567", "0911234567", "+251 91 123 4567", "(0911) 234-567"])("%p is accepted", (value) => {
    expect(validatePhone(value)).toBeNull();
  });

  test.each(["", "123", "abc", "+25191123456789012345", "+251-91-abc"])("%p is refused", (value) => {
    expect(validatePhone(value)).not.toBeNull();
  });

  test("spaces, dashes and brackets are removed", () => {
    expect(normalizePhone("+251 (91) 123-4567")).toBe("+251911234567");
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

describe("registration", () => {
  const valid = {
    email: "name@example.com",
    phone: "+251911234567",
    password: "long-enough-9",
    confirm: "long-enough-9",
  };

  test("valid values give no errors", () => {
    expect(validateRegistration(valid)).toEqual({});
  });

  test("every wrong field is reported", () => {
    const errors = validateRegistration({ email: "x", phone: "1", password: "a", confirm: "a" });
    expect(Object.keys(errors).sort()).toEqual(["email", "password", "phone"]);
  });

  test("a different confirmation is reported", () => {
    expect(validateRegistration({ ...valid, confirm: "something-else" })).toEqual({
      confirm: "The two passwords do not match",
    });
  });

  test("the confirmation is not checked while the password itself is wrong", () => {
    expect(validateRegistration({ ...valid, password: "short", confirm: "other" }).confirm).toBeUndefined();
  });
});

describe("toIsoDate", () => {
  test.each([
    [parts("12", "4", "1995"), "1995-04-12"],
    [parts("29", "2", "2000"), "2000-02-29"],
    [parts("1", "1", "1900"), "1900-01-01"],
  ])("%p is a real date", (input, expected) => {
    expect(toIsoDate(input)).toBe(expected);
  });

  test.each([
    parts("29", "2", "2001"),
    parts("31", "4", "2020"),
    parts("0", "5", "2020"),
    parts("5", "13", "2020"),
    parts("ab", "1", "2020"),
    parts("5", "5", "95"),
    parts("5", "5", "1899"),
  ])("%p is not a real date", (input) => {
    expect(toIsoDate(input)).toBeNull();
  });
});

describe("splitIsoDate", () => {
  test("a date is split into three boxes without leading zeros", () => {
    expect(splitIsoDate("2026-01-05")).toEqual(parts("5", "1", "2026"));
  });

  test("a full timestamp is accepted", () => {
    expect(splitIsoDate("2026-11-20T10:00:00Z")).toEqual(parts("20", "11", "2026"));
  });

  test.each([null, "garbage"])("%p gives empty boxes", (value) => {
    expect(splitIsoDate(value)).toEqual(parts("", "", ""));
  });
});

describe("ageOn", () => {
  test.each<[string, string, number]>([
    ["1995-04-12", "2026-04-12", 31],
    ["1995-04-12", "2026-04-11", 30],
    ["2000-02-29", "2026-02-28", 25],
    ["2000-02-29", "2026-03-01", 26],
    ["2000-02-29", "2028-02-29", 28],
  ])("born %s, on %s: %p years", (birth, today, expected) => {
    expect(ageOn(birth, today)).toBe(expected);
  });
});

describe("birth date", () => {
  test("empty boxes are refused", () => {
    expect(validateBirthDate(parts("", "", ""), TODAY).error).toContain("Enter your date of birth");
  });

  test("an impossible date is refused", () => {
    expect(validateBirthDate(parts("31", "2", "1990"), TODAY).error).toContain("real date");
  });

  test("a date in the future is refused", () => {
    expect(validateBirthDate(parts("1", "1", "2030"), TODAY).error).toContain("future");
  });

  test("a donor one day short of 18 is refused", () => {
    expect(validateBirthDate(parts("21", "11", "2008"), TODAY).error).toContain("at least 18");
  });

  test("a donor who turns 18 today is accepted", () => {
    expect(validateBirthDate(parts("20", "11", "2008"), TODAY)).toEqual({ iso: "2008-11-20" });
  });

  test("a donor one day short of 65 is accepted", () => {
    expect(validateBirthDate(parts("21", "11", "1961"), TODAY)).toEqual({ iso: "1961-11-21" });
  });

  test("a donor who turns 65 today is refused", () => {
    expect(validateBirthDate(parts("20", "11", "1961"), TODAY).error).toContain("younger than 65");
  });

  test("a normal date is accepted", () => {
    expect(validateBirthDate(parts("12", "4", "1995"), TODAY)).toEqual({ iso: "1995-04-12" });
  });
});

describe("last donation", () => {
  test("empty boxes mean there is nothing to record", () => {
    expect(validateLastDonation(parts("", "", ""), TODAY, "1995-04-12")).toEqual({ iso: null });
  });

  test("a partly filled date is refused", () => {
    expect(validateLastDonation(parts("5", "", "2026"), TODAY, "1995-04-12").error).toContain(
      "leave all three boxes empty",
    );
  });

  test("a date in the future is refused", () => {
    expect(validateLastDonation(parts("1", "1", "2030"), TODAY, "1995-04-12").error).toContain("future");
  });

  test("a date before the birth is refused", () => {
    expect(validateLastDonation(parts("1", "1", "1990"), TODAY, "1995-04-12").error).toContain(
      "before your date of birth",
    );
  });

  test("a normal date is accepted", () => {
    expect(validateLastDonation(parts("15", "1", "2026"), TODAY, "1995-04-12")).toEqual({ iso: "2026-01-15" });
  });
});

describe("weight", () => {
  test.each<[string, number]>([
    ["65", 65],
    ["65.5", 65.5],
    ["65,5", 65.5],
    [" 70 ", 70],
    ["300", 300],
    ["20", 20],
  ])("%p is %p kg", (value, expected) => {
    expect(validateWeight(value)).toEqual({ kg: expected });
  });

  test.each(["", "65kg", "abc", "19.9", "301", "-5", "65.555"])("%p is refused", (value) => {
    expect(validateWeight(value).error).toBeTruthy();
  });

  test.each<[number, boolean]>([
    [49.9, true],
    [50, false],
    [70, false],
  ])("%p kg is below the donation weight: %s", (kg, expected) => {
    expect(belowDonationWeight(kg)).toBe(expected);
  });
});

describe("name", () => {
  test("a normal name is accepted", () => {
    expect(validateName("Abebe Kebede")).toBeNull();
  });

  test("an empty name is refused", () => {
    expect(validateName("   ")).toContain("Enter your full name");
  });

  test("a one-letter name is refused", () => {
    expect(validateName("A")).toContain("at least 2");
  });

  test("a very long name is refused", () => {
    expect(validateName("A".repeat(256))).toContain("at most 255");
  });

  test("spaces around a name do not count", () => {
    expect(validateName("  Al  ")).toBeNull();
  });
});
