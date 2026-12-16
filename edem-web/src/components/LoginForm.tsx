"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";

import { readEnvelope } from "@/lib/api/problem";

import { Alert, Button } from "./ui";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      await readEnvelope(response);
      queryClient.clear();
      router.replace("/requests");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="w-full max-w-sm space-y-4 rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
    >
      <h1 className="text-2xl font-extrabold text-red-700">E-DEM Matching</h1>
      <p className="text-sm text-gray-600">Hospital login</p>
      <label className="block text-sm font-semibold">
        Email
        <input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal"
        />
      </label>
      <label className="block text-sm font-semibold">
        Password
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal"
        />
      </label>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" busy={busy} className="w-full">
        Log in
      </Button>
      <p className="text-center text-sm">
        <Link href="/signup" className="font-semibold text-red-700 hover:underline">
          Create a hospital account
        </Link>
      </p>
    </form>
  );
}
