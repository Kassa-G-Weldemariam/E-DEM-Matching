import { describe, expect, test } from "vitest";

import type { ServerDeps } from "./deps";
import { handleProxy } from "./proxy";

const API = "http://api.test/v1";

type Call = { url: string; init: RequestInit };

function scripted(replies: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    const reply = replies.shift();
    if (!reply) throw new Error(`unexpected request to ${String(input)}`);
    if (reply instanceof Error) throw reply;
    return reply;
  }) as typeof fetch;
  return { calls, deps: { fetchImpl, apiUrl: API, secure: false } satisfies ServerDeps };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (data: unknown) => json(200, { success: true, data });

function req(path: string, init: RequestInit & { cookie?: string; origin?: string } = {}): Request {
  const { cookie, origin, headers, ...rest } = init;
  const merged = new Headers(headers);
  merged.set("x-forwarded-host", "site.test");
  if (cookie) merged.set("cookie", cookie);
  if (origin) merged.set("origin", origin);
  return new Request(`http://site.test${path}`, { ...rest, headers: merged });
}

const LOGGED_IN = "edem_access=access-1; edem_refresh=refresh-1";
const SAME = "http://site.test";
const bearer = (call: Call) => (call.init.headers as Record<string, string>).Authorization;

describe("who may call", () => {
  test("a visitor without cookies gets 401 and the backend is not called", async () => {
    const { calls, deps } = scripted([]);
    const response = await handleProxy(req("/api/proxy/hospitals/requests"), ["hospitals", "requests"], deps);
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  test("a path outside the allowlist is not found and the backend is not called", async () => {
    const { calls, deps } = scripted([]);
    const response = await handleProxy(req("/x", { cookie: LOGGED_IN }), ["admin", "users"], deps);
    expect(response.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  test("a method that is not allowed gets 405", async () => {
    const { deps } = scripted([]);
    const response = await handleProxy(
      req("/x", { method: "OPTIONS", cookie: LOGGED_IN }),
      ["hospitals", "requests"],
      deps,
    );
    expect(response.status).toBe(405);
  });

  test("a change without an origin is refused and the backend is not called", async () => {
    const { calls, deps } = scripted([]);
    const response = await handleProxy(
      req("/x", { method: "POST", cookie: LOGGED_IN, body: "{}" }),
      ["hospitals", "requests"],
      deps,
    );
    expect(response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  test("a change from another site is refused", async () => {
    const { deps } = scripted([]);
    const response = await handleProxy(
      req("/x", { method: "POST", cookie: LOGGED_IN, origin: "http://evil.test", body: "{}" }),
      ["hospitals", "requests"],
      deps,
    );
    expect(response.status).toBe(403);
  });

  test("reading needs no origin", async () => {
    const { deps } = scripted([ok([])]);
    const response = await handleProxy(req("/x", { cookie: LOGGED_IN }), ["hospitals", "requests"], deps);
    expect(response.status).toBe(200);
  });

  test("a logged-in hospital can read the public blood bank list", async () => {
    const { calls, deps } = scripted([ok({ items: [] })]);
    const response = await handleProxy(
      req("/x?lat=9.03&lng=38.74&page_size=100", { cookie: LOGGED_IN }),
      ["blood-banks"],
      deps,
    );
    expect(response.status).toBe(200);
    expect(calls[0].url).toBe(`${API}/blood-banks?lat=9.03&lng=38.74&page_size=100`);
  });

  test("blood banks cannot be changed through the proxy", async () => {
    const { calls, deps } = scripted([]);
    const response = await handleProxy(
      req("/x", { method: "POST", cookie: LOGGED_IN, origin: SAME, body: "{}" }),
      ["blood-banks"],
      deps,
    );
    expect(response.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe("forwarding", () => {
  test("a read is forwarded with the bearer token and the query string", async () => {
    const { calls, deps } = scripted([ok({ items: [] })]);
    const response = await handleProxy(
      req("/x?page=2&status=fulfilled", { cookie: LOGGED_IN }),
      ["hospitals", "requests"],
      deps,
    );
    expect(calls[0].url).toBe(`${API}/hospitals/requests?page=2&status=fulfilled`);
    expect(bearer(calls[0])).toBe("Bearer access-1");
    expect(calls[0].init.method).toBe("GET");
    expect(await response.json()).toEqual({ success: true, data: { items: [] } });
  });

  test("path segments are encoded", async () => {
    const { calls, deps } = scripted([ok(null)]);
    await handleProxy(req("/x", { cookie: LOGGED_IN }), ["hospitals", "requests", "a-b_c"], deps);
    expect(calls[0].url).toBe(`${API}/hospitals/requests/a-b_c`);
  });

  test("a POST forwards the JSON body", async () => {
    const { calls, deps } = scripted([json(201, { success: true, data: { id: "r1" } })]);
    const response = await handleProxy(
      req("/x", { method: "POST", cookie: LOGGED_IN, origin: SAME, body: '{"units_needed":2}' }),
      ["hospitals", "requests"],
      deps,
    );
    expect(response.status).toBe(201);
    expect(calls[0].init.body).toBe('{"units_needed":2}');
    expect((calls[0].init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  test.each(["PUT", "PATCH", "DELETE"])("%s is forwarded", async (method) => {
    const { calls, deps } = scripted([ok(null)]);
    await handleProxy(
      req("/x", { method, cookie: LOGGED_IN, origin: SAME, body: "{}" }),
      ["hospitals", "profile"],
      deps,
    );
    expect(calls[0].init.method).toBe(method);
  });

  test("the backend's error status and message come through", async () => {
    const { deps } = scripted([
      json(422, { success: false, error: { code: "VALIDATION_ERROR", message: "bad" } }),
    ]);
    const response = await handleProxy(req("/x", { cookie: LOGGED_IN }), ["hospitals", "requests"], deps);
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
  });

  test("the backend cannot set cookies, and the answer is never cached", async () => {
    const upstream = new Response("{}", {
      status: 200,
      headers: { "set-cookie": "evil=1", "content-type": "application/json" },
    });
    const { deps } = scripted([upstream]);
    const response = await handleProxy(req("/x", { cookie: LOGGED_IN }), ["hospitals", "requests"], deps);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("an unreachable backend gives 503 and keeps the session", async () => {
    const { deps } = scripted([new Error("offline")]);
    const response = await handleProxy(req("/x", { cookie: LOGGED_IN }), ["hospitals", "requests"], deps);
    expect(response.status).toBe(503);
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe("expired logins", () => {
  test("an expired access token is refreshed once and the call repeated with the same body", async () => {
    const { calls, deps } = scripted([
      json(401, { success: false }),
      ok({ access_token: "access-2" }),
      json(201, { success: true, data: { id: "r1" } }),
    ]);
    const response = await handleProxy(
      req("/x", { method: "POST", cookie: LOGGED_IN, origin: SAME, body: '{"a":1}' }),
      ["hospitals", "requests"],
      deps,
    );
    expect(response.status).toBe(201);
    expect(calls.map((call) => call.url)).toEqual([
      `${API}/hospitals/requests`,
      `${API}/auth/refresh`,
      `${API}/hospitals/requests`,
    ]);
    expect(bearer(calls[2])).toBe("Bearer access-2");
    expect(calls[2].init.body).toBe('{"a":1}');
    expect(response.headers.getSetCookie()[0]).toContain("edem_access=access-2");
  });

  test("a rejected refresh token ends the session and clears the cookies", async () => {
    const { deps } = scripted([json(401, {}), json(401, {})]);
    const response = await handleProxy(req("/x", { cookie: LOGGED_IN }), ["hospitals", "requests"], deps);
    expect(response.status).toBe(401);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies.every((cookie) => cookie.includes("Max-Age=0"))).toBe(true);
  });

  test("when the backend cannot be asked to refresh, the session is kept", async () => {
    const { deps } = scripted([json(401, {}), new Error("offline")]);
    const response = await handleProxy(req("/x", { cookie: LOGGED_IN }), ["hospitals", "requests"], deps);
    expect(response.status).toBe(503);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  test("with only a refresh cookie, the token is refreshed first", async () => {
    const { calls, deps } = scripted([ok({ access_token: "access-9" }), ok([])]);
    const response = await handleProxy(
      req("/x", { cookie: "edem_refresh=refresh-1" }),
      ["hospitals", "requests"],
      deps,
    );
    expect(response.status).toBe(200);
    expect(calls[0].url).toBe(`${API}/auth/refresh`);
    expect(bearer(calls[1])).toBe("Bearer access-9");
  });

  test("without a refresh cookie a 401 is passed on and nothing is refreshed", async () => {
    const { calls, deps } = scripted([
      json(401, { success: false, error: { code: "UNAUTHORIZED", message: "Token has expired" } }),
    ]);
    const response = await handleProxy(
      req("/x", { cookie: "edem_access=access-1" }),
      ["hospitals", "requests"],
      deps,
    );
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(1);
  });

  test("the call is repeated only once", async () => {
    const { calls, deps } = scripted([
      json(401, {}),
      ok({ access_token: "access-2" }),
      json(401, { success: false }),
    ]);
    const response = await handleProxy(req("/x", { cookie: LOGGED_IN }), ["hospitals", "requests"], deps);
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(3);
  });
});
