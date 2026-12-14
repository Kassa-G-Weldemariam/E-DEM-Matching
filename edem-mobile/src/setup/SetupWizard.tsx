import { useEffect, useState } from "react";
import { BackHandler, StyleSheet, Text } from "react-native";

import { ApiError } from "../api/client";
import { donorApi } from "../api/instance";
import { useProfile } from "../profile/ProfileProvider";
import { errorMessage } from "../requests/errors";
import { FormScreen } from "../ui/forms";
import { colors } from "../ui/theme";
import { AboutStep } from "./AboutStep";
import { AlertsStep } from "./AlertsStep";
import { BankStep } from "./BankStep";
import { emptyDraft, type SetupDraft } from "./draft";
import { LocationStep } from "./LocationStep";
import { buildProfileInput, firstErrorStep, serverFieldErrors, validateStep, type DraftErrors } from "./payload";
import { ReviewStep } from "./ReviewStep";
import { nextStep, previousStep, stepNumber, TOTAL_STEPS, type Step } from "./steps";

const today = () => new Date().toISOString().slice(0, 10);

export function SetupWizard() {
  const { refresh } = useProfile();
  const [step, setStep] = useState<Step>("about");
  const [draft, setDraft] = useState<SetupDraft>(emptyDraft);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [creating, setCreating] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  const patch = (changes: Partial<SetupDraft>) => setDraft((previous) => ({ ...previous, ...changes }));

  // The phone's back button goes back one step. On the first step it leaves the app, and after the
  // profile is created it does nothing (there is nothing to go back to).
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (step === "alerts") return true;
      const previous = previousStep(step);
      if (!previous) return false;
      setStep(previous);
      return true;
    });
    return () => subscription.remove();
  }, [step]);

  function goNext() {
    const found = validateStep(step, draft, today());
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const next = nextStep(step);
    if (next) setStep(next);
  }

  function goBack() {
    const previous = previousStep(step);
    if (previous) setStep(previous);
  }

  async function create() {
    const built = buildProfileInput(draft, today());
    if (!built.ok) {
      setErrors(built.errors);
      const target = firstErrorStep(built.errors);
      if (target) setStep(target);
      return;
    }
    setCreating(true);
    setSubmitError(null);
    setErrors({});
    try {
      await donorApi.createProfile(built.input);
      setStep("alerts");
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "PROFILE_ALREADY_EXISTS") {
        setStep("alerts"); // an earlier attempt worked and its answer was lost
        return;
      }
      if (caught instanceof ApiError && caught.status === 422) {
        const fieldErrors = serverFieldErrors(caught.details);
        const target = firstErrorStep(fieldErrors);
        if (target) {
          setErrors(fieldErrors);
          setStep(target);
          return;
        }
      }
      if (caught instanceof ApiError && caught.status === 400) {
        setErrors({ bank: caught.message });
        setStep("bank");
        return;
      }
      setSubmitError(errorMessage(caught));
    } finally {
      setCreating(false);
    }
  }

  async function finish() {
    setFinishing(true);
    setFinishError(null);
    await refresh(); // the gate then moves to the tabs
    setFinishing(false);
    setFinishError("We could not open the app yet. Please check your connection and try again.");
  }

  const number = stepNumber(step);
  return (
    <FormScreen>
      {number !== null ? (
        <Text style={styles.progress}>
          Step {number} of {TOTAL_STEPS}
        </Text>
      ) : null}
      {step === "about" ? <AboutStep draft={draft} patch={patch} errors={errors} onNext={goNext} /> : null}
      {step === "location" ? (
        <LocationStep draft={draft} patch={patch} errors={errors} onNext={goNext} onBack={goBack} />
      ) : null}
      {step === "bank" ? (
        <BankStep draft={draft} patch={patch} errors={errors} onNext={goNext} onBack={goBack} />
      ) : null}
      {step === "review" ? (
        <ReviewStep
          draft={draft}
          busy={creating}
          submitError={submitError}
          onCreate={() => void create()}
          onBack={goBack}
        />
      ) : null}
      {step === "alerts" ? (
        <AlertsStep finishing={finishing} finishError={finishError} onFinish={() => void finish()} />
      ) : null}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  progress: { fontSize: 13, fontWeight: "700", color: colors.muted, textTransform: "uppercase" },
});
