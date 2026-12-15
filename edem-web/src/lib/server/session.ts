import {
  ACCESS_COOKIE,
  ACCESS_MAX_AGE,
  ACCESS_PATH,
  REFRESH_COOKIE,
  REFRESH_MAX_AGE,
  REFRESH_PATH,
} from "./config";
import { serializeCookie } from "./cookies";
import type { ServerDeps } from "./deps";

export function accessCookie(token: string, secure: boolean): string {
  return serializeCookie(ACCESS_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: ACCESS_PATH,
    maxAge: ACCESS_MAX_AGE,
  });
}

export function refreshCookie(token: string, secure: boolean): string {
  return serializeCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: REFRESH_PATH,
    maxAge: REFRESH_MAX_AGE,
  });
}

export function clearSessionCookies(secure: boolean): string[] {
  return [
    serializeCookie(ACCESS_COOKIE, "", {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: ACCESS_PATH,
      maxAge: 0,
    }),
    serializeCookie(REFRESH_COOKIE, "", {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: REFRESH_PATH,
      maxAge: 0,
    }),
  ];
}

export type Refreshed = { kind: "ok"; access: string } | { kind: "rejected" } | { kind: "unavailable" };

/**
 * Trades a refresh token for a new access token. "rejected" means the login is really over;
 * "unavailable" means the backend could not be asked, so the session must be left alone.
 */
export async function refreshAccessToken(
  refresh: string,
  deps: Pick<ServerDeps, "fetchImpl" | "apiUrl">,
): Promise<Refreshed> {
  let response: Response;
  try {
    response = await deps.fetchImpl(`${deps.apiUrl}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refresh_token: refresh }),
      cache: "no-store",
    });
  } catch {
    return { kind: "unavailable" };
  }
  if (response.status === 401 || response.status === 403) return { kind: "rejected" };
  if (!response.ok) return { kind: "unavailable" };
  try {
    const body = (await response.json()) as { data?: { access_token?: unknown } };
    const access = body.data?.access_token;
    return typeof access === "string" && access ? { kind: "ok", access } : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}
