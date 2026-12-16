import { describe, expect, test } from "vitest";

import {
  formatCoordinates,
  isUnchanged,
  normalizePhone,
  parseCoordinates,
  profileToValues,
  serverFieldErrors,
  validateHospitalForm,
  validatePhone,
  type HospitalFormValues,
} from "./hospitalForm";
import type { HospitalProfile } from "./types";

describe("parseCoordinates", () => {
  test.each<[string, { latitude: number; longitude: number }]>([
    ["9.03, 38.74", { latitude: 9.03, longitude: 38.74 }],
    ["9.03,38.74", { latitude: 9.03, longitude: 38.74 }],
    ["9.03 38.74", { latitude: 9.03, longitude: 38.74 }],
    ["  -1.5 ,  -179.9 ", { latitude: -1.5, longitude: -179.9 }],
    ["9.0300, 38.7400", { latitude: 9.03, longitude: 38.74 }],
  ])("%p is understood", (text, expected) => {
    expect(parseCoordinates(text)).toEqual(expected);
  });

  test.each(["", "abc", "9.03", "9.03, 38.74, 100", "91, 38", "9, 181", "9.03; 38.74", "9,03, 38,74"])(
    "%p is refused",
    (text) => {
      expect(parseCoordinates(text)).toBeNull();
    },
  );

  test("coordinates are written with five decimals", () => {
    expect(formatCoordinates(9.03, 38.74)).toBe("9.03000, 38.74000");
  });

  test("negative coordinates are written too", () => {
    expect(formatCoordinates(-1.5, -179.9)).toBe("-1.50000, -179.90000");
  });
});

describe("phone", () => {
  test.each(["+251111234567", "0111234567", "+251 11 123 4567", "(011) 123-4567"])(
    "%p is accepted",
    (value) => {
      expect(validatePhone(value)).toBeNull();
    },
  );

  test.each(["", "123", "abc", "+2511112345678901234"])("%p is refused", (value) => {
    expect(validatePhone(value)).not.toBeNull();
  });

  test("spaces, dashes and brackets are removed", () => {
    expect(normalizePhone("+251 (11) 123-4567")).toBe("+251111234567");
  });
});

const valid: HospitalFormValues = {
  name: "Black Lion Hospital",
  address: "Churchill Road",
  city: "Addis Ababa",
  coordinates: "9.03, 38.74",
  phone: "+251 11 123 4567",
  bankId: "bank-1",
};

describe("validateHospitalForm", () => {
  test("valid values become the request body", () => {
    expect(validateHospitalForm(valid)).toEqual({
      ok: true,
      body: {
        blood_bank_id: "bank-1",
        name: "Black Lion Hospital",
        address: "Churchill Road",
        city: "Addis Ababa",
        latitude: 9.03,
        longitude: 38.74,
        contact_phone: "+251111234567",
      },
    });
  });

  test("text is trimmed and the phone is cleaned", () => {
    const checked = validateHospitalForm({
      ...valid,
      name: "  Black Lion Hospital ",
      city: " Addis Ababa ",
      phone: "(011) 123-4567",
    });
    expect(checked.ok && checked.body.name).toBe("Black Lion Hospital");
    expect(checked.ok && checked.body.city).toBe("Addis Ababa");
    expect(checked.ok && checked.body.contact_phone).toBe("0111234567");
  });

  const problems: [string, Partial<HospitalFormValues>, string][] = [
    ["an empty name", { name: "" }, "name"],
    ["an empty address", { address: "  " }, "address"],
    ["an empty city", { city: "" }, "city"],
    ["a location that is not coordinates", { coordinates: "nowhere" }, "coordinates"],
    ["a phone number that is too short", { phone: "12" }, "phone"],
    ["no blood bank chosen", { bankId: null }, "bank"],
  ];
  test.each(problems)("%s is reported on %s", (_name, changes, field) => {
    const checked = validateHospitalForm({ ...valid, ...changes });
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(Object.keys(checked.errors)).toEqual([field]);
  });

  test("every problem is reported together", () => {
    const checked = validateHospitalForm({ ...valid, name: "", phone: "x", bankId: null });
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(Object.keys(checked.errors).sort()).toEqual(["bank", "name", "phone"]);
  });

  const limits: [string, Partial<HospitalFormValues>, string][] = [
    ["a one-letter name", { name: "A" }, "name"],
    ["a name of 256 letters", { name: "A".repeat(256) }, "name"],
    ["an address of 256 letters", { address: "A".repeat(256) }, "address"],
    ["a city of 101 letters", { city: "A".repeat(101) }, "city"],
  ];
  test.each(limits)("%s is refused", (_name, changes, field) => {
    const checked = validateHospitalForm({ ...valid, ...changes });
    expect(!checked.ok && Object.keys(checked.errors)).toEqual([field]);
  });
});

