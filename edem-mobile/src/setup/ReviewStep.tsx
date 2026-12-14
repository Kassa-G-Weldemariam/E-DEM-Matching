import { StyleSheet, Text, View } from "react-native";

import { formatDate } from "../requests/status";
import { Banner } from "../ui/components";
import { Body, StepButtons, Title } from "../ui/forms";
import { colors } from "../ui/theme";
import { toIsoDate } from "../forms/validation";
import { birthParts, lastParts, type SetupDraft } from "./draft";

type Props = {
  draft: SetupDraft;
  busy: boolean;
  submitError: string | null;
  onCreate: () => void;
  onBack: () => void;
};

export function ReviewStep({ draft, busy, submitError, onCreate, onBack }: Props) {
  const birth = toIsoDate(birthParts(draft));
  const last = toIsoDate(lastParts(draft));
  return (
    <View style={{ gap: 16 }}>
      <Title>Check your details</Title>
      <Body>
        You can change your weight, name and location later. Your blood type and date of birth are fixed once saved.
      </Body>
      <View style={styles.card}>
        <Row label="Name" value={draft.fullName.trim()} />
        <Row label="Gender" value={draft.gender === "male" ? "Male" : "Female"} />
        <Row label="Blood type" value={draft.bloodType ?? ""} />
        <Row label="Date of birth" value={birth ? formatDate(birth) : ""} />
        <Row label="Weight" value={`${draft.weight.trim()} kg`} />
        <Row label="Last donation" value={last ? formatDate(last) : "None yet"} />
        <Row label="Blood bank" value={draft.bank?.name ?? ""} />
        <Row label="Location" value="Saved" />
      </View>
      {submitError ? <Banner tone="error" text={submitError} /> : null}
      <StepButtons onNext={onCreate} nextLabel="Create my profile" onBack={onBack} busy={busy} />
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  label: { fontSize: 15, color: colors.muted },
  value: { fontSize: 15, fontWeight: "700", color: colors.text, flexShrink: 1, textAlign: "right" },
});
