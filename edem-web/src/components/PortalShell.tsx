"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useHospitalProfile } from "@/lib/api/hooks";
import { ApiProblem } from "@/lib/api/problem";

import { Alert, Button } from "./ui";

const LINKS = [
  { href: "/requests", label: "Requests" },
  { href: "/requests/new", label: "New request" },
];

export function PortalShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const profile = useHospitalProfile();
  const [leaving, setLeaving] = useState(false);
  const router = useRouter();

  async function logOut() {
    setLeaving(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.push("/login");
    }
  }

  const approval = profile.data?.approval_status;
  const noProfile = profile.error instanceof ApiProblem && profile.error.status === 404;

  return (
    <div className="min-h-screen">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="text-lg font-extrabold text-red-700">E-DEM Matching</p>
            <p className="text-sm text-gray-600">{profile.data?.name ?? "Hospital"}</p>
          </div>
          <nav className="flex items-center gap-1" aria-label="Main">
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={pathname === link.href ? "page" : undefined}
                className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                  pathname === link.href ? "bg-red-50 text-red-700" : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                {link.label}
              </Link>
            ))}
            <Button variant="secondary" busy={leaving} onClick={() => void logOut()}>
              Log out
            </Button>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-4 p-4">
        {noProfile ? (
          <Alert tone="warning">Your hospital profile is not set up yet, so you cannot send requests.</Alert>
        ) : null}
        {approval === "pending" ? (
          <Alert tone="warning">
            Your hospital is waiting for approval by an administrator. You cannot send requests yet.
          </Alert>
        ) : null}
        {approval === "suspended" ? (
          <Alert tone="error">Your hospital account is suspended. Please contact an administrator.</Alert>
        ) : null}
        {children}
      </main>
    </div>
  );
}
