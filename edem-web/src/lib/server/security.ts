type HeaderSource = { headers: { get(name: string): string | null } };

/**
 * Requests that change something must come from this site itself. Browsers always send the Origin
 * header on such requests, so a missing or foreign one is refused.
 */
export function sameOrigin(request: HeaderSource): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const SEGMENT = /^[A-Za-z0-9_-]+$/;

/**
 * Only the hospital's own endpoints, "who am I", and the public blood bank list (read only) may be
 * reached through the proxy.
 */
export function isAllowedPath(segments: string[], method = "GET"): boolean {
  if (segments.length === 0 || !segments.every((segment) => SEGMENT.test(segment))) return false;
  if (segments[0] === "hospitals") return true;
  if (segments.length === 2 && segments[0] === "auth" && segments[1] === "me") return true;
  return segments.length === 1 && segments[0] === "blood-banks" && method === "GET";
}
