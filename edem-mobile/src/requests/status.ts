import type { DonorAction, DonorRequest, MatchStatus, Urgency } from "../api/donor";

export type Tone = "action" | "progress" | "done" | "muted";

/** The match statuses where the donor is still part of an open request. */
export const IN_PROGRESS: readonly MatchStatus[] = ["notified", "accepted", "arrived"];

export function isOpen(item: DonorRequest): boolean {
  return IN_PROGRESS.includes(item.match_status) && item.request.status === "matching_donors";
}

const LABELS: Record<MatchStatus, { label: string; tone: Tone }> = {
  notified: { label: "Waiting for your answer", tone: "action" },
  accepted: { label: "You're on your way", tone: "progress" },
  arrived: { label: "You've arrived", tone: "progress" },
  donated: { label: "Thank you, you donated", tone: "done" },
  declined: { label: "You declined", tone: "muted" },
  expired: { label: "Not answered in time", tone: "muted" },
  deferred: { label: "Could not donate this time", tone: "muted" },
  no_show: { label: "Marked as not arrived", tone: "muted" },
  released: { label: "No longer needed, thank you", tone: "done" },
};

export function statusInfo(item: DonorRequest): { label: string; tone: Tone } {
  if (IN_PROGRESS.includes(item.match_status) && item.request.status !== "matching_donors") {
    return { label: "Request closed", tone: "muted" };
  }
  return LABELS[item.match_status];
}

export function statusExplanation(item: DonorRequest): string {
  if (IN_PROGRESS.includes(item.match_status) && item.request.status !== "matching_donors") {
    return "This request is closed. Thank you for responding.";
  }
  switch (item.match_status) {
    case "notified":
      return item.can_respond
        ? "Please answer as soon as you can. Other donors are being asked too."
        : "You cannot answer this request right now.";
    case "accepted":
      return (
        "Please go to the hospital now and tell the staff you are here for this request. " +
        "If you can no longer come, withdraw so another donor can take your place."
      );
    case "arrived":
      return "The hospital knows you are there. Thank you for coming.";
    case "donated":
      return "Your donation was confirmed. Thank you for saving a life.";
    case "declined":
      return "You declined this request, or withdrew from it.";
    case "expired":
      return "The time to answer this request ended.";
    case "deferred":
      return "The hospital could not take your donation this time. Thank you for coming.";
    case "no_show":
      return "You did not arrive in time, so your place was given to another donor.";
    case "released":
      return "Enough blood was collected, or the hospital cancelled the request. Thank you for responding.";
  }
}

const ORDER: Partial<Record<MatchStatus, number>> = { notified: 0, accepted: 1, arrived: 2 };

/** Open requests first (waiting for an answer, then on the way, then arrived), the rest as "earlier". */
export function groupRequests(items: DonorRequest[]): { open: DonorRequest[]; earlier: DonorRequest[] } {
  const open = items
    .filter(isOpen)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (ORDER[a.item.match_status] ?? 9) - (ORDER[b.item.match_status] ?? 9) || a.index - b.index)
    .map(({ item }) => item);
  return { open, earlier: items.filter((item) => !isOpen(item)) };
}

/** What the donor may do with this request right now. The server decides again when they do it. */
export function availableActions(item: DonorRequest): DonorAction[] {
  if (item.can_respond) return ["accept", "decline"];
  if (item.match_status === "accepted" && item.request.status === "matching_donors") return ["withdraw"];
  return [];
}

export function urgencyLabel(urgency: Urgency): string {
  return { normal: "Normal", urgent: "Urgent", critical: "Critical" }[urgency];
}

export function formatDistance(km: number): string {
  return km < 0.1 ? "under 0.1 km" : `${km.toFixed(1)} km`;
}

export function unitsText(units: number): string {
  return units === 1 ? "1 unit" : `${units} units`;
}

export function formatAge(isoTime: string, now: number = Date.now()): string {
  const seconds = Math.floor((now - Date.parse(isoTime)) / 1000);
  if (Number.isNaN(seconds) || seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-20" (or a full timestamp) becomes "20 Nov 2026". Anything else is returned as it is. */
export function formatDate(value: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!parts) return value;
  const month = MONTHS[Number(parts[2]) - 1];
  return month ? `${Number(parts[3])} ${month} ${parts[1]}` : value;
}
