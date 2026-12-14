import { useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Alert, Linking, ScrollView, StyleSheet, Text, View } from "react-native";

import type { DonorAction } from "../../../src/api/donor";
import { confirmDialog } from "../../../src/requests/dialogs";
import { mapsUrl, phoneUrl } from "../../../src/requests/links";
import {
  availableActions,
  formatAge,
  formatDistance,
  statusExplanation,
  statusInfo,
  unitsText,
  urgencyLabel,
} from "../../../src/requests/status";
import { useDonorRequest } from "../../../src/requests/useDonorRequest";
import { Banner, Button, Chip } from "../../../src/ui/components";
import { colors } from "../../../src/ui/theme";

export default function RequestDetailScreen() {
  const { matchId } = useLocalSearchParams<{ matchId: string }>();
  const { item, error, actionError, busy, loading, perform } = useDonorRequest(matchId);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }
  if (!item) {
    return (
      <View style={styles.center}>
        <Text style={styles.explanation}>{error}</Text>
      </View>
    );
  }

  const info = statusInfo(item);
  const actions = availableActions(item);
  const critical = item.request.urgency === "critical";

  function ask(action: DonorAction) {
    if (!item) return;
    const dialog = confirmDialog(action, item);
    Alert.alert(
      dialog.title,
      dialog.message,
      [
        { text: dialog.cancelLabel, style: "cancel" },
        {
          text: dialog.confirmLabel,
          style: dialog.destructive ? "destructive" : "default",
          onPress: () => void perform(action),
        },
      ],
      { cancelable: true },
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={[styles.bloodType, critical && styles.critical]}>{item.request.blood_type}</Text>
        <View style={styles.headerText}>
          <Text style={styles.title}>blood needed</Text>
          <Text style={[styles.urgency, critical && styles.critical]}>{urgencyLabel(item.request.urgency)}</Text>
        </View>
      </View>

      <Chip label={info.label} tone={info.tone} />
      <Text style={styles.explanation}>{statusExplanation(item)}</Text>

      {error ? <Banner tone="error" text={`${error} Showing the last information.`} /> : null}
      {actionError ? <Banner tone="error" text={actionError} /> : null}

      <View style={styles.card}>
        <Row label="Still needed" value={unitsText(item.request.units_remaining)} />
        <Row label="Distance" value={formatDistance(item.distance_km)} />
        <Row label="Asked" value={formatAge(item.notified_at)} />
      </View>

      <View style={styles.card}>
        <Text style={styles.hospitalName}>{item.hospital.name}</Text>
        <Text style={styles.address}>
          {item.hospital.address}, {item.hospital.city}
        </Text>
        <View style={styles.buttons}>
          <Button
            label="Call hospital"
            variant="secondary"
            onPress={() => void Linking.openURL(phoneUrl(item.hospital.contact_phone))}
          />
          <Button
            label="Open in Maps"
            variant="secondary"
            onPress={() => void Linking.openURL(mapsUrl(item.hospital))}
          />
        </View>
      </View>

      <View style={styles.buttons}>
        {actions.includes("accept") ? <Button label="Accept" busy={busy} onPress={() => ask("accept")} /> : null}
        {actions.includes("decline") ? (
          <Button label="Decline" variant="secondary" disabled={busy} onPress={() => ask("decline")} />
        ) : null}
        {actions.includes("withdraw") ? (
          <Button label="Withdraw" variant="secondary" busy={busy} onPress={() => ask("withdraw")} />
        ) : null}
      </View>
    </ScrollView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { padding: 16, gap: 14, backgroundColor: colors.background, flexGrow: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 14 },
  headerText: { gap: 2 },
  bloodType: { fontSize: 56, fontWeight: "800", color: colors.text },
  title: { fontSize: 18, color: colors.text },
  urgency: { fontSize: 14, fontWeight: "700", color: colors.muted, textTransform: "uppercase" },
  critical: { color: colors.primary },
  explanation: { fontSize: 15, lineHeight: 22, color: colors.text },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  row: { flexDirection: "row", justifyContent: "space-between" },
  rowLabel: { fontSize: 15, color: colors.muted },
  rowValue: { fontSize: 15, fontWeight: "700", color: colors.text },
  hospitalName: { fontSize: 18, fontWeight: "700", color: colors.text },
  address: { fontSize: 14, color: colors.muted },
  buttons: { gap: 10 },
});
