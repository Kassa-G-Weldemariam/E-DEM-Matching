"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useHospitalProfile } from "@/lib/api/hooks";
import { ApiProblem, errorText } from "@/lib/api/problem";
import type { HospitalProfile } from "@/lib/domain/types";

import { HospitalProfileForm } from "./HospitalProfileForm";
import { Alert, Button, Card } from "./ui";

function Registered({ profile }: { profile: HospitalProfile }) {
  return (
    <Card className="mx-auto max-w-2xl space-y-3">
      <h1 className="text-2xl font-extrabold">{profile.name} is registered</h1>
      <p className="text-sm text-gray-700">
        {profile.approval_status === "approved"
          ? "Your hospital is approved. You can send blood requests now."
          : "Your hospital now waits for approval by an administrator. You will be able to send blood requests as soon as it is approved. You can check the status here at any time."}
      </p>
      <Link
        href="/requests"
        className="inline-block rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
      >
        Go to my requests
      </Link>
    </Card>
  );
}

/** A hospital without a profile fills it in here. A hospital that already has one is sent on to its requests. */
export function SetupPage() {
  const router = useRouter();
  const profile = useHospitalProfile();
  const [saved, setSaved] = useState<HospitalProfile | null>(null);
  const missing = profile.error instanceof ApiProblem && profile.error.status === 404;

  useEffect(() => {
    if (profile.data && !saved) router.replace("/requests");
  }, [profile.data, saved, router]);

  if (saved) return <Registered profile={saved} />;
  if (profile.isPending || profile.data) return <p className="text-gray-500">Loading...</p>;
  if (!missing) {
    return (
      <div className="mx-auto max-w-2xl space-y-3">
        <Alert tone="error">{errorText(profile.error)}</Alert>
        <Button variant="secondary" onClick={() => void profile.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  return <HospitalProfileForm mode="create" onSaved={setSaved} />;
}
