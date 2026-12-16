import { ACCESS_COOKIE, REFRESH_COOKIE } from "./config";
import { parseCookies } from "./cookies";
import type { ServerDeps } from "./deps";
import { problem } from "./http";
import { isAllowedPath, sameOrigin } from "./security";
import { accessCookie, clearSessionCookies, refreshAccessToken } from "./session";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const UNAVAILABLE = "The server cannot be reached right now. Please try again.";

async function callUpstream(
  deps: ServerDeps,
  url: string,
  method: string,
  body: string | null,
  token: string,
): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json", Authorization: `Bearer ${token}` };
  if (body !== null) headers["Content-Type"] = "application/json";
  return deps.fetchImpl(url, { method, headers, body: body ?? undefined, cache: "no-store" });
}

/** Only the content type and the status come through: the backend can never set cookies in the browser. */
async function passThrough(upstream: Response, cookies: string[]): Promise<Response> {
  const text = upstream.status === 204 ? null : await upstream.text();
  const headers = new Headers({
    "content-type": upstream.headers.get("content-type") ?? "application/json",
    "cache-control": "no-store",
  });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(text, { status: upstream.status, headers });
}

/**
 * Forwards a call to the backend with the logged-in person's token. An expired access token is
 * refreshed once, invisibly, and the call is repeated.
 */
export async function handleProxy(request: Request, segments: string[], deps: ServerDeps): Promise<Response> {
  if (!isAllowedPath(segments, request.method)) return problem(404, "NOT_FOUND", "Not found");
  if (!METHODS.has(request.method)) return problem(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  if (request.method !== "GET" && !sameOrigin(request)) {
    return problem(403, "FORBIDDEN", "Requests from other sites are not allowed");
  }

  const cookies = parseCookies(request.headers.get("cookie"));
  let access = cookies[ACCESS_COOKIE] ?? null;
  const refresh = cookies[REFRESH_COOKIE] ?? null;
  if (!access && !refresh) return problem(401, "UNAUTHORIZED", "You are not logged in");

  const url = `${deps.apiUrl}/${segments.map(encodeURIComponent).join("/")}${new URL(request.url).search}`;
  const text = request.method === "GET" ? "" : await request.text();
  const body = text.length > 0 ? text : null;
  const sessionEnded = () =>
    problem(
      401,
      "UNAUTHORIZED",
      "Your session has ended. Please log in again.",
      clearSessionCookies(deps.secure),
    );
  const newCookies: string[] = [];

  try {
    if (!access && refresh) {
      const refreshed = await refreshAccessToken(refresh, deps);
      if (refreshed.kind === "rejected") return sessionEnded();
      if (refreshed.kind === "unavailable") return problem(503, "SERVICE_UNAVAILABLE", UNAVAILABLE);
      access = refreshed.access;
      newCookies.push(accessCookie(access, deps.secure));
    }

    let upstream = await callUpstream(deps, url, request.method, body, access as string);
    if (upstream.status === 401 && refresh) {
      const refreshed = await refreshAccessToken(refresh, deps);
      if (refreshed.kind === "rejected") return sessionEnded();
      if (refreshed.kind === "unavailable") return problem(503, "SERVICE_UNAVAILABLE", UNAVAILABLE);
      newCookies.push(accessCookie(refreshed.access, deps.secure));
      upstream = await callUpstream(deps, url, request.method, body, refreshed.access);
    }
    return await passThrough(upstream, newCookies);
  } catch {
    return problem(503, "SERVICE_UNAVAILABLE", UNAVAILABLE);
  }
}
