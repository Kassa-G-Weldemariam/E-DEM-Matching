import { useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";

import { getCurrentCoordinates } from "../location/location";
import { locationMessage, needsSettings, type LocationFailure } from "../location/messages";
import { Banner, Button } from "../ui/components";
import { colors } from "../ui/theme";

type Props = {
  latitude: number | null;
  longitude: number | null;
  onPicked: (latitude: number, longitude: number) => void;
  error?: string;
  label?: string;
};

export function LocationPicker({ latitude, longitude, onPicked, error, label = "Use my current location" }: Props) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<LocationFailure | null>(null);

  async function pick() {
    setBusy(true);
    setFailure(null);
    const result = await getCurrentCoordinates();
    setBusy(false);
    if (result.ok) onPicked(result.latitude, result.longitude);
    else setFailure(result.reason);
  }

  return (
    <View style={styles.box}>
      {latitude !== null && longitude !== null ? (
        <Text style={styles.saved}>
          ✓ Location saved ({latitude.toFixed(3)}, {longitude.toFixed(3)})
        </Text>
      ) : null}
      {failure ? (
        <Banner
          tone="warning"
          text={locationMessage(failure)}
          actionLabel={needsSettings(failure) ? "Open settings" : undefined}
          onAction={needsSettings(failure) ? () => void Linking.openSettings() : undefined}
        />
      ) : null}
      {error && !failure ? <Text style={styles.error}>{error}</Text> : null}
      <Button
        label={label}
        onPress={() => void pick()}
        busy={busy}
        variant={latitude === null ? "primary" : "secondary"}
      />
      {__DEV__ ? (
        <Button
          label="Developer: use the demo location (Bole)"
          variant="secondary"
          onPress={() => onPicked(9.03, 38.74)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 10 },
  saved: { fontSize: 15, color: colors.green, fontWeight: "700" },
  error: { fontSize: 13, color: colors.primary },
});
