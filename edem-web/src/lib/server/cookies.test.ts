import { describe, expect, test } from "vitest";

import { parseCookies, serializeCookie } from "./cookies";

describe("parseCookies", () => {
  test("no header gives nothing", () => {
    expect(parseCookies(null)).toEqual({});
    expect(parseCookies("")).toEqual({});
  });

  test("several cookies are read", () => {
    expect(parseCookies("a=1; b=2")).toEqual({ a: "1", b: "2" });
  });

  test("spaces are trimmed", () => {
    expect(parseCookies("  a = 1 ;b=2")).toEqual({ a: "1", b: "2" });
  });

  test("percent-encoding is decoded", () => {
    expect(parseCookies("a=x%20y%3Bz")).toEqual({ a: "x y;z" });
  });

  test("a malformed encoding is kept as it is", () => {
    expect(parseCookies("a=%E0%A4%A")).toEqual({ a: "%E0%A4%A" });
  });

  test("the first of two cookies with the same name wins", () => {
    expect(parseCookies("a=1; a=2")).toEqual({ a: "1" });
  });

  test("parts without an equals sign are ignored", () => {
    expect(parseCookies("junk; a=1")).toEqual({ a: "1" });
  });

  test("a cookie called __proto__ is ignored", () => {
    expect(Object.keys(parseCookies("__proto__=x; a=1"))).toEqual(["a"]);
  });
});

describe("serializeCookie", () => {
  test("a plain cookie gets a path", () => {
    expect(serializeCookie("a", "b")).toBe("a=b; Path=/");
  });

  test("all the options are written", () => {
    expect(
      serializeCookie("a", "b", { path: "/api", maxAge: 60, httpOnly: true, secure: true, sameSite: "lax" }),
    ).toBe("a=b; Path=/api; Max-Age=60; HttpOnly; Secure; SameSite=Lax");
  });

  test("special characters are encoded", () => {
    expect(serializeCookie("a", "x y;z=")).toBe("a=x%20y%3Bz%3D; Path=/");
  });

  test("a max age of zero is written", () => {
    expect(serializeCookie("a", "", { maxAge: 0 })).toContain("Max-Age=0");
  });

  test("the same-site value is capitalised", () => {
    expect(serializeCookie("a", "b", { sameSite: "strict" })).toContain("SameSite=Strict");
  });

  test("a cookie can be read back after being written", () => {
    const written = serializeCookie("token", "a.b-c_d", { httpOnly: true });
    expect(parseCookies(written.split(";")[0])).toEqual({ token: "a.b-c_d" });
  });
});
