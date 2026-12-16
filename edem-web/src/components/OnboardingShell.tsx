"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { Button } from "./ui";

/** A bare frame for the first-time setup: the hospital can only fill in its details, or log out. */
export function OnboardingShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [leaving, setLeaving] = useState(false);

  async function logOut() {
    setLeaving(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      queryClient.clear();
    }
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between p-4">
          <p className="text-lg font-extrabold text-red-700">E-DEM Matching</p>
          <Button variant="secondary" busy={leaving} onClick={() => void logOut()}>
            Log out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-4 p-4">{children}</main>
    </div>
  );
}