describe("serverFieldErrors", () => {
  test.each<[string, string]>([
    ["name", "name"],
    ["address", "address"],
    ["city", "city"],
    ["latitude", "coordinates"],
    ["longitude", "coordinates"],
    ["contact_phone", "phone"],
    ["blood_bank_id", "bank"],
  ])("the server field %s belongs to %s", (field, expected) => {
    expect(Object.keys(serverFieldErrors([{ field, message: "bad" }]))).toEqual([expected]);
  });

  test("the first message of a field is kept", () => {
    expect(
      serverFieldErrors([
        { field: "name", message: "first" },
        { field: "name", message: "second" },
      ]),
    ).toEqual({ name: "first" });
  });

  test("fields the form does not have are ignored", () => {
    expect(serverFieldErrors([{ field: "something_else", message: "x" }])).toEqual({});
  });

  test("a latitude and a longitude error land on the location once", () => {
    expect(
      serverFieldErrors([
        { field: "latitude", message: "lat" },
        { field: "longitude", message: "lon" },
      ]),
    ).toEqual({
      coordinates: "lat",
    });
  });
});

const PROFILE: HospitalProfile = {
  id: "h1",
  blood_bank_id: "bank-1",
  blood_bank_name: "Demo Blood Bank",
  name: "Black Lion Hospital",
  address: "Churchill Road",
  city: "Addis Ababa",
  latitude: 9.03,
  longitude: 38.74,
  contact_phone: "+251111234567",
  approval_status: "approved",
  created_at: "2026-11-20T10:00:00Z",
  updated_at: "2026-11-20T10:00:00Z",
};

function bodyOf(values: HospitalFormValues) {
  const checked = validateHospitalForm(values);
  if (!checked.ok) throw new Error("the values should be valid");
  return checked.body;
}

describe("editing", () => {
  test("a profile becomes form values", () => {
    expect(profileToValues(PROFILE)).toEqual({
      name: "Black Lion Hospital",
      address: "Churchill Road",
      city: "Addis Ababa",
      coordinates: "9.03000, 38.74000",
      phone: "+251111234567",
      bankId: "bank-1",
    });
  });

  test("saving without touching anything changes nothing", () => {
    expect(isUnchanged(PROFILE, bodyOf(profileToValues(PROFILE)))).toBe(true);
  });

  test("a different name is a change", () => {
    expect(isUnchanged(PROFILE, bodyOf({ ...profileToValues(PROFILE), name: "Another Hospital" }))).toBe(
      false,
    );
  });

  test("a different blood bank is a change", () => {
    expect(isUnchanged(PROFILE, bodyOf({ ...profileToValues(PROFILE), bankId: "bank-2" }))).toBe(false);
  });

  test("a difference of about a metre in the location is not a change", () => {
    const profile = { ...PROFILE, latitude: 9.030004 };
    expect(isUnchanged(profile, bodyOf(profileToValues(PROFILE)))).toBe(true);
  });

  test("a difference of about ten metres in the location is a change", () => {
    const profile = { ...PROFILE, latitude: 9.0301 };
    expect(isUnchanged(profile, bodyOf(profileToValues(PROFILE)))).toBe(false);
  });
});
