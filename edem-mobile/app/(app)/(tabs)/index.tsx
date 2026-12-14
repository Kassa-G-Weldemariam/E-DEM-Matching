import { useRouter } from "expo-router";
import { useMemo } from "react";
import { ActivityIndicator, Linking, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";

import type { DonorRequest } from "../../../src/api/donor";
import { HEALTH_WARNINGS } from "../../../src/push/health";
import { useNotificationHealth } from "../../../src/push/useNotificationHealth";
import { RequestCard } from "../../../src/requests/RequestCard";
import { groupRequests } from "../../../src/requests/status";
import { useDonorRequests } from "../../../src/requests/useDonorRequests";
import { Banner, Button } from "../../../src/ui/components";
import { colors } from "../../../src/ui/theme";

type Section = { title: string; data: DonorRequest[] };

export default function RequestsScreen() {
  const router = useRouter();
  const { items, error, loading, refreshing, refresh } = useDonorRequests();
  const health = useNotificationHealth();

  const sections = useMemo<Section[]>(() => {
    if (!items) return [];
    const { open, earlier } = groupRequests(items);
    const result: Section[] = [];
    if (open.length > 0) result.push({ title: "Open requests", data: open });
    if (earlier.length > 0) result.push({ title: "Earlier", data: earlier });
    return result;
  }, [items]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (items === null) {
    return (
      <View style={styles.center}>
        <Text style={styles.message}>{error}</Text>
        <Button label="Try again" onPress={() => void refresh()} />
      </View>
    );
  }

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item.match_id}
      renderItem={({ item }) => <RequestCard item={item} onPress={() => router.push(`/request/${item.match_id}`)} />}
      renderSectionHeader={({ section }) => <Text style={styles.sectionTitle}>{section.title}</Text>}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      contentContainerStyle={styles.content}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View style={styles.banners}>
          {health === "permission_off" || health === "channel_off" ? (
            <Banner
              tone="warning"
              text={HEALTH_WARNINGS[health]}
              actionLabel="Open settings"
              onAction={() => void Linking.openSettings()}
            />
          ) : null}
          {error ? <Banner tone="error" text={`${error} Showing the last list.`} /> : null}
        </View>
      }
      ListEmptyComponent={
        <Text style={styles.message}>
          No requests yet. When a hospital near you needs your blood type, it will appear here.
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 16 },
  content: { paddingVertical: 12, flexGrow: 1, backgroundColor: colors.background },
  banners: { paddingHorizontal: 16, gap: 10, marginBottom: 6 },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.muted, marginHorizontal: 16, marginVertical: 8 },
  message: { fontSize: 15, color: colors.muted, textAlign: "center", padding: 24, lineHeight: 22 },
});
