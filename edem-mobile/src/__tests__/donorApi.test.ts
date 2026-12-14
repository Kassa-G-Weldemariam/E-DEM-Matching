import { describe, expect, test } from "@jest/globals";

import { createDonorApi, type DonorAction } from "../api/donor";

function fake() {
  const calls: { path: string; init?: RequestInit }[] = [];
  const client = {
    request: async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return null as T;
    },
  };
  return { calls, api: createDonorApi(client) };
}

describe("donor api", () => {
  test("the list asks for 50 requests", async () => {
    const { calls, api } = fake();
    await api.listRequests();
    expect(calls[0].path).toBe("/donors/requests?page_size=50");
  });

  test("the list can ask for open requests only", async () => {
    const { calls, api } = fake();
    await api.listRequests(true);
    expect(calls[0].path).toBe("/donors/requests?page_size=50&open_only=true");
  });

  test("one request is read by its match id", async () => {
    const { calls, api } = fake();
    await api.getRequest("abc");
    expect(calls[0].path).toBe("/donors/requests/abc");
  });

  test.each<DonorAction>(["accept", "decline", "withdraw"])("%s is a POST to its own address", async (action) => {
    const { calls, api } = fake();
    await api.respond("abc", action);
    expect(calls[0].path).toBe(`/donors/requests/abc/${action}`);
    expect(calls[0].init?.method).toBe("POST");
  });

  test("an id is encoded, so it cannot change the address", async () => {
    const { calls, api } = fake();
    await api.respond("a/b?c", "accept");
    expect(calls[0].path).toBe("/donors/requests/a%2Fb%3Fc/accept");
  });

  test("the profile is read from its own address", async () => {
    const { calls, api } = fake();
    await api.getProfile();
    expect(calls[0].path).toBe("/donors/profile");
  });

  test.each([true, false])("availability %p is sent as a PATCH with a body", async (value) => {
    const { calls, api } = fake();
    await api.setAvailability(value);
    expect(calls[0].path).toBe("/donors/availability");
    expect(calls[0].init?.method).toBe("PATCH");
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({ is_available: value });
  });
});
