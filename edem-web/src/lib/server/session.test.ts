import { describe, expect, test } from "vitest";

import { accessCookie, clearSessionCookies, refreshAccessToken, refreshCookie } from "./session";

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function deps(result: Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    if (result instanceof Error) throw result;
    return result;
  }) as typeof fetch;
  return { calls, deps: { fetchImpl, apiUrl: "http://api.test/v1" } };
}

describe("cookies", () => {
  test("the access cookie is httpOnly, lax and lasts 30 minutes", () => {
    expect(accessCookie("tok", false)).toBe("edem_access=tok; Path=/; Max-Age=1800; HttpOnly; SameSite=Lax");
  });

  test("in production the cookies are secure", () => {
    expect(accessCookie("tok", true)).toContain("Secure");
    expect(refreshCookie("tok", true)).toContain("Secure");
  });

  test("the refresh cookie is limited to the API routes and lasts 7 days", () => {
    expect(refreshCookie("tok", false)).toBe(
      "edem_refresh=tok; Path=/api; Max-Age=604800; HttpOnly; SameSite=Lax",
    );
  });

  test("ending the session clears both cookies on their own paths", () => {
    const [access, refresh] = clearSessionCookies(false);
    expect(access).toContain("edem_access=; Path=/; Max-Age=0");
    expect(refresh).toContain("edem_refresh=; Path=/api; Max-Age=0");
  });
});

describe("refreshAccessToken", () => {
  test("a good answer gives the new access token", async () => {
    const { deps: d } = deps(reply(200, { success: true, data: { access_token: "new" } }));
    expect(await refreshAccessToken("old", d)).toEqual({ kind: "ok", access: "new" });
  });

  test("it sends the refresh token to the refresh endpoint", async () => {
    const { calls, deps: d } = deps(reply(200, { data: { access_token: "new" } }));
    await refreshAccessToken("old", d);
    expect(calls[0].url).toBe("http://api.test/v1/auth/refresh");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ refresh_token: "old" });
  });

  test.each([401, 403])("a %s means the login is over", async (status) => {
    const { deps: d } = deps(reply(status, { success: false }));
    expect(await refreshAccessToken("old", d)).toEqual({ kind: "rejected" });
  });

  test("a server error means the backend could not be asked", async () => {
    const { deps: d } = deps(reply(500));
    expect(await refreshAccessToken("old", d)).toEqual({ kind: "unavailable" });
  });

  test("a network failure means the backend could not be asked", async () => {
    const { deps: d } = deps(new Error("offline"));
    expect(await refreshAccessToken("old", d)).toEqual({ kind: "unavailable" });
  });

  test("an answer that is not JSON is treated as unavailable", async () => {
    const { deps: d } = deps(new Response("<html>", { status: 200 }));
    expect(await refreshAccessToken("old", d)).toEqual({ kind: "unavailable" });
  });

  test("an answer without a token is treated as unavailable", async () => {
    const { deps: d } = deps(reply(200, { data: {} }));
    expect(await refreshAccessToken("old", d)).toEqual({ kind: "unavailable" });
  });
});
