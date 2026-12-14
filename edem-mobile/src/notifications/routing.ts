const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_NOTIFICATIONS = new Set(["blood_request", "request_closed"]);

/**
 * Where a tapped notification should open, or null. The data comes from a push, so it is
 * checked: only a real id can become part of a route.
 */
export function routeForNotification(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, match_id: matchId } = data as Record<string, unknown>;
  if (typeof type !== "string" || !REQUEST_NOTIFICATIONS.has(type)) return null;
  if (typeof matchId !== "string" || !UUID.test(matchId)) return null;
  return `/request/${matchId}`;
}
