"use client";

import { useHospitalProfile } from "@/lib/api/hooks";
import { errorText } from "@/lib/api/problem";
import type { ApprovalStatus } from "@/lib/domain/types";

import { HospitalProfileForm } from "./HospitalProfileForm";
import { Alert } from "./ui";

const APPROVAL: Record<ApprovalStatus, { tone: "warning" | "success" | "error"; text: string }> = {
  pending: {
    tone: "warning",
    text: "Your hospital is waiting for approval by an administrator. You cannot send requests yet.",
  },
  approved: { tone: "success", text: "Your hospital is approved. You can send blood requests." },
  suspended: { tone: "error", text: "Your hospital account is suspended. Please contact an administrator." },
};

export function ProfilePage() {
  const profile = useHospitalProfile();
  if (profile.isPending) return <p className="text-gray-500">Loading...</p>;
  if (profile.isError || !profile.data) return <Alert tone="error">{errorText(profile.error)}</Alert>;
  const approval = APPROVAL[profile.data.approval_status];
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-extrabold">Hospital profile</h1>
      <Alert tone={approval.tone}>{approval.text}</Alert>
      <HospitalProfileForm key={profile.data.updated_at} mode="edit" profile={profile.data} />
    </div>
  );
}
