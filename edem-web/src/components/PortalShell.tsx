"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { useHospitalProfile } from "@/lib/api/hooks";
import { ApiProblem } from "@/lib/api/problem";

import { Alert, Button } from "./ui";

const LINKS = [
  { href: "/requests", label: "Requests" },
  { href: "/requests/new", label: "New request" },
  { href: "/profile", label: "Profile" },
];

export function PortalShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const profile = useHospitalProfile();
  const [leaving, setLeaving] = useState(false);

  const noProfile = profile.error instanceof ApiProblem && profile.error.status === 404;
  const approval = profile.data?.approval_status;

  // A hospital that has not told us about itself yet goes to the setup.
  useEffect(() => {
    if (noProfile) router.replace("/setup");
  }, [noProfile, router]);

  async function logOut() {
    setLeaving(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      queryClient.clear(); // the next person to log in here must not see this hospital's data
    }
  }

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
        {approval === "pending" ? (
          <Alert tone="warning">
            Your hospital is waiting for approval by an administrator. You cannot send requests yet.
          </Alert>
        ) : null}
        {approval === "suspended" ? (
          <Alert tone="error">Your hospital account is suspended. Please contact an administrator.</Alert>
        ) : null}
        {noProfile ? <p className="text-gray-500">Opening your hospital setup...</p> : children}
      </main>
    </div>
  );
}
