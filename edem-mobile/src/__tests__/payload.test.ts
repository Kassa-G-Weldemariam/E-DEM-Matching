import { describe, expect, test } from "@jest/globals";

import type { BloodBank, DonorProfile } from "../api/donor";
import { emptyDraft, type SetupDraft } from "../setup/draft";
import { buildProfileInput, buildUpdateInput, validateStep } from "../setup/payload";

const TODAY = "2026-11-20";
const BANK: BloodBank = {
  id: "bank-1",
  name: "Demo Blood Bank",
  address: "Churchill Avenue",
  city: "Addis Ababa",
  latitude: 9.03,
  longitude: 38.74,
  distance_km: 2.1,
};

function draft(changes: Partial<SetupDraft> = {}): SetupDraft {
  return {
    ...emptyDraft(),
    fullName: "Abebe Kebede",
    gender: "male",
    bloodType: "O+",
    birthDay: "12",
    birthMonth: "4",
    birthYear: "1995",
    weight: "68.5",
    latitude: 9.03,
    longitude: 38.74,
    bank: BANK,
    ...changes,
  };
}

describe("buildProfileInput", () => {
  test("a complete draft becomes the request body", () => {
    expect(buildProfileInput(draft(), TODAY)).toEqual({
      ok: true,
      input: {
        full_name: "Abebe Kebede",
        blood_type: "O+",
        gender: "male",
        date_of_birth: "1995-04-12",
        weight_kg: 68.5,
        latitude: 9.03,
        longitude: 38.74,
        last_donation_date: null,
        blood_bank_id: "bank-1",
      },
    });
  });

  test("the name is trimmed, a comma weight is understood and a last donation is included", () => {
    const built = buildProfileInput(
      draft({ fullName: "  Abebe Kebede ", weight: "70,5", lastDay: "15", lastMonth: "1", lastYear: "2026" }),
      TODAY,
    );
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.input.full_name).toBe("Abebe Kebede");
      expect(built.input.weight_kg).toBe(70.5);
      expect(built.input.last_donation_date).toBe("2026-01-15");
    }
  });

  const problems: [string, Partial<SetupDraft>, string][] = [
    ["an empty name", { fullName: "" }, "fullName"],
    ["no gender", { gender: null }, "gender"],
    ["no blood type", { bloodType: null }, "bloodType"],
    ["a donor who is too young", { birthYear: "2015" }, "birthDate"],
    ["a weight that is not a number", { weight: "abc" }, "weight"],
    ["a last donation in the future", { lastDay: "1", lastMonth: "1", lastYear: "2099" }, "lastDonation"],
    ["no location", { latitude: null }, "location"],
    ["no blood bank", { bank: null }, "bank"],
  ];
  test.each(problems)("%s is reported on %s", (_name, changes, field) => {
    const built = buildProfileInput(draft(changes), TODAY);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(Object.keys(built.errors)).toEqual([field]);
  });

  test("every problem is reported together", () => {
    const built = buildProfileInput(draft({ fullName: "", weight: "", bank: null }), TODAY);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(Object.keys(built.errors).sort()).toEqual(["bank", "fullName", "weight"]);
  });
});

describe("validateStep", () => {
  test("the about step reports its own problems", () => {
    expect(Object.keys(validateStep("about", emptyDraft(), TODAY)).sort()).toEqual([
      "birthDate",
      "bloodType",
      "fullName",
      "gender",
      "weight",
    ]);
  });

  test("the location step only reports the location", () => {
    expect(Object.keys(validateStep("location", emptyDraft(), TODAY))).toEqual(["location"]);
  });

  test("the bank step only reports the bank", () => {
    expect(Object.keys(validateStep("bank", emptyDraft(), TODAY))).toEqual(["bank"]);
  });

  test("a complete draft has no problem in any step", () => {
    for (const step of ["about", "location", "bank", "review", "alerts"] as const) {
      expect(validateStep(step, draft(), TODAY)).toEqual({});
    }
  });
});

describe("buildUpdateInput", () => {
  const PROFILE = {
    id: "d1",
    blood_bank_id: "bank-1",
    blood_bank_name: "Demo Blood Bank",
    full_name: "Abebe Kebede",
    blood_type: "O+",
    gender: "male",
    date_of_birth: "1995-04-12",
    weight_kg: 68.5,
    latitude: 9.03,
    longitude: 38.74,
    last_donation_date: "2026-01-15",
    is_available: true,
    verification_status: "unverified",
  } as DonorProfile;

  const edits = (changes: Record<string, string | number> = {}) => ({
    fullName: "Abebe Kebede",
    weight: "70",
    lastDay: "",
    lastMonth: "",
    lastYear: "",
    latitude: 9.05,
    longitude: 38.76,
    ...changes,
  });

  test("the fixed details are sent back unchanged and the new ones are sent", () => {
    expect(buildUpdateInput(PROFILE, edits(), TODAY)).toEqual({
      ok: true,
      input: {
        full_name: "Abebe Kebede",
        blood_type: "O+",
        gender: "male",
        date_of_birth: "1995-04-12",
        weight_kg: 70,
        latitude: 9.05,
        longitude: 38.76,
        last_donation_date: null,
      },
    });
  });

  test("a later last donation is accepted", () => {
    const built = buildUpdateInput(PROFILE, edits({ lastDay: "1", lastMonth: "3", lastYear: "2026" }), TODAY);
    expect(built.ok && built.input.last_donation_date).toBe("2026-03-01");
  });

  test("the same last donation date is accepted", () => {
    const built = buildUpdateInput(PROFILE, edits({ lastDay: "15", lastMonth: "1", lastYear: "2026" }), TODAY);
    expect(built.ok && built.input.last_donation_date).toBe("2026-01-15");
  });

  test("an earlier last donation than the one recorded is refused", () => {
    const built = buildUpdateInput(PROFILE, edits({ lastDay: "14", lastMonth: "1", lastYear: "2026" }), TODAY);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.errors.lastDonation).toContain("earlier than the date already recorded");
  });

  test("any valid date is accepted when nothing is recorded yet", () => {
    const profile = { ...PROFILE, last_donation_date: null };
    const built = buildUpdateInput(profile, edits({ lastDay: "2", lastMonth: "2", lastYear: "2020" }), TODAY);
    expect(built.ok && built.input.last_donation_date).toBe("2020-02-02");
  });

  test("a bad name and a bad weight are both reported", () => {
    const built = buildUpdateInput(PROFILE, edits({ fullName: "", weight: "abc" }), TODAY);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(Object.keys(built.errors).sort()).toEqual(["fullName", "weight"]);
  });

  test("a last donation before the date of birth is refused", () => {
    const profile = { ...PROFILE, last_donation_date: null };
    const built = buildUpdateInput(profile, edits({ lastDay: "1", lastMonth: "1", lastYear: "1990" }), TODAY);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.errors.lastDonation).toContain("before your date of birth");
  });

  test("a partly filled last donation is refused", () => {
    const built = buildUpdateInput(PROFILE, edits({ lastDay: "5" }), TODAY);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(Object.keys(built.errors)).toEqual(["lastDonation"]);
  });
});
