import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import type { DonorProfile } from "../../../src/api/donor";
import { donorApi } from "../../../src/api/instance";
import { useAuth } from "../../../src/auth/AuthProvider";
import { verificationLabel } from "../../../src/profile/labels";
import { HEALTH_WARNINGS } from "../../../src/push/health";
import { PushPanel } from "../../../src/push/PushPanel";
import { usePushStatus } from "../../../src/push/PushProvider";
import { useNotificationHealth } from "../../../src/push/useNotificationHealth";
import { errorMessage } from "../../../src/requests/errors";
import { formatDate } from "../../../src/requests/status";
import { Banner, Button } from "../../../src/ui/components";
import { colors } from "../../../src/ui/theme";

const ALERT_STEPS = [
  "Allow notifications for this app in your phone's settings.",
  "Set the app's battery use to Unrestricted (or Not optimized), and make sure it is not in your phone's list of sleeping or deep-sleeping apps.",
  "If you use Do Not Disturb, open the app's notification settings and let Emergency blood requests override it.",
  "Do not force-stop the app.",
];

export default function ProfileScreen() {
  const { user, signOut } = useAuth();
  const push = usePushStatus();
  const health = useNotificationHealth();
  const [profile, setProfile] = useState<DonorProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const load = useCallback(async () => {
    try {
      setProfile(await donorApi.getProfile());
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function toggleAvailability(next: boolean) {
    if (!profile) return;
    const previous = profile;
    setProfile({ ...profile, is_available: next });
    setSaving(true);
    try {
      await donorApi.setAvailability(next);
      setError(null);
    } catch (caught) {
      setProfile(previous);
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  async function logOut() {
    setLoggingOut(true);
    await signOut();
  }

  if (!profile && !error) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {error ? <Banner tone="error" text={error} /> : null}
      {profile?.verification_status === "suspended" ? (
        <Banner
          tone="warning"
          text="Your donor account is suspended, so you will not be asked to donate. Please contact your blood bank."
        />
      ) : null}
      {health === "permission_off" || health === "channel_off" ? (
        <Banner
          tone="warning"
          text={HEALTH_WARNINGS[health]}
          actionLabel="Open settings"
          onAction={() => void Linking.openSettings()}
        />
      ) : null}

      {profile ? (
        <View style={styles.card}>
          <Text style={styles.name}>{profile.full_name}</Text>
          <Text style={styles.line}>Blood type: {profile.blood_type}</Text>
          {profile.blood_bank_name ? <Text style={styles.line}>Blood bank: {profile.blood_bank_name}</Text> : null}
          <Text style={styles.line}>{verificationLabel(profile.verification_status)}</Text>
          <Text style={styles.line}>
            Last donation: {profile.last_donation_date ? formatDate(profile.last_donation_date) : "none yet"}
          </Text>
          <Text style={styles.muted}>{user?.email}</Text>
        </View>
      ) : null}

      {profile ? (
        <View style={[styles.card, styles.switchRow]}>
          <View style={styles.switchText}>
            <Text style={styles.name}>Available to donate</Text>
            <Text style={styles.muted}>
              {profile.is_available ? "Hospitals near you can ask for your help." : "You will not be asked for blood."}
            </Text>
          </View>
          <Switch
            accessibilityLabel="Available to donate"
            value={profile.is_available}
            disabled={saving}
            onValueChange={(value) => void toggleAvailability(value)}
            trackColor={{ true: colors.primary }}
          />
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.name}>Make sure you get alerts</Text>
        {ALERT_STEPS.map((step, index) => (
          <Text key={step} style={styles.line}>
            {index + 1}. {step}
          </Text>
        ))}
        <Button label="Open app settings" variant="secondary" onPress={() => void Linking.openSettings()} />
        {push.available ? (
          <Text style={styles.muted}>
            {push.steps.registered.status === "ok"
              ? "This phone is registered for alerts."
              : "This phone is not registered for alerts yet."}
          </Text>
        ) : null}
      </View>

      {__DEV__ ? (
        <View style={styles.card}>
          <Text style={styles.name}>Developer diagnostics</Text>
          <PushPanel />
        </View>
      ) : null}

      <Button label="Log out" variant="secondary" busy={loggingOut} onPress={() => void logOut()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { padding: 16, gap: 14, backgroundColor: colors.background },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  name: { fontSize: 18, fontWeight: "700", color: colors.text },
  line: { fontSize: 15, color: colors.text, lineHeight: 22 },
  muted: { fontSize: 13, color: colors.muted },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  switchText: { flex: 1, gap: 4 },
});
