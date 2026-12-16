const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export const normalizeEmail = (value: string): string => value.trim().toLowerCase();

export function validateEmail(value: string): string | null {
  const email = normalizeEmail(value);
  if (!email) return "Enter your email address";
  return EMAIL.test(email) && email.length <= 254
    ? null
    : "Enter a valid email address, for example name@hospital.org";
}

export function validatePassword(value: string): string | null {
  if (value.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters`;
  if (value.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters`;
  if (!value.trim()) return "The password cannot be blank";
  return null;
}

export type SignupValues = { email: string; password: string; confirm: string };
export type SignupErrors = Partial<Record<keyof SignupValues, string>>;

export function validateSignup(values: SignupValues): SignupErrors {
  const errors: SignupErrors = {};
  const email = validateEmail(values.email);
  if (email) errors.email = email;
  const password = validatePassword(values.password);
  if (password) errors.password = password;
  else if (values.confirm !== values.password) errors.confirm = "The two passwords do not match";
  return errors;
}
