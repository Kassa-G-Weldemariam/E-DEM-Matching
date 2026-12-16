"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";

import { useBloodBanks, useSaveProfile } from "@/lib/api/hooks";
import { ApiProblem, errorText } from "@/lib/api/problem";
import {
  formatCoordinates,
  isUnchanged,
  parseCoordinates,
  profileToValues,
  serverFieldErrors,
  validateHospitalForm,
  type HospitalFormErrors,
  type HospitalFormValues,
} from "@/lib/domain/hospitalForm";
import type { BloodBank, HospitalProfile } from "@/lib/domain/types";
import { formatDistance } from "@/lib/format";
import { currentPosition } from "@/lib/geolocation";

import { Alert, Button, Card } from "./ui";

type Props =
  | { mode: "create"; onSaved: (profile: HospitalProfile) => void }
  | { mode: "edit"; profile: HospitalProfile };

const EMPTY: HospitalFormValues = {
  name: "",
  address: "",
  city: "",
  coordinates: "",
  phone: "",
  bankId: null,
};
const INPUT = "mt-1 w-full rounded-lg border px-3 py-2 font-normal";

function Field(props: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={props.id} className="text-sm font-semibold">
        {props.label}
      </label>
      {props.children}
      {props.error ? (
        <p className="text-sm text-red-700">{props.error}</p>
      ) : props.hint ? (
        <p className="text-xs text-gray-500">{props.hint}</p>
      ) : null}
    </div>
  );
}

