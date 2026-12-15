import { formatClock, timeLeftText } from "../format";
import type { BloodRequest, MatchItem, MatchStatus, RequestStatus } from "./types";

export type Tone = "red" | "amber" | "blue" | "green" | "gray";

export const REQUEST_STATUS: Record<RequestStatus, { label: string; tone: Tone }> = {
  pending_blood_bank: { label: "Waiting for the blood bank", tone: "amber" },
  matching_donors: { label: "Finding donors", tone: "blue" },
  fulfilled: { label: "Fulfilled", tone: "green" },
  unfulfilled: { label: "Unfulfilled", tone: "red" },
  cancelled: { label: "Cancelled", tone: "gray" },
};

export const MATCH_STATUS: Record<MatchStatus, { label: string; tone: Tone }> = {
  notified: { label: "Asked, no answer yet", tone: "gray" },
  accepted: { label: "On the way", tone: "blue" },
  arrived: { label: "Arrived", tone: "amber" },
  donated: { label: "Donated", tone: "green" },
  declined: { label: "Declined or withdrew", tone: "gray" },
  expired: { label: "No answer in time", tone: "gray" },
  deferred: { label: "Deferred", tone: "gray" },
  no_show: { label: "Did not arrive", tone: "red" },
  released: { label: "Released", tone: "gray" },
};

export function isOpenRequest(status: RequestStatus | undefined): boolean {
  return status === "pending_blood_bank" || status === "matching_donors";
}

export const canCancel = isOpenRequest;

export type MatchAction = "arrived" | "confirm" | "defer";

/** What the hospital may do with a donor right now. The server decides again when it is done. */
export function availableMatchActions(match: MatchStatus, request: RequestStatus): MatchAction[] {
  if (request !== "matching_donors") return [];
  if (match === "accepted") return ["arrived", "confirm", "defer"];
  if (match === "arrived") return ["confirm", "defer"];
  return [];
}

const COMING_ORDER: Partial<Record<MatchStatus, number>> = { arrived: 0, accepted: 1 };

/** Donors on their way first (those who arrived on top), then those not yet answered, then the rest. */
export function groupMatches(items: MatchItem[]): {
  coming: MatchItem[];
  waiting: MatchItem[];
  finished: MatchItem[];
} {
  const rank = (item: MatchItem) => COMING_ORDER[item.status] ?? 9;
  const coming = items
    .filter((item) => COMING_ORDER[item.status] !== undefined)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
    .map(({ item }) => item);
  const waiting = items.filter((item) => item.status === "notified");
  const finished = items
    .filter((item) => item.status !== "notified" && COMING_ORDER[item.status] === undefined)
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        Number(b.item.status === "donated") - Number(a.item.status === "donated") || a.index - b.index,
    )
    .map(({ item }) => item);
  return { coming, waiting, finished };
}

export function unitsSummary(request: BloodRequest) {
  const covered = request.units_confirmed + request.units_from_inventory;
  const percent =
    request.units_needed > 0 ? Math.min(100, Math.round((covered / request.units_needed) * 100)) : 0;
  return {
    needed: request.units_needed,
    confirmed: request.units_confirmed,
    stock: request.units_from_inventory,
    remaining: request.units_remaining,
    percent,
  };
}

/** What is happening with a request, in plain words. */
export function requestExplanation(request: BloodRequest, nowMs: number, timeZone?: string): string {
  switch (request.status) {
    case "pending_blood_bank":
      return request.response_deadline
        ? `The blood bank has until ${formatClock(request.response_deadline, timeZone)} ` +
            `(${timeLeftText(request.response_deadline, nowMs)}) to answer. ` +
            "If it does not, donors near you are asked automatically."
        : "Waiting for the blood bank to answer.";
    case "matching_donors": {
      const batch =
        request.current_batch > 0
          ? `Donors near you are being asked (batch ${request.current_batch}).`
          : "Looking for donors near you.";
      const next = request.donor_deadline
        ? ` If more are needed, the next batch is asked at ${formatClock(request.donor_deadline, timeZone)}.`
        : "";
      return batch + next;
    }
    case "fulfilled":
      return "All the blood you asked for is covered. Thank you.";
    case "unfulfilled":
      return "We could not find enough donors. Please look for other sources.";
    case "cancelled":
      return "This request was cancelled.";
  }
}
