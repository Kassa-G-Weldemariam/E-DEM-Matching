import { StyleSheet, Text, View } from "react-native";

import { Button } from "./components";
import { colors } from "./theme";

export function RetryScreen({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <View style={styles.center}>
      <Text style={styles.message}>{message ?? "Something went wrong."}</Text>
      <Button label="Try again" onPress={onRetry} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 16,
    backgroundColor: colors.background,
  },
  message: { fontSize: 15, color: colors.muted, textAlign: "center", lineHeight: 22 },
});
