import { Pressable, StyleSheet, Text, View } from "react-native";

import type { DonorRequest } from "../api/donor";
import { Chip } from "../ui/components";
import { colors } from "../ui/theme";
import { formatAge, formatDistance, statusInfo, unitsText, urgencyLabel } from "./status";

export function RequestCard({ item, onPress }: { item: DonorRequest; onPress: () => void }) {
  const info = statusInfo(item);
  const critical = item.request.urgency === "critical";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.request.blood_type} blood, ${item.hospital.name}, ${info.label}`}
      onPress={onPress}
      style={styles.card}
    >
      <View style={[styles.badge, critical && styles.badgeCritical]}>
        <Text style={styles.badgeText}>{item.request.blood_type}</Text>
      </View>
      <View style={styles.body}>
        <Text style={[styles.urgency, critical && styles.urgencyCritical]}>{urgencyLabel(item.request.urgency)}</Text>
        <Text style={styles.hospital}>{item.hospital.name}</Text>
        <Text style={styles.details}>
          {formatDistance(item.distance_km)} · {unitsText(item.request.units_remaining)} needed ·{" "}
          {formatAge(item.notified_at)}
        </Text>
        <Chip label={info.label} tone={info.tone} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    gap: 14,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    marginHorizontal: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.muted,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeCritical: { backgroundColor: colors.primary },
  badgeText: { color: colors.surface, fontSize: 18, fontWeight: "800" },
  body: { flex: 1, gap: 4 },
  urgency: { fontSize: 12, fontWeight: "700", color: colors.muted, textTransform: "uppercase" },
  urgencyCritical: { color: colors.primary },
  hospital: { fontSize: 16, fontWeight: "700", color: colors.text },
  details: { fontSize: 13, color: colors.muted },
});
