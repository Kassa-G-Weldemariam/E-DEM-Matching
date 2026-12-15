import { describe, expect, test } from "vitest";

import type { ServerDeps } from "./deps";
import { handleLogin, handleLogout } from "./login";

const API = "http://api.test/v1";

function scripted(reply: Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    if (reply instanceof Error) throw reply;
    return reply;
  }) as typeof fetch;
  return { calls, deps: { fetchImpl, apiUrl: API, secure: false } satisfies ServerDeps };
}

const login = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const HOSPITAL = {
  access_token: "access-secret",
  refresh_token: "refresh-secret",
  user: { id: "u1", email: "h@x.org", role: "hospital" },
};

function post(body: unknown, headers: Record<string, string> = { origin: "http://site.test" }): Request {
  return new Request("http://site.test/api/auth/login", {
    method: "POST",
    headers: { "x-forwarded-host": "site.test", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("handleLogin", () => {
  test("a hospital is logged in and gets two httpOnly cookies", async () => {
    const { calls, deps } = scripted(login(HOSPITAL));
    const response = await handleLogin(post({ email: " h@x.org ", password: "pw" }), deps);
    expect(response.status).toBe(200);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies.every((cookie) => cookie.includes("HttpOnly") && cookie.includes("SameSite=Lax"))).toBe(
      true,
    );
    expect(cookies[0]).toContain("edem_access=access-secret");
    expect(cookies[1]).toContain("edem_refresh=refresh-secret");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ email: "h@x.org", password: "pw" });
  });

  test("the browser never gets a token back", async () => {
    const { deps } = scripted(login(HOSPITAL));
    const text = await (await handleLogin(post({ email: "h@x.org", password: "pw" }), deps)).text();
    expect(text).not.toContain("access-secret");
    expect(text).not.toContain("refresh-secret");
    expect(JSON.parse(text).data.user).toEqual({ id: "u1", email: "h@x.org", role: "hospital" });
  });

  test("a wrong password gives the backend's own message and no cookies", async () => {
    const failure = new Response(
      JSON.stringify({
        success: false,
        error: { code: "UNAUTHORIZED", message: "Invalid email or password" },
      }),
      {
        status: 401,
      },
    );
    const { deps } = scripted(failure);
    const response = await handleLogin(post({ email: "h@x.org", password: "bad" }), deps);
    expect(response.status).toBe(401);
    expect((await response.json()).error.message).toBe("Invalid email or password");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  test.each(["donor", "blood_bank", "admin"])("a %s is refused for now and gets no cookies", async (role) => {
    const { deps } = scripted(login({ ...HOSPITAL, user: { ...HOSPITAL.user, role } }));
    const response = await handleLogin(post({ email: "x@x.org", password: "pw" }), deps);
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  test("a request from another site is refused and the backend is not called", async () => {
    const { calls, deps } = scripted(login(HOSPITAL));
    const response = await handleLogin(
      post({ email: "h@x.org", password: "pw" }, { origin: "http://evil.test" }),
      deps,
    );
    expect(response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  test("a body that is not JSON is refused", async () => {
    const { deps } = scripted(login(HOSPITAL));
    expect((await handleLogin(post("not json"), deps)).status).toBe(400);
  });

  test("a missing password is refused", async () => {
    const { calls, deps } = scripted(login(HOSPITAL));
    expect((await handleLogin(post({ email: "h@x.org" }), deps)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  test("an unreachable backend gives 503", async () => {
    const { deps } = scripted(new Error("offline"));
    expect((await handleLogin(post({ email: "h@x.org", password: "pw" }), deps)).status).toBe(503);
  });

  test("an unexpected answer from the backend gives 502", async () => {
    const { deps } = scripted(login({ nothing: true }));
    expect((await handleLogin(post({ email: "h@x.org", password: "pw" }), deps)).status).toBe(502);
  });
});

describe("handleLogout", () => {
  test("it clears both cookies", async () => {
    const { deps } = scripted(login(HOSPITAL));
    const response = await handleLogout(post({}), deps);
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().every((cookie) => cookie.includes("Max-Age=0"))).toBe(true);
  });

  test("a request from another site is refused", async () => {
    const { deps } = scripted(login(HOSPITAL));
    expect((await handleLogout(post({}, { origin: "http://evil.test" }), deps)).status).toBe(403);
  });
});
