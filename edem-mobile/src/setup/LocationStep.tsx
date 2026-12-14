import { View } from "react-native";

import { Body, StepButtons, Title } from "../ui/forms";
import type { SetupDraft } from "./draft";
import { LocationPicker } from "./LocationPicker";
import type { DraftErrors } from "./payload";

type Props = {
  draft: SetupDraft;
  patch: (changes: Partial<SetupDraft>) => void;
  errors: DraftErrors;
  onNext: () => void;
  onBack?: () => void;
};

export function LocationStep({ draft, patch, errors, onNext, onBack }: Props) {
  return (
    <View style={{ gap: 16 }}>
      <Title>Where you are</Title>
      <Body>
        We use your approximate location to find the hospitals near you that need blood. Hospitals never see where you
        are, only how far away you are.
      </Body>
      <LocationPicker
        latitude={draft.latitude}
        longitude={draft.longitude}
        onPicked={(latitude, longitude) => patch({ latitude, longitude, bank: null })}
        error={errors.location}
      />
      <StepButtons onNext={onNext} onBack={onBack} />
    </View>
  );
}
