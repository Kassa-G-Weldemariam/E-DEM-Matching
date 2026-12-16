import { afterEach, describe, expect, test, vi } from "vitest";

import { ApiProblem, apiFetch, readEnvelope, readFull, errorText } from "./problem";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe("readEnvelope", () => {
  test("the data of a good answer is returned", async () => {
    expect(await readEnvelope(json(200, { success: true, data: { a: 1 } }))).toEqual({ a: 1 });
  });

  test("a good answer without data gives null", async () => {
    expect(await readEnvelope(json(200, { success: true }))).toBeNull();
  });

  test("an error becomes an ApiProblem with its status and code", async () => {
    const body = { success: false, error: { code: "FORBIDDEN", message: "Not yours" } };
    const caught = await readEnvelope(json(403, body)).catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(ApiProblem);
    expect(caught).toMatchObject({ status: 403, code: "FORBIDDEN", message: "Not yours" });
  });

  test("the field messages of a 422 are kept", async () => {
    const body = {
      error: {
        code: "VALIDATION_ERROR",
        message: "x",
        details: [{ field: "units_needed", message: "too big" }],
      },
    };
    const caught = (await readEnvelope(json(422, body)).catch((error: unknown) => error)) as ApiProblem;
    expect(caught.details).toEqual([{ field: "units_needed", message: "too big" }]);
  });

  test("malformed details are skipped", async () => {
    const body = {
      error: {
        code: "X",
        message: "x",
        details: [{ field: "a" }, null, "text", { field: "b", message: "ok" }],
      },
    };
    const caught = (await readEnvelope(json(422, body)).catch((error: unknown) => error)) as ApiProblem;
    expect(caught.details).toEqual([{ field: "b", message: "ok" }]);
  });

  test("an error page that is not JSON still gives a readable error", async () => {
    const caught = await readEnvelope(new Response("<html>", { status: 502 })).catch(
      (error: unknown) => error,
    );
    expect(caught).toMatchObject({ status: 502, code: "HTTP_ERROR" });
  });
});

describe("readFull", () => {
  test("the message comes back with the data", async () => {
    expect(await readFull(json(200, { success: true, data: 1, message: "Donation confirmed" }))).toEqual({
      data: 1,
      message: "Donation confirmed",
    });
  });
});

describe("apiFetch", () => {
  test("it calls our own proxy with the cookies of the page", async () => {
    const fetchMock = vi.fn(async () => json(200, { data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await apiFetch("hospitals/requests?page=1");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/proxy/hospitals/requests?page=1");
    expect(init.credentials).toBe("same-origin");
    expect((init.headers as Record<string, string>).Accept).toBe("application/json");
  });

  test("the JSON content type is set only when there is a body", async () => {
    const fetchMock = vi.fn(async () => json(200, { data: null }));
    vi.stubGlobal("fetch", fetchMock);
    await apiFetch("a");
    await apiFetch("b", { method: "POST", body: "{}" });
    const [, first] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [, second] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect((first.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    expect((second.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  test("no network gives a clear error with status 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("offline"))),
    );
    await expect(apiFetch("hospitals/requests")).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
  });
});

describe("errorText", () => {
  test("an ApiProblem shows its own message", () => {
    expect(errorText(new ApiProblem(409, "X", "Already exists"))).toBe("Already exists");
  });

  test("any other error gets a plain message", () => {
    expect(errorText(new Error("boom"))).toBe("Something went wrong. Please try again.");
  });
});
