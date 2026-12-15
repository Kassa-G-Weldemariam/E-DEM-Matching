export const ACCESS_COOKIE = "edem_access";
export const REFRESH_COOKIE = "edem_refresh";
export const ACCESS_MAX_AGE = 30 * 60; // the API's access tokens last 30 minutes
export const REFRESH_MAX_AGE = 7 * 24 * 60 * 60; // and its refresh tokens 7 days
export const ACCESS_PATH = "/";
export const REFRESH_PATH = "/api"; // sent only to our own API routes, never to pages

export function readApiUrl(env: Record<string, string | undefined> = process.env): string {
  const value = env.API_URL?.trim();
  if (!value)
    throw new Error("API_URL is not set. Add it to .env.local, for example API_URL=http://127.0.0.1:8000/v1");
  return value.replace(/\/+$/, "");
}
