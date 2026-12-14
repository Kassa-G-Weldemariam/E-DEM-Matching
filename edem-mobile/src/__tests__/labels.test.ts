import { describe, expect, test } from "@jest/globals";

import { verificationLabel } from "../profile/labels";

describe("verificationLabel", () => {
  test.each([
    ["verified", "Verified donor"],
    ["suspended", "Suspended"],
    ["unverified", "Not verified yet"],
  ])("%s is shown as %s", (status, expected) => {
    expect(verificationLabel(status)).toBe(expected);
  });
});
