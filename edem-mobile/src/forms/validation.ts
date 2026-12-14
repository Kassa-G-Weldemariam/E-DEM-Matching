import {
  MAX_PLAUSIBLE_WEIGHT_KG,
  MIN_AGE_YEARS,
  MIN_DONATION_WEIGHT_KG,
  MIN_PLAUSIBLE_WEIGHT_KG,
  NAME_MAX,
  NAME_MIN,
  PASSWORD_MAX,
  PASSWORD_MIN,
  UPPER_AGE_LIMIT_YEARS,
} from "./rules";

export type Errors<K extends string> = Partial<Record<K, string>>;
export type DateParts = { day: string; month: string; year: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+?[0-9]{9,15}$/;

export const normalizeEmail = (value: string): string => value.trim().toLowerCase();
export const normalizePhone = (value: string): string => value.replace(/[\s\-()]/g, "");

export function validateEmail(value: string): string | null {
  const email = normalizeEmail(value);
  if (!email) return "Enter your email address";
  return EMAIL.test(email) && email.length <= 254 ? null : "Enter a valid email address, for example name@example.com";
}

export function validatePhone(value: string): string | null {
  const phone = normalizePhone(value);
  if (!phone) return "Enter your phone number. Hospitals use it to reach you";
  return PHONE.test(phone) ? null : "Enter a valid phone number, for example +251911234567";
}

export function validatePassword(value: string): string | null {
  if (value.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters`;
  if (value.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters`;
  if (!value.trim()) return "The password cannot be blank";
  return null;
}

export type RegistrationValues = { email: string; phone: string; password: string; confirm: string };

export function validateRegistration(values: RegistrationValues): Errors<keyof RegistrationValues> {
  const errors: Errors<keyof RegistrationValues> = {};
  const email = validateEmail(values.email);
  if (email) errors.email = email;
  const phone = validatePhone(values.phone);
  if (phone) errors.phone = phone;
  const password = validatePassword(values.password);
  if (password) errors.password = password;
  else if (values.confirm !== values.password) errors.confirm = "The two passwords do not match";
  return errors;
}

// ------------------------------------------------------------------ dates

export const isDateEmpty = (parts: DateParts): boolean =>
  !parts.day.trim() && !parts.month.trim() && !parts.year.trim();

/** "2026-11-20" for a real calendar date, otherwise null. */
export function toIsoDate(parts: DateParts): string | null {
  const day = parts.day.trim();
  const month = parts.month.trim();
  const year = parts.year.trim();
  if (!/^\d{1,2}$/.test(day) || !/^\d{1,2}$/.test(month) || !/^\d{4}$/.test(year)) return null;
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (y < 1900) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** The three boxes for an ISO date. Anything else gives empty boxes. */
export function splitIsoDate(iso: string | null): DateParts {
  const match = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return match
    ? { day: String(Number(match[3])), month: String(Number(match[2])), year: match[1] }
    : { day: "", month: "", year: "" };
}

/** Whole years on a day. A 29 February birthday counts from 1 March, like the server. */
export function ageOn(birth: string, today: string): number {
  const [birthYear, birthMonth, birthDay] = birth.split("-").map(Number);
  const [year, month, day] = today.split("-").map(Number);
  let age = year - birthYear;
  if (month < birthMonth || (month === birthMonth && day < birthDay)) age -= 1;
  return age;
}

type Parsed = { iso: string; error?: undefined } | { iso?: undefined; error: string };
type ParsedOptional = { iso: string | null; error?: undefined } | { iso?: undefined; error: string };

export function validateBirthDate(parts: DateParts, today: string): Parsed {
  if (isDateEmpty(parts)) return { error: "Enter your date of birth" };
  const iso = toIsoDate(parts);
  if (!iso) return { error: "Enter a real date: day, month and a four-digit year" };
  if (iso > today) return { error: "The date of birth cannot be in the future" };
  const age = ageOn(iso, today);
  if (age < MIN_AGE_YEARS) return { error: `You must be at least ${MIN_AGE_YEARS} years old to donate` };
  if (age >= UPPER_AGE_LIMIT_YEARS) return { error: `Donors must be younger than ${UPPER_AGE_LIMIT_YEARS} years old` };
  return { iso };
}

/** The last donation is optional: empty boxes mean "none to record". */
export function validateLastDonation(parts: DateParts, today: string, birth: string | null): ParsedOptional {
  if (isDateEmpty(parts)) return { iso: null };
  const iso = toIsoDate(parts);
  if (!iso) return { error: "Enter a real date, or leave all three boxes empty" };
  if (iso > today) return { error: "The last donation cannot be in the future" };
  if (birth && iso < birth) return { error: "The last donation cannot be before your date of birth" };
  return { iso };
}

// ---------------------------------------------------------- weight and name

export function parseWeight(value: string): number | null {
  const text = value.trim().replace(",", ".");
  return /^\d{1,3}(\.\d{1,2})?$/.test(text) ? Number(text) : null;
}

export function validateWeight(value: string): { kg: number; error?: undefined } | { kg?: undefined; error: string } {
  if (!value.trim()) return { error: "Enter your weight in kilograms" };
  const kg = parseWeight(value);
  if (kg === null) return { error: "Enter your weight as a number, for example 65 or 65.5" };
  if (kg < MIN_PLAUSIBLE_WEIGHT_KG || kg > MAX_PLAUSIBLE_WEIGHT_KG) {
    return { error: `Enter a weight between ${MIN_PLAUSIBLE_WEIGHT_KG} and ${MAX_PLAUSIBLE_WEIGHT_KG} kg` };
  }
  return { kg };
}

export const belowDonationWeight = (kg: number): boolean => kg < MIN_DONATION_WEIGHT_KG;

export function validateName(value: string): string | null {
  const name = value.trim();
  if (!name) return "Enter your full name";
  if (name.length < NAME_MIN) return `Use at least ${NAME_MIN} characters`;
  if (name.length > NAME_MAX) return `Use at most ${NAME_MAX} characters`;
  return null;
}
