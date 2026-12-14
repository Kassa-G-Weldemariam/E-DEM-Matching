import { View } from "react-native";

import { ChoiceChips, DateField, StepButtons, TextField, Title, Body } from "../ui/forms";
import { belowDonationWeight, parseWeight } from "../forms/validation";
import { MIN_DONATION_WEIGHT_KG } from "../forms/rules";
import type { Gender } from "../api/donor";
import { BLOOD_TYPES, birthParts, lastParts, type SetupDraft } from "./draft";
import type { DraftErrors } from "./payload";

type Props = {
  draft: SetupDraft;
  patch: (changes: Partial<SetupDraft>) => void;
  errors: DraftErrors;
  onNext: () => void;
};

const GENDERS: { value: Gender; label: string }[] = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
];
const BLOOD_OPTIONS = BLOOD_TYPES.map((value) => ({ value, label: value }));

export function AboutStep({ draft, patch, errors, onNext }: Props) {
  const kg = parseWeight(draft.weight);
  const light = kg !== null && belowDonationWeight(kg);

  return (
    <View style={{ gap: 16 }}>
      <Title>About you</Title>
      <Body>
        This helps hospitals find donors with the right blood type. Your answers are only used to match you with
        requests.
      </Body>
      <TextField
        label="Full name"
        value={draft.fullName}
        onChangeText={(fullName) => patch({ fullName })}
        error={errors.fullName}
        autoCapitalize="words"
        autoComplete="name"
      />
      <ChoiceChips
        label="Gender"
        options={GENDERS}
        value={draft.gender}
        onChange={(gender) => patch({ gender })}
        error={errors.gender}
      />
      <ChoiceChips
        label="Blood type"
        options={BLOOD_OPTIONS}
        value={draft.bloodType}
        onChange={(bloodType) => patch({ bloodType })}
        error={errors.bloodType}
      />
      <DateField
        label="Date of birth"
        parts={birthParts(draft)}
        onChange={(next) => patch({ birthDay: next.day, birthMonth: next.month, birthYear: next.year })}
        error={errors.birthDate}
      />
      <TextField
        label="Weight (kg)"
        value={draft.weight}
        onChangeText={(weight) => patch({ weight })}
        error={errors.weight}
        keyboardType="decimal-pad"
        hint={
          light
            ? `You can still create your profile, but you will only be asked to donate when you weigh at least ${MIN_DONATION_WEIGHT_KG} kg.`
            : undefined
        }
      />
      <DateField
        label="When did you last donate blood? (optional)"
        parts={lastParts(draft)}
        onChange={(next) => patch({ lastDay: next.day, lastMonth: next.month, lastYear: next.year })}
        error={errors.lastDonation}
        hint="Leave empty if you never donated. This keeps you from being asked too soon."
      />
      <StepButtons onNext={onNext} />
    </View>
  );
}
