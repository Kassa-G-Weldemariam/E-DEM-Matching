import { Redirect, Stack } from "expo-router";

import { useAuth } from "../../src/auth/AuthProvider";
import { useProfile } from "../../src/profile/ProfileProvider";
import { PushProvider } from "../../src/push/PushProvider";
import { LoadingScreen } from "../../src/ui/LoadingScreen";
import { RetryScreen } from "../../src/ui/RetryScreen";

export default function AppLayout() {
  const { status } = useAuth();
  const profile = useProfile();
  if (status === "loading") return <LoadingScreen />;
  if (status === "signedOut") return <Redirect href="/login" />;
  if (profile.status === "loading") return <LoadingScreen />;
  if (profile.status === "missing") return <Redirect href="/setup" />;
  if (profile.status === "error") return <RetryScreen message={profile.error} onRetry={() => void profile.refresh()} />;
  return (
    <PushProvider>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="request/[matchId]" options={{ title: "Request" }} />
        <Stack.Screen name="edit-profile" options={{ title: "Edit profile" }} />
      </Stack>
    </PushProvider>
  );
}
