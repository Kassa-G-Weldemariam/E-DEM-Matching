import type { BloodBank, Gender } from "../api/donor";
import type { DateParts } from "../forms/validation";

export const BLOOD_TYPES = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export type BloodType = (typeof BLOOD_TYPES)[number];

/** Everything the donor types or picks while setting up the profile. */
export type SetupDraft = {
  fullName: string;
  gender: Gender | null;
  bloodType: BloodType | null;
  birthDay: string;
  birthMonth: string;
  birthYear: string;
  weight: string;
  lastDay: string;
  lastMonth: string;
  lastYear: string;
  latitude: number | null;
  longitude: number | null;
  bank: BloodBank | null;
};

export const emptyDraft = (): SetupDraft => ({
  fullName: "",
  gender: null,
  bloodType: null,
  birthDay: "",
  birthMonth: "",
  birthYear: "",
  weight: "",
  lastDay: "",
  lastMonth: "",
  lastYear: "",
  latitude: null,
  longitude: null,
  bank: null,
});

export const birthParts = (draft: SetupDraft): DateParts => ({
  day: draft.birthDay,
  month: draft.birthMonth,
  year: draft.birthYear,
});

export const lastParts = (draft: SetupDraft): DateParts => ({
  day: draft.lastDay,
  month: draft.lastMonth,
  year: draft.lastYear,
});
