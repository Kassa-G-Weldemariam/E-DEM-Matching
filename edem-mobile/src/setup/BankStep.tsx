import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import type { BloodBank } from "../api/donor";
import { donorApi } from "../api/instance";
import { bankDistanceText, bankSubtitle } from "../bloodbanks/format";
import { errorMessage } from "../requests/errors";
import { Banner, Button } from "../ui/components";
import { Body, StepButtons, Title } from "../ui/forms";
import { colors } from "../ui/theme";
import type { SetupDraft } from "./draft";
import type { DraftErrors } from "./payload";

type Props = {
  draft: SetupDraft;
  patch: (changes: Partial<SetupDraft>) => void;
  errors: DraftErrors;
  onNext: () => void;
  onBack?: () => void;
};

export function BankStep({ draft, patch, errors, onNext, onBack }: Props) {
  const [banks, setBanks] = useState<BloodBank[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const page = await donorApi.listBloodBanks(draft.latitude ?? undefined, draft.longitude ?? undefined);
        if (!cancelled) setBanks(page.items);
      } catch (caught) {
        if (!cancelled) setLoadError(errorMessage(caught));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [draft.latitude, draft.longitude, reloadKey]);

  const retry = () => {
    setBanks(null);
    setLoadError(null);
    setReloadKey((key) => key + 1);
  };

  return (
    <View style={{ gap: 16 }}>
      <Title>Your blood bank</Title>
      <Body>
        A blood bank looks after you as a donor: it verifies new donors and answers your questions. Choose the one that
        is most convenient for you.
      </Body>

      {loadError ? (
        <>
          <Banner tone="error" text={loadError} />
          <Button label="Try again" onPress={retry} />
        </>
      ) : banks === null ? (
        <ActivityIndicator size="large" />
      ) : banks.length === 0 ? (
        <Banner tone="info" text="No blood banks are available yet. Please try again later." />
      ) : (
        banks.map((bank) => {
          const selected = draft.bank?.id === bank.id;
          return (
            <Pressable
              key={bank.id}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`${bank.name}, ${bankDistanceText(bank)}`}
              onPress={() => patch({ bank })}
              style={[styles.card, selected ? styles.cardSelected : null]}
            >
              <Text style={styles.name}>{bank.name}</Text>
              <Text style={styles.line}>{bankSubtitle(bank)}</Text>
              {bankDistanceText(bank) ? <Text style={styles.distance}>{bankDistanceText(bank)}</Text> : null}
            </Pressable>
          );
        })
      )}
      {errors.bank ? <Text style={styles.error}>{errors.bank}</Text> : null}
      <StepButtons onNext={onNext} onBack={onBack} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    gap: 4,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  cardSelected: { borderColor: colors.primary, backgroundColor: "#fdf1f0" },
  name: { fontSize: 16, fontWeight: "700", color: colors.text },
  line: { fontSize: 14, color: colors.muted },
  distance: { fontSize: 13, fontWeight: "700", color: colors.primary },
  error: { fontSize: 13, color: colors.primary },
});
