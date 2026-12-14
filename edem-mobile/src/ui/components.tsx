import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import type { Tone } from "../requests/status";
import { colors } from "./theme";

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary";
  disabled?: boolean;
  busy?: boolean;
};

export function Button({ label, onPress, variant = "primary", disabled = false, busy = false }: ButtonProps) {
  const inactive = disabled || busy;
  const primary = variant === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={[styles.button, primary ? styles.primary : styles.secondary, inactive && styles.inactive]}
    >
      {busy ? (
        <ActivityIndicator color={primary ? colors.surface : colors.primary} />
      ) : (
        <Text style={[styles.buttonText, !primary && styles.secondaryText]}>{label}</Text>
      )}
    </Pressable>
  );
}

const CHIP_COLORS: Record<Tone, { background: string; text: string }> = {
  action: { background: "#fde7e5", text: colors.primary },
  progress: { background: "#e3f0ff", text: colors.blue },
  done: { background: "#e2f4e8", text: colors.green },
  muted: { background: "#eeeeee", text: colors.muted },
};

export function Chip({ label, tone }: { label: string; tone: Tone }) {
  const palette = CHIP_COLORS[tone];
  return (
    <View style={[styles.chip, { backgroundColor: palette.background }]}>
      <Text style={[styles.chipText, { color: palette.text }]}>{label}</Text>
    </View>
  );
}

const BANNER_COLORS = {
  warning: { background: "#fff4e0", text: colors.amber },
  error: { background: "#fde7e5", text: colors.primary },
  info: { background: "#e3f0ff", text: colors.blue },
};

type BannerProps = {
  tone: keyof typeof BANNER_COLORS;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
};

export function Banner({ tone, text, actionLabel, onAction }: BannerProps) {
  const palette = BANNER_COLORS[tone];
  return (
    <View style={[styles.banner, { backgroundColor: palette.background }]}>
      <Text style={[styles.bannerText, { color: palette.text }]}>{text}</Text>
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction}>
          <Text style={[styles.bannerAction, { color: palette.text }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { borderRadius: 10, paddingVertical: 14, paddingHorizontal: 16, alignItems: "center", minHeight: 50 },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.primary },
  inactive: { opacity: 0.55 },
  buttonText: { color: colors.surface, fontSize: 16, fontWeight: "700" },
  secondaryText: { color: colors.primary },
  chip: { alignSelf: "flex-start", borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
  chipText: { fontSize: 12, fontWeight: "700" },
  banner: { borderRadius: 10, padding: 12, gap: 6 },
  bannerText: { fontSize: 14, lineHeight: 20 },
  bannerAction: { fontSize: 14, fontWeight: "700", textDecorationLine: "underline" },
});
