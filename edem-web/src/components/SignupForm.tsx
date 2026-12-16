"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { ApiProblem, errorText, readEnvelope } from "@/lib/api/problem";
import { normalizeEmail, validateSignup, type SignupErrors, type SignupValues } from "@/lib/domain/signup";

import { Alert, Button } from "./ui";

const INPUT = "mt-1 w-full rounded-lg border px-3 py-2 font-normal";

export function SignupForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<SignupValues>({ email: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<SignupErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (key: keyof SignupValues) => (text: string) =>
    setValues((previous) => ({ ...previous, [key]: text }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = validateSignup(values);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizeEmail(values.email), password: values.password }),
      });
      await readEnvelope(response);
      queryClient.clear(); // a new session starts with nothing left over from a previous one
      router.replace("/setup");
    } catch (caught) {
      if (caught instanceof ApiProblem && caught.code === "EMAIL_ALREADY_REGISTERED") {
        setErrors({ email: "An account with this email already exists. Log in instead." });
      } else if (caught instanceof ApiProblem && caught.status === 422) {
        const mapped: SignupErrors = {};
        for (const { field, message } of caught.details) {
          if ((field === "email" || field === "password") && !mapped[field]) mapped[field] = message;
        }
        if (Object.keys(mapped).length > 0) setErrors(mapped);
        else setFormError(caught.message);
      } else {
        setFormError(errorText(caught));
      }
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="w-full max-w-sm space-y-4 rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
    >
      <h1 className="text-2xl font-extrabold text-red-700">E-DEM Matching</h1>
      <p className="text-sm text-gray-600">
        Create a hospital account. Next you will tell us about your hospital, and an administrator approves it
        before you can send blood requests.
      </p>

      <label className="block text-sm font-semibold">
        Email
        <input
          type="email"
          autoComplete="username"
          value={values.email}
          onChange={(event) => set("email")(event.target.value)}
          className={`${INPUT} ${errors.email ? "border-red-500" : "border-gray-300"}`}
        />
        {errors.email ? (
          <span className="mt-1 block text-sm font-normal text-red-700">{errors.email}</span>
        ) : null}
      </label>

      <label className="block text-sm font-semibold">
        Password
        <input
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          value={values.password}
          onChange={(event) => set("password")(event.target.value)}
          className={`${INPUT} ${errors.password ? "border-red-500" : "border-gray-300"}`}
        />
        <span className="mt-1 block text-sm font-normal text-gray-500">At least 8 characters.</span>
        {errors.password ? (
          <span className="block text-sm font-normal text-red-700">{errors.password}</span>
        ) : null}
      </label>

      <label className="block text-sm font-semibold">
        Repeat password
        <input
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          value={values.confirm}
          onChange={(event) => set("confirm")(event.target.value)}
          className={`${INPUT} ${errors.confirm ? "border-red-500" : "border-gray-300"}`}
        />
        {errors.confirm ? (
          <span className="mt-1 block text-sm font-normal text-red-700">{errors.confirm}</span>
        ) : null}
      </label>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={showPassword}
          onChange={(event) => setShowPassword(event.target.checked)}
        />
        Show passwords
      </label>

      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <Button type="submit" busy={busy} className="w-full">
        Create account
      </Button>
      <p className="text-center text-sm">
        <Link href="/login" className="font-semibold text-red-700 hover:underline">
          I already have an account
        </Link>
      </p>
    </form>
  );
}
