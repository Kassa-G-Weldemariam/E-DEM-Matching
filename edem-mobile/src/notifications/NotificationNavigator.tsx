import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";

import { useAuth } from "../auth/AuthProvider";
import { notifyRequestsChanged } from "../requests/events";
import { routeForNotification } from "./routing";

/**
 * Two jobs, no screen:
 *  - a push arriving while the app is open tells the lists to reload;
 *  - tapping a notification (also the one that started the app) opens that request.
 *    The detail screen reloads the request from the server, so an old notification shows the current state.
 */
export function NotificationNavigator() {
  const { status } = useAuth();
  const router = useRouter();
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener(() => notifyRequestsChanged());
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (status !== "signedIn" || !response) return;
    const key = `${response.notification.request.identifier}:${response.actionIdentifier}`;
    if (handled.current === key) return;
    handled.current = key;
    const route = routeForNotification(response.notification.request.content.data);
    if (route) router.push(route);
  }, [status, response, router]);

  return null;
}
