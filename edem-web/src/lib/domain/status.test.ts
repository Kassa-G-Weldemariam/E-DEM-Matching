import { describe, expect, test } from "vitest";

import {
  availableMatchActions,
  canCancel,
  groupMatches,
  isOpenRequest,
  MATCH_STATUS,
  REQUEST_STATUS,
  requestExplanation,
  unitsSummary,
} from "./status";
import type { BloodRequest, MatchItem, MatchStatus, RequestStatus } from "./types";

const NOW = Date.parse("2026-11-20T10:00:00Z");

function request(changes: Partial<BloodRequest> = {}): BloodRequest {
  return {
    id: "r1",
    hospital_id: "h1",
    blood_bank_id: "b1",
    blood_type: "O+",
    units_needed: 4,
    units_from_inventory: 1,
    units_confirmed: 1,
    units_remaining: 2,
    urgency: "critical",
    status: "pending_blood_bank",
    response_deadline: "2026-11-20T10:06:00Z",
    current_batch: 0,
    donor_deadline: null,
    notes: null,
    fulfilled_at: null,
    cancelled_at: null,
    created_at: "2026-11-20T10:00:00Z",
    updated_at: "2026-11-20T10:00:00Z",
    ...changes,
  };
}

function match(id: string, status: MatchStatus): MatchItem {
  return {
    match_id: id,
    batch_number: 1,
    status,
    distance_km: 2,
    notified_at: "2026-11-20T10:00:00Z",
    responded_at: null,
    arrived_at: null,
    donated_at: null,
    donor: null,
  };
}

describe("labels", () => {
  test("every request status has a label", () => {
    for (const info of Object.values(REQUEST_STATUS)) expect(info.label.length).toBeGreaterThan(2);
    expect(Object.keys(REQUEST_STATUS)).toHaveLength(5);
  });

  test("every match status has a label", () => {
    for (const info of Object.values(MATCH_STATUS)) expect(info.label.length).toBeGreaterThan(2);
    expect(Object.keys(MATCH_STATUS)).toHaveLength(9);
  });
});

describe("open requests", () => {
  test.each<[RequestStatus | undefined, boolean]>([
    ["pending_blood_bank", true],
    ["matching_donors", true],
    ["fulfilled", false],
    ["unfulfilled", false],
    ["cancelled", false],
    [undefined, false],
  ])("%s is open: %s", (status, expected) => {
    expect(isOpenRequest(status)).toBe(expected);
  });

  test("only an open request can be cancelled", () => {
    expect(canCancel("matching_donors")).toBe(true);
    expect(canCancel("fulfilled")).toBe(false);
  });
});

describe("availableMatchActions", () => {
  test("an accepted donor can be marked arrived, confirmed or deferred", () => {
    expect(availableMatchActions("accepted", "matching_donors")).toEqual(["arrived", "confirm", "defer"]);
  });

  test("a donor who arrived can be confirmed or deferred", () => {
    expect(availableMatchActions("arrived", "matching_donors")).toEqual(["confirm", "defer"]);
  });

  test.each<MatchStatus>(["notified", "donated", "declined", "expired", "deferred", "no_show", "released"])(
    "a donor who is %s has no actions",
    (status) => {
      expect(availableMatchActions(status, "matching_donors")).toEqual([]);
    },
  );

  test.each<[MatchStatus, RequestStatus]>([
    ["accepted", "fulfilled"],
    ["accepted", "cancelled"],
    ["arrived", "pending_blood_bank"],
  ])("a donor who is %s on a %s request has no actions", (status, requestStatus) => {
    expect(availableMatchActions(status, requestStatus)).toEqual([]);
  });
});

describe("groupMatches", () => {
  test("donors on the way come first (arrived on top), then waiting ones, then the rest with donations first", () => {
    const groups = groupMatches([
      match("declined", "declined"),
      match("waiting", "notified"),
      match("accepted", "accepted"),
      match("donated", "donated"),
      match("arrived", "arrived"),
    ]);
    expect(groups.coming.map((m) => m.match_id)).toEqual(["arrived", "accepted"]);
    expect(groups.waiting.map((m) => m.match_id)).toEqual(["waiting"]);
    expect(groups.finished.map((m) => m.match_id)).toEqual(["donated", "declined"]);
  });

  test("nothing gives three empty groups", () => {
    expect(groupMatches([])).toEqual({ coming: [], waiting: [], finished: [] });
  });

  test("the server's order is kept inside a group", () => {
    const groups = groupMatches([match("a", "accepted"), match("b", "accepted"), match("c", "accepted")]);
    expect(groups.coming.map((m) => m.match_id)).toEqual(["a", "b", "c"]);
  });
});

describe("unitsSummary", () => {
  test("stock and donations both count as covered", () => {
    expect(unitsSummary(request())).toEqual({ needed: 4, confirmed: 1, stock: 1, remaining: 2, percent: 50 });
  });

  test("nothing covered is 0 percent", () => {
    expect(
      unitsSummary(request({ units_from_inventory: 0, units_confirmed: 0, units_remaining: 4 })).percent,
    ).toBe(0);
  });

  test("everything covered is 100 percent", () => {
    expect(
      unitsSummary(request({ units_from_inventory: 1, units_confirmed: 3, units_remaining: 0 })).percent,
    ).toBe(100);
  });

  test("the percentage never goes above 100", () => {
    expect(unitsSummary(request({ units_from_inventory: 3, units_confirmed: 3 })).percent).toBe(100);
  });
});

describe("requestExplanation", () => {
  test("a request waiting for the blood bank shows its deadline and the time left", () => {
    expect(requestExplanation(request(), NOW, "UTC")).toBe(
      "The blood bank has until 10:06 (in 6 min) to answer. If it does not, donors near you are asked automatically.",
    );
  });

  test("without a deadline it just says it is waiting", () => {
    expect(requestExplanation(request({ response_deadline: null }), NOW, "UTC")).toBe(
      "Waiting for the blood bank to answer.",
    );
  });

  test("when matching has not produced a batch yet", () => {
    expect(requestExplanation(request({ status: "matching_donors" }), NOW, "UTC")).toBe(
      "Looking for donors near you.",
    );
  });

  test("a batch is announced together with the next deadline", () => {
    const text = requestExplanation(
      request({ status: "matching_donors", current_batch: 2, donor_deadline: "2026-11-20T10:12:00Z" }),
      NOW,
      "UTC",
    );
    expect(text).toBe(
      "Donors near you are being asked (batch 2). If more are needed, the next batch is asked at 10:12.",
    );
  });

  test.each<[RequestStatus, string]>([
    ["fulfilled", "All the blood you asked for is covered. Thank you."],
    ["unfulfilled", "We could not find enough donors. Please look for other sources."],
    ["cancelled", "This request was cancelled."],
  ])("a %s request is explained", (status, expected) => {
    expect(requestExplanation(request({ status }), NOW, "UTC")).toBe(expected);
  });
});
