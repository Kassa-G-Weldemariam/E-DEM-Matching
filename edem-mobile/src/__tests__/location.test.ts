import { describe, expect, test } from "@jest/globals";

import { locationMessage, needsSettings, type LocationFailure } from "../location/messages";

const REASONS: LocationFailure[] = ["denied", "denied_permanently", "services_off", "unavailable", "not_supported"];

describe("location messages", () => {
  test("every reason has its own readable message", () => {
    const messages = REASONS.map(locationMessage);
    expect(new Set(messages).size).toBe(REASONS.length);
    messages.forEach((message) => expect(message.length).toBeGreaterThan(20));
  });

  test("a permanent refusal points at the settings", () => {
    expect(locationMessage("denied_permanently")).toContain("settings");
  });

  test.each<[LocationFailure, boolean]>([
    ["denied", false],
    ["denied_permanently", true],
    ["services_off", true],
    ["unavailable", false],
    ["not_supported", false],
  ])("the settings are the way forward for %s: %s", (reason, expected) => {
    expect(needsSettings(reason)).toBe(expected);
  });
});
