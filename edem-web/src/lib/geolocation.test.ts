import { describe, expect, test } from "vitest";

import { geolocationMessage } from "./geolocation";

describe("geolocationMessage", () => {
  test.each<[number | "unsupported"]>([[1], [2], [3], ["unsupported"]])(
    "code %p offers typing the coordinates instead",
    (code) => {
      expect(geolocationMessage(code)).toContain("coordinates");
    },
  );

  test("every case has its own message", () => {
    const messages = [1, 2, 3, "unsupported" as const].map(geolocationMessage);
    expect(new Set(messages).size).toBe(4);
  });
});
