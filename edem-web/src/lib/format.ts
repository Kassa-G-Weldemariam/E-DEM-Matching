const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dateParts(iso: string, timeZone?: string): Record<string, string> | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
  return parts;
}

/** "10:03" in the given time zone (the browser's own when none is given). */
export function formatClock(iso: string, timeZone?: string): string {
  const parts = dateParts(iso, timeZone);
  return parts ? `${parts.hour}:${parts.minute}` : iso;
}

/** "20 Nov 2026, 10:03" */
export function formatDateTime(iso: string, timeZone?: string): string {
  const parts = dateParts(iso, timeZone);
  if (!parts) return iso;
  return `${Number(parts.day)} ${MONTHS[Number(parts.month) - 1]} ${parts.year}, ${parts.hour}:${parts.minute}`;
}

/** How long until a deadline, in words. */
export function timeLeftText(deadlineIso: string, nowMs: number): string {
  const milliseconds = Date.parse(deadlineIso) - nowMs;
  if (Number.isNaN(milliseconds)) return "";
  if (milliseconds <= 0) return "any moment now";
  const seconds = Math.ceil(milliseconds / 1000);
  if (seconds < 60) return "in under a minute";
  const minutes = Math.ceil(seconds / 60);
  return minutes < 120 ? `in ${minutes} min` : `in ${Math.floor(minutes / 60)} h`;
}

export function formatAge(iso: string, nowMs: number): string {
  const seconds = Math.floor((nowMs - Date.parse(iso)) / 1000);
  if (Number.isNaN(seconds) || seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

export function formatDistance(km: number): string {
  return km < 0.1 ? "under 0.1 km" : `${km.toFixed(1)} km`;
}

export function unitsText(units: number): string {
  return units === 1 ? "1 unit" : `${units} units`;
}

export function phoneHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}
