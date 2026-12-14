import { describe, expect, test } from "@jest/globals";

import { routeForNotification } from "../notifications/routing";

const ID = "3f2c1d4e-8a7b-4c6d-9e0f-1a2b3c4d5e6f";

describe("routeForNotification", () => {
  test.each(["blood_request", "request_closed"])("a %s notification opens the request", (type) => {
    expect(routeForNotification({ type, match_id: ID })).toBe(`/request/${ID}`);
  });

  test("an id in capital letters is accepted", () => {
    expect(routeForNotification({ type: "blood_request", match_id: ID.toUpperCase() })).toBe(
      `/request/${ID.toUpperCase()}`,
    );
  });

  test("other kinds of notification open nothing", () => {
    expect(routeForNotification({ type: "test", match_id: ID })).toBeNull();
  });

  test("a notification without a type opens nothing", () => {
    expect(routeForNotification({ match_id: ID })).toBeNull();
  });

  test.each(["not-a-uuid", "../../etc/passwd", "123", ""])("the id %p is refused", (matchId) => {
    expect(routeForNotification({ type: "blood_request", match_id: matchId })).toBeNull();
  });

  test("a notification without an id opens nothing", () => {
    expect(routeForNotification({ type: "blood_request" })).toBeNull();
  });

  test.each([null, undefined, "text", 42])("data that is %p opens nothing", (data) => {
    expect(routeForNotification(data)).toBeNull();
  });
});
