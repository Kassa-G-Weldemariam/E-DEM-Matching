import type { FieldError } from "../api/problem";
import type { HospitalProfile, HospitalProfileBody } from "./types";

export const NAME_MIN = 2;
export const NAME_MAX = 255;
export const ADDRESS_MAX = 255;
export const CITY_MAX = 100;

export type HospitalFormValues = {
  name: string;
  address: string;
  city: string;
  coordinates: string; // "9.03, 38.74", as copied from a map
  phone: string;
  bankId: string | null;
};
export type HospitalFormField = "name" | "address" | "city" | "coordinates" | "phone" | "bank";
export type HospitalFormErrors = Partial<Record<HospitalFormField, string>>;

const COORDINATES = /^\s*([+-]?\d{1,3}(?:\.\d+)?)\s*(?:,\s*|\s+)([+-]?\d{1,3}(?:\.\d+)?)\s*$/;
const PHONE = /^\+?[0-9]{9,15}$/;

/** "9.03, 38.74" (also with a space or no space) becomes numbers. Anything else, or out of range, is null. */
export function parseCoordinates(text: string): { latitude: number; longitude: number } | null {
  const match = COORDINATES.exec(text);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!(latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180)) return null;
  return { latitude, longitude };
}

export const formatCoordinates = (latitude: number, longitude: number): string =>
  `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;

export const normalizePhone = (value: string): string => value.replace(/[\s\-()]/g, "");

export function validatePhone(value: string): string | null {
  const phone = normalizePhone(value);
  if (!phone) return "Enter a phone number. Donors who agree to come will see it";
  return PHONE.test(phone) ? null : "Enter a valid phone number, for example +251111234567";
}

export function validateHospitalForm(
  values: HospitalFormValues,
): { ok: true; body: HospitalProfileBody } | { ok: false; errors: HospitalFormErrors } {
  const errors: HospitalFormErrors = {};

  const name = values.name.trim();
  if (!name) errors.name = "Enter the hospital's name";
  else if (name.length < NAME_MIN) errors.name = `Use at least ${NAME_MIN} characters`;
  else if (name.length > NAME_MAX) errors.name = `Use at most ${NAME_MAX} characters`;

  const address = values.address.trim();
  if (!address) errors.address = "Enter the street address";
  else if (address.length > ADDRESS_MAX) errors.address = `Use at most ${ADDRESS_MAX} characters`;

  const city = values.city.trim();
  if (!city) errors.city = "Enter the city";
  else if (city.length > CITY_MAX) errors.city = `Use at most ${CITY_MAX} characters`;

  const coordinates = parseCoordinates(values.coordinates);
  if (!coordinates) {
    errors.coordinates = values.coordinates.trim()
      ? "Enter the location as latitude and longitude, for example 9.03, 38.74"
      : "Enter the hospital's location";
  }

  const phoneError = validatePhone(values.phone);
  if (phoneError) errors.phone = phoneError;
  if (!values.bankId) errors.bank = "Choose your primary blood bank";

  if (Object.keys(errors).length > 0 || !coordinates || !values.bankId) return { ok: false, errors };
  return {
    ok: true,
    body: {
      blood_bank_id: values.bankId,
      name,
      address,
      city,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      contact_phone: normalizePhone(values.phone),
    },
  };
}

const SERVER_FIELD: Record<string, HospitalFormField | undefined> = {
  name: "name",
  address: "address",
  city: "city",
  latitude: "coordinates",
  longitude: "coordinates",
  contact_phone: "phone",
  blood_bank_id: "bank",
};

/** The first message the server gave for each field of the form. */
export function serverFieldErrors(details: FieldError[]): HospitalFormErrors {
  const errors: HospitalFormErrors = {};
  for (const { field, message } of details) {
    const mapped = SERVER_FIELD[field];
    if (mapped && !errors[mapped]) errors[mapped] = message;
  }
  return errors;
}

export function profileToValues(profile: HospitalProfile): HospitalFormValues {
  return {
    name: profile.name,
    address: profile.address,
    city: profile.city,
    coordinates: formatCoordinates(profile.latitude, profile.longitude),
    phone: profile.contact_phone,
    bankId: profile.blood_bank_id,
  };
}

const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-5; // about a metre

/** Whether saving would change nothing, so the button can say so. */
export function isUnchanged(profile: HospitalProfile, body: HospitalProfileBody): boolean {
  return (
    body.blood_bank_id === profile.blood_bank_id &&
    body.name === profile.name &&
    body.address === profile.address &&
    body.city === profile.city &&
    close(body.latitude, profile.latitude) &&
    close(body.longitude, profile.longitude) &&
    body.contact_phone === normalizePhone(profile.contact_phone)
  );
}
