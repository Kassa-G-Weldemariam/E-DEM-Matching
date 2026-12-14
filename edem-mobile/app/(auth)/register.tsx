import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";

import { ApiError } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { useAuth } from "../../src/auth/AuthProvider";
import {
  normalizeEmail,
  normalizePhone,
  validateRegistration,
  type Errors,
  type RegistrationValues,
} from "../../src/forms/validation";
import { errorMessage } from "../../src/requests/errors";
import { Banner, Button } from "../../src/ui/components";
import { Body, FormScreen, TextField, Title } from "../../src/ui/forms";
import { colors } from "../../src/ui/theme";

export default function RegisterScreen() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [values, setValues] = useState<RegistrationValues>({ email: "", phone: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<Errors<keyof RegistrationValues>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (key: keyof RegistrationValues) => (text: string) =>
    setValues((previous) => ({ ...previous, [key]: text }));

  async function submit() {
    const found = validateRegistration(values);
    setErrors(found);
    setFormError("");
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    const email = normalizeEmail(values.email);
    let created = false;
    try {
      await api.register({ email, phone: normalizePhone(values.phone), password: values.password });
      created = true;
      await signIn(email, values.password); // the layouts then move to the profile setup
    } catch (caught) {
      if (created) {
        setFormError(
          "Your account was created, but we could not log you in. Please log in with your email and password.",
        );
      } else if (caught instanceof ApiError && caught.code === "EMAIL_ALREADY_REGISTERED") {
        setErrors({ email: "An account with this email already exists. Log in instead." });
      } else if (caught instanceof ApiError && caught.status === 422) {
        const mapped: Errors<keyof RegistrationValues> = {};
        for (const { field, message } of caught.details) {
          if ((field === "email" || field === "phone" || field === "password") && !mapped[field])
            mapped[field] = message;
        }
        if (Object.keys(mapped).length > 0) setErrors(mapped);
        else setFormError(errorMessage(caught));
      } else {
        setFormError(errorMessage(caught));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormScreen>
      <Title>Create your account</Title>
      <Body>
        Donors save lives. Create an account, tell us a little about you, and we will alert you when someone near you
        needs your blood.
      </Body>
      <TextField
        label="Email"
        value={values.email}
        onChangeText={set("email")}
        error={errors.email}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
      />
      <TextField
        label="Phone number"
        value={values.phone}
        onChangeText={set("phone")}
        error={errors.phone}
        keyboardType="phone-pad"
        autoComplete="tel"
        placeholder="+251911234567"
        hint="Hospitals use it to reach you when you have agreed to donate."
      />
      <TextField
        label="Password"
        value={values.password}
        onChangeText={set("password")}
        error={errors.password}
        secure
        hint="At least 8 characters."
      />
      <TextField
        label="Repeat password"
        value={values.confirm}
        onChangeText={set("confirm")}
        error={errors.confirm}
        secure
      />
      {formError ? <Banner tone="error" text={formError} /> : null}
      <Button label="Create account" onPress={() => void submit()} busy={busy} />
      <Pressable accessibilityRole="link" onPress={() => router.replace("/login")}>
        <Text style={styles.link}>I already have an account</Text>
      </Pressable>
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  link: { color: colors.primary, fontWeight: "700", textAlign: "center", paddingVertical: 8 },
});
