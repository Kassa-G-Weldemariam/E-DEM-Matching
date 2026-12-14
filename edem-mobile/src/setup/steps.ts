export const STEP_ORDER = ["about", "location", "bank", "review", "alerts"] as const;
export type Step = (typeof STEP_ORDER)[number];

export function nextStep(step: Step): Step | null {
  return STEP_ORDER[STEP_ORDER.indexOf(step) + 1] ?? null;
}

/** The profile exists once "alerts" is reached, so there is no way back from it. */
export function previousStep(step: Step): Step | null {
  if (step === "alerts") return null;
  const index = STEP_ORDER.indexOf(step);
  return index > 0 ? (STEP_ORDER[index - 1] ?? null) : null;
}

/** 1 to 4 for the steps before the profile is created, null for the last one. */
export function stepNumber(step: Step): number | null {
  return step === "alerts" ? null : STEP_ORDER.indexOf(step) + 1;
}

export const TOTAL_STEPS = 4;
