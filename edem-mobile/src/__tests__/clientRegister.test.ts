import { describe, expect, test } from "@jest/globals";

import { ApiClient, ApiError, type Session, type SessionStore } from "../api/client";

class EmptyStore implements SessionStore {
  async load(): Promise<Session | null> {
    return null;
  }
  async save(): Promise<void> {}
  async clear(): Promise<void> {}
}

type Call = { url: string; init?: RequestInit };

function clientReplying(status: number, body: unknown) {
  const calls: Call[] = [];
  const impl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
  };
  return { calls, client: new ApiClient("http://api/v1", new EmptyStore(), impl) };
}

const INPUT = { email: "d@x.org", phone: "+251911234567", password: "long-enough-9" };
const failure = (status: number, code: string, details?: unknown) => ({
  status,
  body: { success: false, error: { code, message: "message", ...(details === undefined ? {} : { details }) } },
});

async function failureOf(status: number, code: string, details?: unknown): Promise<ApiError> {
  const { body } = failure(status, code, details);
  const { client } = clientReplying(status, body);
  return client.register(INPUT).then(
    () => {
      throw new Error("expected a failure");
    },
    (error: unknown) => error as ApiError,
  );
}

describe("register", () => {
  test("it posts the donor role and needs no login", async () => {
    const { calls, client } = clientReplying(201, { success: true, data: { id: "1", email: "d@x.org" } });
    await client.register(INPUT);
    expect(calls[0].url).toBe("http://api/v1/auth/register");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({ ...INPUT, role: "donor" });
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  test("it returns the new user", async () => {
    const { client } = clientReplying(201, { success: true, data: { id: "1", email: "d@x.org", role: "donor" } });
    expect(await client.register(INPUT)).toMatchObject({ id: "1", role: "donor" });
  });

  test("a duplicate email is reported with its code", async () => {
    const error = await failureOf(409, "EMAIL_ALREADY_REGISTERED");
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: "EMAIL_ALREADY_REGISTERED" });
  });

  test("the field messages of a 422 are kept", async () => {
    const error = await failureOf(422, "VALIDATION_ERROR", [
      { field: "email", message: "bad email" },
      { field: "phone", message: "bad phone" },
    ]);
    expect(error.details).toEqual([
      { field: "email", message: "bad email" },
      { field: "phone", message: "bad phone" },
    ]);
  });

  test("details that are not a list are ignored", async () => {
    expect((await failureOf(422, "VALIDATION_ERROR", "oops")).details).toEqual([]);
  });

  test("malformed detail entries are skipped", async () => {
    const error = await failureOf(422, "VALIDATION_ERROR", [
      { field: "x" },
      null,
      "text",
      { field: "phone", message: "ok" },
    ]);
    expect(error.details).toEqual([{ field: "phone", message: "ok" }]);
  });
});
