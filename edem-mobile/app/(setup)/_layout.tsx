import { Redirect, Stack } from "expo-router";

import { useAuth } from "../../src/auth/AuthProvider";
import { useProfile } from "../../src/profile/ProfileProvider";
import { LoadingScreen } from "../../src/ui/LoadingScreen";
import { RetryScreen } from "../../src/ui/RetryScreen";

export default function SetupLayout() {
  const { status } = useAuth();
  const profile = useProfile();
  if (status === "loading" || profile.status === "loading") return <LoadingScreen />;
  if (status === "signedOut") return <Redirect href="/login" />;
  if (profile.status === "error") return <RetryScreen message={profile.error} onRetry={() => void profile.refresh()} />;
  if (profile.status === "ready") return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
