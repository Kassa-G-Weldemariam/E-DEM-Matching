import type { BloodBank } from "../api/donor";
import { formatDistance } from "../requests/status";

export function bankDistanceText(bank: BloodBank): string {
  return bank.distance_km === null ? "" : `${formatDistance(bank.distance_km)} away`;
}

export function bankSubtitle(bank: BloodBank): string {
  return `${bank.address}, ${bank.city}`;
}
