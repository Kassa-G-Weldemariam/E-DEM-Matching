import { describe, expect, test } from "vitest";

import { isAllowedPath, sameOrigin } from "./security";

const from = (headers: Record<string, string>) => ({ headers: new Headers(headers) });

describe("sameOrigin", () => {
  test("an origin that matches the host is accepted", () => {
    expect(sameOrigin(from({ origin: "https://site.test", host: "site.test" }))).toBe(true);
  });

  test("another site is refused", () => {
    expect(sameOrigin(from({ origin: "https://evil.test", host: "site.test" }))).toBe(false);
  });

  test("a missing origin is refused", () => {
    expect(sameOrigin(from({ host: "site.test" }))).toBe(false);
  });

  test("a malformed origin is refused", () => {
    expect(sameOrigin(from({ origin: "not a url", host: "site.test" }))).toBe(false);
  });

  test("the port has to match too", () => {
    expect(sameOrigin(from({ origin: "http://site.test:3000", host: "site.test:4000" }))).toBe(false);
    expect(sameOrigin(from({ origin: "http://site.test:3000", host: "site.test:3000" }))).toBe(true);
  });

  test("the forwarded host is preferred when a proxy sets it", () => {
    expect(
      sameOrigin(
        from({ origin: "https://site.test", host: "internal:3000", "x-forwarded-host": "site.test" }),
      ),
    ).toBe(true);
  });

  test("no host at all is refused", () => {
    expect(sameOrigin(from({ origin: "https://site.test" }))).toBe(false);
  });
});

describe("isAllowedPath", () => {
  test.each([
    [["hospitals", "requests"]],
    [["hospitals", "requests", "8d3c1d4e-8a7b-4c6d-9e0f-1a2b3c4d5e6f", "matches"]],
    [["hospitals", "requests", "8d3c1d4e-8a7b-4c6d-9e0f-1a2b3c4d5e6f", "matches", "m1", "confirm"]],
    [["hospitals", "profile"]],
    [["auth", "me"]],
    [["blood-banks"]],
  ])("%j is allowed", (segments) => {
    expect(isAllowedPath(segments)).toBe(true);
  });

  test.each([
    [[]],
    [["admin", "users"]],
    [["auth", "login"]],
    [["auth"]],
    [["auth", "me", "x"]],
    [["hospitals", ".."]],
    [["hospitals", ""]],
    [["hospitals", "a/b"]],
    [["hospitals", "%2e%2e"]],
    [["hospitals", "a b"]],
  ])("%j is refused", (segments) => {
    expect(isAllowedPath(segments)).toBe(false);
  });

  test("the blood bank list is read-only and has no sub-paths", () => {
    expect(isAllowedPath(["blood-banks"], "GET")).toBe(true);
    expect(isAllowedPath(["blood-banks"], "POST")).toBe(false);
    expect(isAllowedPath(["blood-banks", "profile"])).toBe(false);
  });
});
