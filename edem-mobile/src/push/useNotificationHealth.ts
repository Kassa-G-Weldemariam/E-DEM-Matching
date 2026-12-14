import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";

import { EMERGENCY_CHANNEL_ID } from "../config";
import { isExpoGo } from "./environment";
import { classifyHealth, type NotificationHealth } from "./health";

/** Whether alerts can reach the donor. Rechecked every time the app comes to the foreground. */
export function useNotificationHealth(): NotificationHealth {
  const [health, setHealth] = useState<NotificationHealth>(() => (isExpoGo ? "ok" : "checking"));

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (isExpoGo) return;
      try {
        const permissions = await Notifications.getPermissionsAsync();
        // "Not asked yet" is not "denied": the registration flow is about to ask.
        const allowed = permissions.granted || permissions.status === Notifications.PermissionStatus.UNDETERMINED;
        let blocked = false;
        if (Platform.OS === "android") {
          const channel = await Notifications.getNotificationChannelAsync(EMERGENCY_CHANNEL_ID);
          blocked = channel !== null && channel.importance === AndroidImportance.NONE;
        }
        if (!cancelled) setHealth(classifyHealth(allowed, blocked));
      } catch {
        // when we cannot tell, do not alarm the donor
        if (!cancelled) setHealth("ok");
      }
    };

    void run();

    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void run();
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);

  return health;
}
