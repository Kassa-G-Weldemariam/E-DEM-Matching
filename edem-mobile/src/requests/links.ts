import type { DonorRequest } from "../api/donor";

export function phoneUrl(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

export function mapsUrl(hospital: DonorRequest["hospital"]): string {
  const point = `${hospital.latitude},${hospital.longitude}`;
  return `geo:${point}?q=${point}(${encodeURIComponent(hospital.name)})`;
}
