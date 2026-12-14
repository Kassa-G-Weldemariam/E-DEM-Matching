import { useState, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import type { DateParts } from "../forms/validation";
import { Button } from "./components";
import { colors } from "./theme";

export function FormScreen({ children, edges = ["top", "bottom"] }: { children: ReactNode; edges?: Edge[] }) {
  return (
    <SafeAreaView style={styles.flex} edges={edges}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export const Title = ({ children }: { children: ReactNode }) => <Text style={styles.title}>{children}</Text>;
export const Body = ({ children }: { children: ReactNode }) => <Text style={styles.body}>{children}</Text>;

type TextFieldProps = {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  error?: string;
  hint?: string;
  secure?: boolean;
} & Pick<
  TextInputProps,
  | "keyboardType"
  | "autoCapitalize"
  | "autoComplete"
  | "placeholder"
  | "maxLength"
  | "returnKeyType"
  | "onSubmitEditing"
  | "textContentType"
>;

export function TextField({ label, value, onChangeText, error, hint, secure = false, ...input }: TextFieldProps) {
  const [hidden, setHidden] = useState(secure);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputRow, error ? styles.inputError : null]}>
        <TextInput
          accessibilityLabel={label}
          style={styles.input}
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={hidden}
          autoCorrect={false}
          {...input}
        />
        {secure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? "Show password" : "Hide password"}
            onPress={() => setHidden(!hidden)}
          >
            <Text style={styles.toggle}>{hidden ? "Show" : "Hide"}</Text>
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

type DateFieldProps = {
  label: string;
  parts: DateParts;
  onChange: (next: DateParts) => void;
  error?: string;
  hint?: string;
};

export function DateField({ label, parts, onChange, error, hint }: DateFieldProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.dateRow}>
        <DateBox
          name="Day"
          placeholder="DD"
          maxLength={2}
          value={parts.day}
          onChangeText={(day) => onChange({ ...parts, day })}
          error={!!error}
        />
        <DateBox
          name="Month"
          placeholder="MM"
          maxLength={2}
          value={parts.month}
          onChangeText={(month) => onChange({ ...parts, month })}
          error={!!error}
        />
        <DateBox
          name="Year"
          placeholder="YYYY"
          maxLength={4}
          value={parts.year}
          onChangeText={(year) => onChange({ ...parts, year })}
          wide
          error={!!error}
        />
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

function DateBox(props: {
  name: string;
  placeholder: string;
  maxLength: number;
  value: string;
  onChangeText: (text: string) => void;
  error: boolean;
  wide?: boolean;
}) {
  return (
    <TextInput
      accessibilityLabel={props.name}
      style={[styles.dateBox, props.wide ? styles.dateBoxWide : null, props.error ? styles.inputError : null]}
      keyboardType="number-pad"
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      value={props.value}
      onChangeText={props.onChangeText}
    />
  );
}

type ChoiceChipsProps<T extends string> = {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string;
};

export function ChoiceChips<T extends string>({ label, options, value, onChange, error }: ChoiceChipsProps<T>) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.chips}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={option.label}
              onPress={() => onChange(option.value)}
              style={[styles.chip, selected ? styles.chipSelected : null]}
            >
              <Text style={[styles.chipText, selected ? styles.chipTextSelected : null]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

export function StepButtons(props: { onNext: () => void; nextLabel?: string; onBack?: () => void; busy?: boolean }) {
  return (
    <View style={styles.buttons}>
      <Button label={props.nextLabel ?? "Continue"} onPress={props.onNext} busy={props.busy} />
      {props.onBack ? <Button label="Back" variant="secondary" onPress={props.onBack} disabled={props.busy} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  form: { padding: 20, gap: 16, flexGrow: 1 },
  title: { fontSize: 26, fontWeight: "800", color: colors.text },
  body: { fontSize: 15, lineHeight: 22, color: colors.muted },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: "700", color: colors.text },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  input: { flex: 1, fontSize: 16, paddingVertical: 12, color: colors.text },
  inputError: { borderColor: colors.primary },
  toggle: { color: colors.primary, fontWeight: "700", paddingLeft: 8 },
  hint: { fontSize: 13, color: colors.muted },
  error: { fontSize: 13, color: colors.primary },
  dateRow: { flexDirection: "row", gap: 10 },
  dateBox: {
    width: 64,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingVertical: 12,
    textAlign: "center",
    fontSize: 16,
    color: colors.text,
  },
  dateBoxWide: { width: 92 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { borderColor: colors.primary, backgroundColor: "#fde7e5" },
  chipText: { fontSize: 15, color: colors.text, fontWeight: "600" },
  chipTextSelected: { color: colors.primary },
  buttons: { gap: 10, marginTop: 8 },
});