export function HospitalProfileForm(props: Props) {
  const queryClient = useQueryClient();
  const existing = props.mode === "edit" ? props.profile : null;
  const [values, setValues] = useState<HospitalFormValues>(() =>
    existing ? profileToValues(existing) : EMPTY,
  );
  const [errors, setErrors] = useState<HospitalFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [saved, setSaved] = useState(false);
  const save = useSaveProfile(props.mode);

  const coordinates = parseCoordinates(values.coordinates);
  const banks = useBloodBanks(coordinates);
  const checked = validateHospitalForm(values);
  const unchanged = existing !== null && checked.ok && isUnchanged(existing, checked.body);

  // The hospital's current bank stays selectable even when it is not taking new hospitals.
  const listed = banks.data?.items ?? [];
  const current: BloodBank | null =
    existing && !listed.some((bank) => bank.id === existing.blood_bank_id)
      ? {
          id: existing.blood_bank_id,
          name: existing.blood_bank_name ?? "Your current blood bank",
          address: "Not accepting new hospitals at the moment. You can keep it.",
          city: "",
          latitude: 0,
          longitude: 0,
          distance_km: null,
        }
      : null;
  const options = current ? [current, ...listed] : listed;

  function change(changes: Partial<HospitalFormValues>) {
    setValues((previous) => ({ ...previous, ...changes }));
    setSaved(false);
  }

  async function locateMe() {
    setLocating(true);
    setLocationError(null);
    try {
      const place = await currentPosition();
      change({ coordinates: formatCoordinates(place.latitude, place.longitude) });
    } catch (caught) {
      setLocationError(
        errorText(
          caught instanceof ApiProblem
            ? caught
            : caught instanceof Error
              ? new ApiProblem(0, "LOCATION", caught.message)
              : caught,
        ),
      );
    } finally {
      setLocating(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    save.mutate(checked.body, {
      onSuccess: ({ data }) => {
        if (props.mode === "create") props.onSaved(data); // first, so the page knows before the cache changes
        queryClient.setQueryData(["profile"], data);
        setSaved(true);
      },
      onError: (caught) => {
        if (caught instanceof ApiProblem && caught.status === 422) {
          const mapped = serverFieldErrors(caught.details);
          if (Object.keys(mapped).length > 0) {
            setErrors(mapped);
            return;
          }
        }
        if (caught instanceof ApiProblem && caught.status === 400) {
          setErrors({ bank: caught.message });
          return;
        }
        setFormError(caught.message);
      },
    });
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-2xl space-y-4">
      {props.mode === "create" ? (
        <div>
          <h1 className="text-2xl font-extrabold">Tell us about your hospital</h1>
          <p className="text-sm text-gray-600">
            An administrator approves your hospital before you can send blood requests.
          </p>
        </div>
      ) : null}

      <Card className="space-y-4">
        <Field id="name" label="Hospital name" error={errors.name}>
          <input
            id="name"
            value={values.name}
            onChange={(event) => change({ name: event.target.value })}
            className={`${INPUT} ${errors.name ? "border-red-500" : "border-gray-300"}`}
          />
        </Field>
        <Field id="address" label="Street address" error={errors.address}>
          <input
            id="address"
            value={values.address}
            onChange={(event) => change({ address: event.target.value })}
            className={`${INPUT} ${errors.address ? "border-red-500" : "border-gray-300"}`}
          />
        </Field>
        <Field id="city" label="City" error={errors.city}>
          <input
            id="city"
            placeholder="Addis Ababa"
            value={values.city}
            onChange={(event) => change({ city: event.target.value })}
            className={`${INPUT} ${errors.city ? "border-red-500" : "border-gray-300"}`}
          />
        </Field>
        <Field
          id="phone"
          label="Contact phone"
          error={errors.phone}
          hint="Donors who agree to come will see this number."
        >
          <input
            id="phone"
            inputMode="tel"
            placeholder="+251111234567"
            value={values.phone}
            onChange={(event) => change({ phone: event.target.value })}
            className={`${INPUT} ${errors.phone ? "border-red-500" : "border-gray-300"}`}
          />
        </Field>
      </Card>

      <Card className="space-y-3">
        <Field
          id="coordinates"
          label="Location"
          error={errors.coordinates}
          hint="Donors are matched by their distance to this point, so use the hospital's entrance. In Google Maps, right-click the hospital and click the numbers at the top of the menu to copy them, then paste them here."
        >
          <input
            id="coordinates"
            inputMode="decimal"
            placeholder="9.03, 38.74"
            value={values.coordinates}
            onChange={(event) => change({ coordinates: event.target.value })}
            className={`${INPUT} ${errors.coordinates ? "border-red-500" : "border-gray-300"}`}
          />
        </Field>
        {coordinates ? (
          <p className="text-sm text-green-700">
            ✓ Understood: latitude {coordinates.latitude}, longitude {coordinates.longitude}
          </p>
        ) : null}
        {locationError ? <Alert tone="warning">{locationError}</Alert> : null}
        <Button variant="secondary" busy={locating} onClick={() => void locateMe()}>
          Use this computer&apos;s location
        </Button>
        <p className="text-xs text-gray-500">
          A desktop computer&apos;s position can be off by kilometres. Check it against the map.
        </p>
      </Card>

      <Card className="space-y-3">
        <div>
          <p className="text-sm font-semibold">Primary blood bank</p>
          <p className="text-xs text-gray-500">
            Your requests go to this blood bank first.{" "}
            {coordinates ? "Nearest first." : "Enter your location to see the nearest first."}
          </p>
        </div>
        {banks.isPending ? <p className="text-sm text-gray-500">Loading blood banks...</p> : null}
        {banks.isError ? <Alert tone="error">{banks.error.message}</Alert> : null}
        {banks.data && options.length === 0 ? (
          <Alert tone="info">No blood banks are available yet. Please try again later.</Alert>
        ) : null}
        <div className="space-y-2" role="radiogroup" aria-label="Primary blood bank">
          {options.map((bank) => (
            <button
              key={bank.id}
              type="button"
              role="radio"
              aria-checked={values.bankId === bank.id}
              onClick={() => change({ bankId: bank.id })}
              className={`block w-full rounded-lg border px-3 py-2 text-left ${
                values.bankId === bank.id ? "border-red-700 bg-red-50" : "border-gray-300 bg-white"
              }`}
            >
              <span className="font-semibold">{bank.name}</span>
              <span className="block text-sm text-gray-600">
                {[bank.address, bank.city].filter(Boolean).join(", ")}
              </span>
              {bank.distance_km !== null ? (
                <span className="text-xs font-semibold text-red-700">
                  {formatDistance(bank.distance_km)} away
                </span>
              ) : null}
            </button>
          ))}
        </div>
        {errors.bank ? <p className="text-sm text-red-700">{errors.bank}</p> : null}
      </Card>

      {formError ? <Alert tone="error">{formError}</Alert> : null}
      {saved && props.mode === "edit" ? <Alert tone="success">Saved.</Alert> : null}
      <Button type="submit" busy={save.isPending} disabled={unchanged} className="w-full py-3 text-base">
        {props.mode === "create" ? "Register my hospital" : unchanged ? "No changes to save" : "Save changes"}
      </Button>
    </form>
  );
}
