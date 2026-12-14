import { describe, expect, test } from "@jest/globals";

import { DRAFT_FIELD_STEP, firstErrorStep, serverFieldErrors, type DraftErrors } from "../setup/payload";
import { nextStep, previousStep, stepNumber, type Step } from "../setup/steps";

describe("step order", () => {
  test.each<[Step, Step | null]>([
    ["about", "location"],
    ["location", "bank"],
    ["bank", "review"],
    ["review", "alerts"],
    ["alerts", null],
  ])("after %s comes %s", (step, expected) => {
    expect(nextStep(step)).toBe(expected);
  });

  test.each<[Step, Step | null]>([
    ["about", null],
    ["location", "about"],
    ["bank", "location"],
    ["review", "bank"],
    ["alerts", null],
  ])("before %s comes %s", (step, expected) => {
    expect(previousStep(step)).toBe(expected);
  });

  test.each<[Step, number | null]>([
    ["about", 1],
    ["location", 2],
    ["bank", 3],
    ["review", 4],
    ["alerts", null],
  ])("%s is step number %s", (step, expected) => {
    expect(stepNumber(step)).toBe(expected);
  });
});

describe("server errors", () => {
  test.each<[string, string]>([
    ["full_name", "fullName"],
    ["gender", "gender"],
    ["blood_type", "bloodType"],
    ["date_of_birth", "birthDate"],
    ["weight_kg", "weight"],
    ["last_donation_date", "lastDonation"],
    ["latitude", "location"],
    ["longitude", "location"],
    ["blood_bank_id", "bank"],
  ])("the server field %s belongs to %s", (field, expected) => {
    expect(Object.keys(serverFieldErrors([{ field, message: "bad" }]))).toEqual([expected]);
  });

  test("only the first message of a field is kept", () => {
    const errors = serverFieldErrors([
      { field: "weight_kg", message: "first" },
      { field: "weight_kg", message: "second" },
    ]);
    expect(errors).toEqual({ weight: "first" });
  });

  test("fields the app does not know are ignored", () => {
    expect(serverFieldErrors([{ field: "something_else", message: "x" }])).toEqual({});
  });

  test("a latitude and a longitude error land on the location once", () => {
    const errors = serverFieldErrors([
      { field: "latitude", message: "lat" },
      { field: "longitude", message: "lon" },
    ]);
    expect(errors).toEqual({ location: "lat" });
  });
});

describe("firstErrorStep", () => {
  test("the earliest step with an error wins", () => {
    const errors: DraftErrors = { bank: "x", weight: "y", location: "z" };
    expect(firstErrorStep(errors)).toBe("about");
  });

  test("no errors gives no step", () => {
    expect(firstErrorStep({})).toBeNull();
  });

  test.each<[keyof typeof DRAFT_FIELD_STEP, Step]>([
    ["fullName", "about"],
    ["location", "location"],
    ["bank", "bank"],
  ])("an error on %s goes back to %s", (field, expected) => {
    expect(firstErrorStep({ [field]: "x" })).toBe(expected);
  });
});
