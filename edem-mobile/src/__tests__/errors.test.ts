import { describe, expect, test } from "@jest/globals";

import { ApiError } from "../api/client";
import { errorMessage } from "../requests/errors";

describe("errorMessage", () => {
  test("the server's own message is shown", () => {
    expect(errorMessage(new ApiError(409, "ACCEPTANCE_LIMIT_REACHED", "Enough donors are already on their way"))).toBe(
      "Enough donors are already on their way",
    );
  });

  test("any other error gets a plain message", () => {
    expect(errorMessage(new Error("boom"))).toBe("Something went wrong. Please try again.");
  });

  test("something that is not an error gets the same plain message", () => {
    expect(errorMessage("text")).toBe("Something went wrong. Please try again.");
  });
});
