import { describe, expect, test } from "@jest/globals";

import type { DonorRequest, MatchStatus, RequestStatus } from "../api/donor";
import {
  availableActions,
  formatAge,
  formatDate,
  formatDistance,
  groupRequests,
  isOpen,
  statusExplanation,
  statusInfo,
  unitsText,
  urgencyLabel,
} from "../requests/status";

function item(
  matchStatus: MatchStatus = "notified",
  requestStatus: RequestStatus = "matching_donors",
  changes: Partial<DonorRequest> = {},
): DonorRequest {
  return {
    match_id: "m1",
    match_status: matchStatus,
    distance_km: 3.46,
    notified_at: "2026-11-20T10:00:00Z",
    responded_at: null,
    can_respond: matchStatus === "notified" && requestStatus === "matching_donors",
    request: {
      id: "r1",
      blood_type: "O+",
      units_needed: 2,
      units_confirmed: 0,
      units_remaining: 2,
      urgency: "critical",
      status: requestStatus,
      created_at: "2026-11-20T10:00:00Z",
    },
    hospital: {
      name: "Black Lion Hospital",
      address: "Churchill Road",
      city: "Addis Ababa",
      latitude: 9.03,
      longitude: 38.74,
      contact_phone: "+251111234568",
    },
    ...changes,
  };
}

describe("statusInfo", () => {
  const labels: [MatchStatus, string, string][] = [
    ["notified", "Waiting for your answer", "action"],
    ["accepted", "You're on your way", "progress"],
    ["arrived", "You've arrived", "progress"],
    ["donated", "Thank you, you donated", "done"],
    ["declined", "You declined", "muted"],
    ["expired", "Not answered in time", "muted"],
    ["deferred", "Could not donate this time", "muted"],
    ["no_show", "Marked as not arrived", "muted"],
    ["released", "No longer needed, thank you", "done"],
  ];
  test.each(labels)("%s is shown as '%s'", (status, label, tone) => {
    expect(statusInfo(item(status))).toEqual({ label, tone });
  });

  test.each<MatchStatus>(["notified", "accepted", "arrived"])("%s on a closed request is shown as closed", (status) => {
    expect(statusInfo(item(status, "fulfilled"))).toEqual({ label: "Request closed", tone: "muted" });
  });
});

describe("isOpen", () => {
  const cases: [MatchStatus, RequestStatus, boolean][] = [
    ["notified", "matching_donors", true],
    ["accepted", "matching_donors", true],
    ["arrived", "matching_donors", true],
    ["donated", "matching_donors", false],
    ["declined", "matching_donors", false],
    ["expired", "matching_donors", false],
    ["notified", "fulfilled", false],
    ["accepted", "cancelled", false],
    ["arrived", "unfulfilled", false],
  ];
  test.each(cases)("%s on a %s request: open is %s", (matchStatus, requestStatus, expected) => {
    expect(isOpen(item(matchStatus, requestStatus))).toBe(expected);
  });
});

describe("groupRequests", () => {
  test("open requests come first: waiting for an answer, then on the way, then arrived", () => {
    const arrived = item("arrived", "matching_donors", { match_id: "arrived" });
    const accepted = item("accepted", "matching_donors", { match_id: "accepted" });
    const waiting = item("notified", "matching_donors", { match_id: "waiting" });
    const donated = item("donated", "matching_donors", { match_id: "donated" });
    const closed = item("notified", "fulfilled", { match_id: "closed" });
    const { open, earlier } = groupRequests([arrived, donated, accepted, closed, waiting]);
    expect(open.map((entry) => entry.match_id)).toEqual(["waiting", "accepted", "arrived"]);
    expect(earlier.map((entry) => entry.match_id)).toEqual(["donated", "closed"]);
  });

  test("requests with the same status keep the order the server gave (newest first)", () => {
    const first = item("notified", "matching_donors", { match_id: "first" });
    const second = item("notified", "matching_donors", { match_id: "second" });
    expect(groupRequests([first, second]).open.map((entry) => entry.match_id)).toEqual(["first", "second"]);
  });

  test("nothing gives two empty groups", () => {
    expect(groupRequests([])).toEqual({ open: [], earlier: [] });
  });
});

describe("availableActions", () => {
  const cases: [string, DonorRequest, string[]][] = [
    ["waiting for an answer", item("notified"), ["accept", "decline"]],
    ["accepted", item("accepted"), ["withdraw"]],
    ["accepted on a closed request", item("accepted", "fulfilled"), []],
    ["arrived", item("arrived"), []],
    ["declined", item("declined"), []],
    ["waiting but not allowed to answer", item("notified", "matching_donors", { can_respond: false }), []],
  ];
  test.each(cases)("%s", (_name, request, expected) => {
    expect(availableActions(request)).toEqual(expected);
  });
});

describe("formatting", () => {
  test.each<[number, string]>([
    [0.04, "under 0.1 km"],
    [0.1, "0.1 km"],
    [3.46, "3.5 km"],
    [12, "12.0 km"],
  ])("distance %p is shown as %s", (km, expected) => {
    expect(formatDistance(km)).toBe(expected);
  });

  test.each<[number, string]>([
    [1, "1 unit"],
    [2, "2 units"],
    [0, "0 units"],
  ])("%p units are shown as %s", (units, expected) => {
    expect(unitsText(units)).toBe(expected);
  });

  const base = Date.parse("2026-11-20T10:00:00Z");
  test.each<[number, string]>([
    [10, "just now"],
    [59, "just now"],
    [60, "1 min ago"],
    [300, "5 min ago"],
    [3599, "59 min ago"],
    [3600, "1 h ago"],
    [7200, "2 h ago"],
    [86400, "1 day ago"],
    [259200, "3 days ago"],
    [-30, "just now"],
  ])("%p seconds ago is shown as %s", (seconds, expected) => {
    expect(formatAge("2026-11-20T10:00:00Z", base + seconds * 1000)).toBe(expected);
  });

  test.each<[string, string]>([
    ["2026-11-20", "20 Nov 2026"],
    ["2026-01-05T10:00:00Z", "5 Jan 2026"],
    ["not a date", "not a date"],
  ])("the date %s is shown as %s", (value, expected) => {
    expect(formatDate(value)).toBe(expected);
  });

  test.each<["normal" | "urgent" | "critical", string]>([
    ["normal", "Normal"],
    ["urgent", "Urgent"],
    ["critical", "Critical"],
  ])("urgency %s is shown as %s", (urgency, expected) => {
    expect(urgencyLabel(urgency)).toBe(expected);
  });
});

describe("statusExplanation", () => {
  const phrases: [MatchStatus, string][] = [
    ["notified", "answer as soon as you can"],
    ["accepted", "withdraw"],
    ["arrived", "knows you are there"],
    ["donated", "confirmed"],
    ["declined", "declined"],
    ["expired", "ended"],
    ["deferred", "could not take"],
    ["no_show", "did not arrive"],
    ["released", "Enough blood"],
  ];
  test.each(phrases)("the explanation for %s mentions '%s'", (status, phrase) => {
    expect(statusExplanation(item(status))).toContain(phrase);
  });

  test("a closed request says so", () => {
    expect(statusExplanation(item("accepted", "fulfilled"))).toContain("is closed");
  });

  test("a donor who cannot answer is told so", () => {
    expect(statusExplanation(item("notified", "matching_donors", { can_respond: false }))).toContain("cannot answer");
  });
});
