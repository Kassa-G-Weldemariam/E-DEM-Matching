import { describe, expect, test } from "@jest/globals";

import { mapsUrl, phoneUrl } from "../requests/links";

describe("phoneUrl", () => {
  test("spaces and dashes are removed and the plus is kept", () => {
    expect(phoneUrl("+251 11-123 4568")).toBe("tel:+251111234568");
  });

  test("letters and other characters are dropped", () => {
    expect(phoneUrl("call 0111234568!")).toBe("tel:0111234568");
  });
});

describe("mapsUrl", () => {
  const hospital = {
    name: "St. Paul's (Main)",
    address: "x",
    city: "y",
    latitude: 9.03,
    longitude: 38.74,
    contact_phone: "z",
  };

  test("it points at the hospital's coordinates", () => {
    expect(mapsUrl(hospital)).toContain("geo:9.03,38.74?q=9.03,38.74");
  });

  test("the name is encoded so it cannot break the link", () => {
    expect(mapsUrl(hospital)).toContain("(St.%20Paul's%20(Main))");
  });
});
