import { describe, expect, test } from "vitest";

import type { ServerDeps } from "./deps";
import { handleRegister } from "./register";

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
const created = () => json(201, { success: true, data: { id: "u1", email: "h@x.org", role: "hospital" } });
const loggedIn = () =>
  json(200, {
    success: true,
    data: {
      access_token: "access-secret",
      refresh_token: "refresh-secret",
      user: { id: "u1", email: "h@x.org", role: "hospital" },
    },
  });

function post(body: unknown, headers: Record<string, string> = { origin: "http://site.test" }): Request {
  return new Request("http://site.test/api/auth/register", {
    method: "POST",
    headers: { "x-forwarded-host": "site.test", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const CREDENTIALS = { email: "h@x.org", password: "long-enough-9" };

describe("handleRegister", () => {
  test("it registers a hospital, logs it in and sets two httpOnly cookies", async () => {
    const { calls, deps } = scripted([created(), loggedIn()]);
    const response = await handleRegister(post(CREDENTIALS), deps);
    expect(response.status).toBe(200);
    expect(calls.map((call) => call.url)).toEqual([`${API}/auth/register`, `${API}/auth/login`]);
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ ...CREDENTIALS, role: "hospital" });
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies.every((cookie) => cookie.includes("HttpOnly"))).toBe(true);
  });

  test("the browser never gets a token back", async () => {
    const { deps } = scripted([created(), loggedIn()]);
    const text = await (await handleRegister(post(CREDENTIALS), deps)).text();
    expect(text).not.toContain("access-secret");
    expect(text).not.toContain("refresh-secret");
  });

  test("a role sent by the browser is ignored", async () => {
    const { calls, deps } = scripted([created(), loggedIn()]);
    await handleRegister(post({ ...CREDENTIALS, role: "admin" }), deps);
    expect(JSON.parse(calls[0].init.body as string).role).toBe("hospital");
  });

  test("the email is trimmed", async () => {
    const { calls, deps } = scripted([created(), loggedIn()]);
    await handleRegister(post({ email: "  h@x.org ", password: "long-enough-9" }), deps);
    expect(JSON.parse(calls[0].init.body as string).email).toBe("h@x.org");
  });

  test("a duplicate email gets the backend's answer and no login is attempted", async () => {
    const { calls, deps } = scripted([
      json(409, { success: false, error: { code: "EMAIL_ALREADY_REGISTERED", message: "taken" } }),
    ]);
    const response = await handleRegister(post(CREDENTIALS), deps);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("EMAIL_ALREADY_REGISTERED");
    expect(calls).toHaveLength(1);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  test("the field messages of a 422 come through", async () => {
    const body = {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "x",
        details: [{ field: "password", message: "too short" }],
      },
    };
    const { deps } = scripted([json(422, body)]);
    const response = await handleRegister(post(CREDENTIALS), deps);
    expect(response.status).toBe(422);
    expect((await response.json()).error.details).toEqual([{ field: "password", message: "too short" }]);
  });

  test("a request from another site is refused and the backend is not called", async () => {
    const { calls, deps } = scripted([]);
    const response = await handleRegister(post(CREDENTIALS, { origin: "http://evil.test" }), deps);
    expect(response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  test("a body that is not JSON is refused", async () => {
    const { deps } = scripted([]);
    expect((await handleRegister(post("not json"), deps)).status).toBe(400);
  });

  test("a missing password is refused", async () => {
    const { calls, deps } = scripted([]);
    expect((await handleRegister(post({ email: "h@x.org" }), deps)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  test("an unreachable backend gives 503", async () => {
    const { deps } = scripted([new Error("offline")]);
    expect((await handleRegister(post(CREDENTIALS), deps)).status).toBe(503);
  });

  test("an account that was created but could not be logged in says so, without cookies", async () => {
    const { deps } = scripted([created(), new Error("offline")]);
    const response = await handleRegister(post(CREDENTIALS), deps);
    expect(response.status).toBe(503);
    expect((await response.json()).error.message).toContain("account was created");
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});
