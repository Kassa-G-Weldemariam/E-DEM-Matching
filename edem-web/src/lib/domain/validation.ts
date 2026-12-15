import type { FieldError } from "../api/problem";
import { BLOOD_TYPES, URGENCIES, type BloodType, type NewRequestBody, type Urgency } from "./types";

export const MAX_UNITS = 20;
export const MAX_NOTES = 1000;

export type NewRequestValues = {
  bloodType: BloodType | null;
  units: string;
  urgency: Urgency | null;
  notes: string;
};
export type NewRequestField = "bloodType" | "units" | "urgency" | "notes";
export type NewRequestErrors = Partial<Record<NewRequestField, string>>;

export function validateNewRequest(
  values: NewRequestValues,
): { ok: true; body: NewRequestBody } | { ok: false; errors: NewRequestErrors } {
  const errors: NewRequestErrors = {};
  if (!values.bloodType || !BLOOD_TYPES.includes(values.bloodType))
    errors.bloodType = "Choose the blood type";
  if (!values.urgency || !URGENCIES.includes(values.urgency)) errors.urgency = "Choose how urgent it is";

  const text = values.units.trim();
  const units = /^\d{1,2}$/.test(text) ? Number(text) : NaN;
  if (!(units >= 1 && units <= MAX_UNITS))
    errors.units = `Enter a whole number of units from 1 to ${MAX_UNITS}`;

  const notes = values.notes.trim();
  if (notes.length > MAX_NOTES) errors.notes = `Notes can be at most ${MAX_NOTES} characters`;

  if (Object.keys(errors).length > 0 || !values.bloodType || !values.urgency) return { ok: false, errors };
  return {
    ok: true,
    body: {
      blood_type: values.bloodType,
      units_needed: units,
      urgency: values.urgency,
      ...(notes ? { notes } : {}),
    },
  };
}

const SERVER_FIELD: Record<string, NewRequestField | undefined> = {
  blood_type: "bloodType",
  units_needed: "units",
  urgency: "urgency",
  notes: "notes",
};

/** The first message the server gave for each field of the form. */
export function serverFieldErrors(details: FieldError[]): NewRequestErrors {
  const errors: NewRequestErrors = {};
  for (const { field, message } of details) {
    const mapped = SERVER_FIELD[field];
    if (mapped && !errors[mapped]) errors[mapped] = message;
  }
  return errors;
}
