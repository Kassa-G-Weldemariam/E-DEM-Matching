"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { useCreateRequest, useHospitalProfile } from "@/lib/api/hooks";
import { ApiProblem } from "@/lib/api/problem";
import { BLOOD_TYPES, URGENCIES, type BloodType, type Urgency } from "@/lib/domain/types";
import {
  MAX_UNITS,
  serverFieldErrors,
  validateNewRequest,
  type NewRequestErrors,
} from "@/lib/domain/validation";

import { Alert, Button, Card } from "./ui";

const URGENCY_HELP: Record<Urgency, string> = {
  normal: "Needed, but not an emergency. The blood bank has the most time to answer.",
  urgent: "Needed soon.",
  critical: "Life-threatening. The blood bank has the least time to answer before donors are asked.",
};

export function NewRequestForm() {
  const router = useRouter();
  const create = useCreateRequest();
  const [bloodType, setBloodType] = useState<BloodType | null>(null);
  const [units, setUnits] = useState("1");
  const [urgency, setUrgency] = useState<Urgency | null>(null);
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<NewRequestErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const profile = useHospitalProfile();
  const approved = profile.data?.approval_status === "approved";
  const blocked = profile.data !== undefined && !approved;

  function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const checked = validateNewRequest({ bloodType, units, urgency, notes });
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    create.mutate(checked.body, {
      onSuccess: ({ data }) => router.push(`/requests/${data.id}`),
      onError: (caught) => {
        if (caught instanceof ApiProblem && caught.status === 422) {
          const mapped = serverFieldErrors(caught.details);
          if (Object.keys(mapped).length > 0) {
            setErrors(mapped);
            return;
          }
        }
        setFormError(caught.message);
      },
    });
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-extrabold">New blood request</h1>
      {blocked ? (
        <Alert tone="warning">
          Your hospital must be approved by an administrator before you can send blood requests. You can check
          the status on the Profile page.
        </Alert>
      ) : null}

      <Card className="space-y-2">
        <p className="text-sm font-semibold">Blood type</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Blood type">
          {BLOOD_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={bloodType === type}
              onClick={() => setBloodType(type)}
              className={`min-w-14 rounded-lg border px-3 py-2 text-lg font-extrabold ${
                bloodType === type ? "border-red-700 bg-red-50 text-red-700" : "border-gray-300 bg-white"
              }`}
            >
              {type}
            </button>
          ))}
        </div>
        {errors.bloodType ? <p className="text-sm text-red-700">{errors.bloodType}</p> : null}
      </Card>

      <Card className="space-y-2">
        <label htmlFor="units" className="text-sm font-semibold">
          Units of blood needed
        </label>
        <input
          id="units"
          inputMode="numeric"
          value={units}
          onChange={(event) => setUnits(event.target.value)}
          className="w-24 rounded-lg border border-gray-300 px-3 py-2"
        />
        <p className="text-xs text-gray-500">From 1 to {MAX_UNITS}.</p>
        {errors.units ? <p className="text-sm text-red-700">{errors.units}</p> : null}
      </Card>

      <Card className="space-y-2">
        <p className="text-sm font-semibold">Urgency</p>
        <div className="space-y-2" role="radiogroup" aria-label="Urgency">
          {URGENCIES.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={urgency === value}
              onClick={() => setUrgency(value)}
              className={`block w-full rounded-lg border px-3 py-2 text-left ${
                urgency === value ? "border-red-700 bg-red-50" : "border-gray-300 bg-white"
              }`}
            >
              <span className="font-semibold capitalize">{value}</span>
              <span className="block text-sm text-gray-600">{URGENCY_HELP[value]}</span>
            </button>
          ))}
        </div>
        {errors.urgency ? <p className="text-sm text-red-700">{errors.urgency}</p> : null}
      </Card>

      <Card className="space-y-2">
        <label htmlFor="notes" className="text-sm font-semibold">
          Notes (optional)
        </label>
        <textarea
          id="notes"
          rows={3}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2"
        />
        <p className="text-xs text-gray-500">
          Only your hospital and the blood bank see the notes. Donors never do.
        </p>
        {errors.notes ? <p className="text-sm text-red-700">{errors.notes}</p> : null}
      </Card>

      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <Button type="submit" busy={create.isPending} className="w-full py-3 text-base" disabled={blocked}>
        Send request
      </Button>
    </form>
  );
}
