import { useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";

import { ALERT_STEPS } from "../push/alertSteps";
import { isExpoGo } from "../push/environment";
import { requestNotificationPermission, setupNotificationChannel } from "../push/notifications";
import { Banner, Button } from "../ui/components";
import { Body, Title } from "../ui/forms";
import { colors } from "../ui/theme";

type Props = { finishing: boolean; finishError: string | null; onFinish: () => void };

export function AlertsStep({ finishing, finishError, onFinish }: Props) {
  const [result, setResult] = useState<"granted" | "denied" | "failed" | null>(null);
  const [busy, setBusy] = useState(false);

  async function turnOn() {
    setBusy(true);
    try {
      await setupNotificationChannel(); // Android 13 and later only ask once the channel exists
      setResult((await requestNotificationPermission()) ? "granted" : "denied");
    } catch {
      setResult("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <Title>Your profile is ready</Title>
      <Body>
        One last thing. When a hospital near you urgently needs your blood type, we alert you at once. For that, this
        phone has to be allowed to show alerts.
      </Body>

      {isExpoGo ? (
        <Banner tone="info" text="You are running in Expo Go, which cannot show alerts. Use the development build." />
      ) : (
        <>
          {result === "granted" ? <Banner tone="info" text="Alerts are on. Thank you!" /> : null}
          {result === "denied" ? (
            <Banner
              tone="warning"
              text="Alerts are off, so you will not be told about emergencies. You can turn them on in your phone's settings."
              actionLabel="Open settings"
              onAction={() => void Linking.openSettings()}
            />
          ) : null}
          {result === "failed" ? (
            <Banner tone="error" text="We could not ask for the permission. Try again, or use the settings." />
          ) : null}
          {result !== "granted" ? <Button label="Turn on alerts" onPress={() => void turnOn()} busy={busy} /> : null}
        </>
      )}

      <View style={styles.card}>
        <Text style={styles.heading}>To make sure alerts reach you</Text>
        {ALERT_STEPS.map((step, index) => (
          <Text key={step} style={styles.line}>
            {index + 1}. {step}
          </Text>
        ))}
        <Button label="Open app settings" variant="secondary" onPress={() => void Linking.openSettings()} />
      </View>

      {finishError ? <Banner tone="error" text={finishError} /> : null}
      <Button label="Finish" onPress={onFinish} busy={finishing} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  heading: { fontSize: 16, fontWeight: "700", color: colors.text },
  line: { fontSize: 15, color: colors.text, lineHeight: 22 },
});
