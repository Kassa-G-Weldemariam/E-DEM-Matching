import type { CreateProfileInput, DonorProfile, ProfileInput } from "../api/donor";
import type { FieldError } from "../api/client";
import {
  validateBirthDate,
  validateLastDonation,
  validateName,
  validateWeight,
  type Errors,
} from "../forms/validation";
import { birthParts, lastParts, type SetupDraft } from "./draft";
import { STEP_ORDER, type Step } from "./steps";

export type DraftField =
  "fullName" | "gender" | "bloodType" | "birthDate" | "weight" | "lastDonation" | "location" | "bank";
export type DraftErrors = Errors<DraftField>;

export const DRAFT_FIELD_STEP: Record<DraftField, Step> = {
  fullName: "about",
  gender: "about",
  bloodType: "about",
  birthDate: "about",
  weight: "about",
  lastDonation: "about",
  location: "location",
  bank: "bank",
};

/** The server's field names, as they appear in a 422. */
const SERVER_FIELD: Record<string, DraftField | undefined> = {
  full_name: "fullName",
  gender: "gender",
  blood_type: "bloodType",
  date_of_birth: "birthDate",
  weight_kg: "weight",
  last_donation_date: "lastDonation",
  latitude: "location",
  longitude: "location",
  blood_bank_id: "bank",
};

/** The first message the server gave for each field the app knows about. */
export function serverFieldErrors(details: FieldError[]): DraftErrors {
  const errors: DraftErrors = {};
  for (const { field, message } of details) {
    const mapped = SERVER_FIELD[field];
    if (mapped && !errors[mapped]) errors[mapped] = message;
  }
  return errors;
}

/** The earliest step that has an error, so the donor is sent back to the right place. */
export function firstErrorStep(errors: DraftErrors): Step | null {
  const steps = new Set((Object.keys(errors) as DraftField[]).map((field) => DRAFT_FIELD_STEP[field]));
  return STEP_ORDER.find((step) => steps.has(step)) ?? null;
}

export type ProfileBuild = { ok: true; input: CreateProfileInput } | { ok: false; errors: DraftErrors };

export function buildProfileInput(draft: SetupDraft, today: string): ProfileBuild {
  const errors: DraftErrors = {};

  const nameError = validateName(draft.fullName);
  if (nameError) errors.fullName = nameError;
  if (!draft.gender) errors.gender = "Choose your gender";
  if (!draft.bloodType) errors.bloodType = "Choose your blood type";

  const birth = validateBirthDate(birthParts(draft), today);
  if (birth.error) errors.birthDate = birth.error;
  const weight = validateWeight(draft.weight);
  if (weight.error) errors.weight = weight.error;
  const last = validateLastDonation(lastParts(draft), today, birth.iso ?? null);
  if (last.error) errors.lastDonation = last.error;

  if (draft.latitude === null || draft.longitude === null) errors.location = "Save your location first";
  if (!draft.bank) errors.bank = "Choose a blood bank";

  if (
    Object.keys(errors).length > 0 ||
    !draft.gender ||
    !draft.bloodType ||
    birth.iso === undefined ||
    weight.kg === undefined ||
    last.iso === undefined ||
    draft.latitude === null ||
    draft.longitude === null ||
    !draft.bank
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    input: {
      full_name: draft.fullName.trim(),
      blood_type: draft.bloodType,
      gender: draft.gender,
      date_of_birth: birth.iso,
      weight_kg: weight.kg,
      latitude: draft.latitude,
      longitude: draft.longitude,
      last_donation_date: last.iso,
      blood_bank_id: draft.bank.id,
    },
  };
}

/** The errors that belong to one step of the setup. */
export function validateStep(step: Step, draft: SetupDraft, today: string): DraftErrors {
  const built = buildProfileInput(draft, today);
  if (built.ok) return {};
  const errors: DraftErrors = {};
  for (const field of Object.keys(built.errors) as DraftField[]) {
    if (DRAFT_FIELD_STEP[field] === step) errors[field] = built.errors[field];
  }
  return errors;
}

// ------------------------------------------------------------- editing

export type EditDraft = {
  fullName: string;
  weight: string;
  lastDay: string;
  lastMonth: string;
  lastYear: string;
  latitude: number;
  longitude: number;
};

export type UpdateBuild = { ok: true; input: ProfileInput } | { ok: false; errors: DraftErrors };

/** Blood type, gender and date of birth are sent back as they are: they cannot be changed in the app. */
export function buildUpdateInput(existing: DonorProfile, edits: EditDraft, today: string): UpdateBuild {
  const errors: DraftErrors = {};

  const nameError = validateName(edits.fullName);
  if (nameError) errors.fullName = nameError;
  const weight = validateWeight(edits.weight);
  if (weight.error) errors.weight = weight.error;
  const last = validateLastDonation(
    { day: edits.lastDay, month: edits.lastMonth, year: edits.lastYear },
    today,
    existing.date_of_birth,
  );
  if (last.error) errors.lastDonation = last.error;
  else if (last.iso && existing.last_donation_date && last.iso < existing.last_donation_date) {
    errors.lastDonation = "The last donation cannot be earlier than the date already recorded";
  }

  if (Object.keys(errors).length > 0 || weight.kg === undefined || last.iso === undefined) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    input: {
      full_name: edits.fullName.trim(),
      blood_type: existing.blood_type,
      gender: existing.gender,
      date_of_birth: existing.date_of_birth,
      weight_kg: weight.kg,
      latitude: edits.latitude,
      longitude: edits.longitude,
      last_donation_date: last.iso,
    },
  };
}
