import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { ApiError } from "../../src/api/client";
import { donorApi } from "../../src/api/instance";
import { splitIsoDate } from "../../src/forms/validation";
import { useProfile } from "../../src/profile/ProfileProvider";
import { errorMessage } from "../../src/requests/errors";
import { formatDate } from "../../src/requests/status";
import { buildUpdateInput, serverFieldErrors, type DraftErrors } from "../../src/setup/payload";
import { LocationPicker } from "../../src/setup/LocationPicker";
import { Banner, Button } from "../../src/ui/components";
import { Body, DateField, FormScreen, TextField } from "../../src/ui/forms";
import { colors } from "../../src/ui/theme";

const today = () => new Date().toISOString().slice(0, 10);

export default function EditProfileScreen() {
  const router = useRouter();
  const { profile, refresh } = useProfile();
  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [weight, setWeight] = useState(profile ? String(profile.weight_kg) : "");
  const [last, setLast] = useState(() => splitIsoDate(profile?.last_donation_date ?? null));
  const [coordinates, setCoordinates] = useState({
    latitude: profile?.latitude ?? 0,
    longitude: profile?.longitude ?? 0,
  });
  const [errors, setErrors] = useState<DraftErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!profile) return null;

  async function save() {
    if (!profile) return;
    const built = buildUpdateInput(
      profile,
      { fullName, weight, lastDay: last.day, lastMonth: last.month, lastYear: last.year, ...coordinates },
      today(),
    );
    setFormError(null);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await donorApi.updateProfile(built.input);
      await refresh();
      router.back();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 422) {
        const mapped = serverFieldErrors(caught.details);
        if (Object.keys(mapped).length > 0) {
          setErrors(mapped);
          return;
        }
      }
      setFormError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormScreen edges={["bottom"]}>
      <TextField
        label="Full name"
        value={fullName}
        onChangeText={setFullName}
        error={errors.fullName}
        autoCapitalize="words"
      />
      <TextField
        label="Weight (kg)"
        value={weight}
        onChangeText={setWeight}
        error={errors.weight}
        keyboardType="decimal-pad"
      />
      <DateField
        label="Last donation (optional)"
        parts={last}
        onChange={setLast}
        error={errors.lastDonation}
        hint="Record a donation you made elsewhere, so you are not asked too soon. It cannot be moved earlier than the date already recorded."
      />
      <View style={{ gap: 6 }}>
        <Text style={styles.label}>Location</Text>
        <LocationPicker
          latitude={coordinates.latitude}
          longitude={coordinates.longitude}
          onPicked={(latitude, longitude) => setCoordinates({ latitude, longitude })}
          error={errors.location}
          label="Update my location"
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>These cannot be changed in the app</Text>
        <Text style={styles.line}>Blood type: {profile.blood_type}</Text>
        <Text style={styles.line}>Gender: {profile.gender === "male" ? "Male" : "Female"}</Text>
        <Text style={styles.line}>Date of birth: {formatDate(profile.date_of_birth)}</Text>
        <Body>If one of these is wrong, please tell your blood bank.</Body>
      </View>

      {formError ? <Banner tone="error" text={formError} /> : null}
      <Button label="Save changes" onPress={() => void save()} busy={busy} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: "700", color: colors.text },
  line: { fontSize: 15, color: colors.text },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
