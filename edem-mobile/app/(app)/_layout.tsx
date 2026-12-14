import { Redirect, Stack } from "expo-router";

import { useAuth } from "../../src/auth/AuthProvider";
import { PushProvider } from "../../src/push/PushProvider";
import { LoadingScreen } from "../../src/ui/LoadingScreen";

export default function AppLayout() {
  const { status } = useAuth();
  if (status === "loading") return <LoadingScreen />;
  if (status === "signedOut") return <Redirect href="/login" />;
  return (
    <PushProvider>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="request/[matchId]" options={{ title: "Request" }} />
      </Stack>
    </PushProvider>
  );
}
