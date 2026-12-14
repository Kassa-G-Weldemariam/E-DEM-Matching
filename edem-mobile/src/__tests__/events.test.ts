import { describe, expect, test } from "@jest/globals";

import { notifyRequestsChanged, onRequestsChanged } from "../requests/events";

describe("requests events", () => {
  test("a listener hears every change", () => {
    let heard = 0;
    const stop = onRequestsChanged(() => {
      heard += 1;
    });
    notifyRequestsChanged();
    notifyRequestsChanged();
    stop();
    expect(heard).toBe(2);
  });

  test("a listener that stopped hears nothing more", () => {
    let heard = 0;
    const stop = onRequestsChanged(() => {
      heard += 1;
    });
    stop();
    notifyRequestsChanged();
    expect(heard).toBe(0);
  });

  test("every listener is told", () => {
    const heard: string[] = [];
    const stopFirst = onRequestsChanged(() => heard.push("first"));
    const stopSecond = onRequestsChanged(() => heard.push("second"));
    notifyRequestsChanged();
    stopFirst();
    stopSecond();
    expect(heard).toEqual(["first", "second"]);
  });

  test("with nobody listening nothing happens", () => {
    expect(() => notifyRequestsChanged()).not.toThrow();
  });
});
