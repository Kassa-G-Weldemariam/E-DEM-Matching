export const BLOOD_TYPES = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export type BloodType = (typeof BLOOD_TYPES)[number];

export const URGENCIES = ["normal", "urgent", "critical"] as const;
export type Urgency = (typeof URGENCIES)[number];

export type RequestStatus =
  "pending_blood_bank" | "matching_donors" | "fulfilled" | "unfulfilled" | "cancelled";

export type MatchStatus =
  | "notified"
  | "accepted"
  | "arrived"
  | "donated"
  | "declined"
  | "expired"
  | "deferred"
  | "no_show"
  | "released";

export type BloodRequest = {
  id: string;
  hospital_id: string;
  blood_bank_id: string;
  blood_type: BloodType;
  units_needed: number;
  units_from_inventory: number;
  units_confirmed: number;
  units_remaining: number;
  urgency: Urgency;
  status: RequestStatus;
  response_deadline: string | null;
  current_batch: number;
  donor_deadline: string | null;
  notes: string | null;
  fulfilled_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Page<T> = { items: T[]; page: number; page_size: number; total: number };

export type HistoryItem = {
  from_status: RequestStatus | null;
  to_status: RequestStatus;
  actor: string;
  note: string | null;
  created_at: string;
};

export type MatchedDonor = { full_name: string; blood_type: BloodType; phone: string | null };

export type MatchItem = {
  match_id: string;
  batch_number: number;
  status: MatchStatus;
  distance_km: number;
  notified_at: string;
  responded_at: string | null;
  arrived_at: string | null;
  donated_at: string | null;
  donor: MatchedDonor | null; // only for donors the hospital deals with in person
};

export type MatchesResponse = { items: MatchItem[]; counts: Partial<Record<MatchStatus, number>> };
export type ActionResult = { match: MatchItem; request: BloodRequest };

export type BloodBank = {
  id: string;
  name: string;
  address: string;
  city: string;
  latitude: number;
  longitude: number;
  distance_km: number | null; // only when the call sent coordinates
};

export type ApprovalStatus = "pending" | "approved" | "suspended";

export type HospitalProfile = {
  id: string;
  blood_bank_id: string;
  blood_bank_name?: string | null;
  name: string;
  address: string;
  city: string;
  latitude: number;
  longitude: number;
  contact_phone: string;
  approval_status: ApprovalStatus;
  created_at: string;
  updated_at: string;
};

export type HospitalProfileBody = {
  blood_bank_id: string;
  name: string;
  address: string;
  city: string;
  latitude: number;
  longitude: number;
  contact_phone: string;
};

export type NewRequestBody = {
  blood_type: BloodType;
  units_needed: number;
  urgency: Urgency;
  notes?: string;
};
