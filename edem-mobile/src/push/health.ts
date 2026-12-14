export type NotificationHealth = "checking" | "ok" | "permission_off" | "channel_off";

/** The notification permission matters most: with it off, the channel's state does not. */
export function classifyHealth(
  permissionGranted: boolean,
  channelBlocked: boolean,
): Exclude<NotificationHealth, "checking"> {
  if (!permissionGranted) return "permission_off";
  return channelBlocked ? "channel_off" : "ok";
}

export const HEALTH_WARNINGS = {
  permission_off:
    "Notifications are off, so you will not be alerted to emergencies. Turn them on in your phone's settings.",
  channel_off:
    "Emergency alerts are switched off for this app, so you will not be alerted. " +
    "Turn them on in your phone's notification settings.",
} as const;
