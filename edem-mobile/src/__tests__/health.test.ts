import { describe, expect, test } from "@jest/globals";

import { classifyHealth, HEALTH_WARNINGS } from "../push/health";

describe("classifyHealth", () => {
  test("permission granted and the channel open is fine", () => {
    expect(classifyHealth(true, false)).toBe("ok");
  });

  test("no permission is reported first", () => {
    expect(classifyHealth(false, false)).toBe("permission_off");
    expect(classifyHealth(false, true)).toBe("permission_off");
  });

  test("a blocked channel is reported when the permission is granted", () => {
    expect(classifyHealth(true, true)).toBe("channel_off");
  });
});

test("both warnings tell the donor they will not be alerted", () => {
  expect(HEALTH_WARNINGS.permission_off).toContain("not be alerted");
  expect(HEALTH_WARNINGS.channel_off).toContain("not be alerted");
});
