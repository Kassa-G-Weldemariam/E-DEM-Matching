// Typed calls for the donor screens. No React or Expo code, so it is easy to test.

export type MatchStatus =
  "notified" | "accepted" | "arrived" | "donated" | "declined" | "expired" | "deferred" | "no_show" | "released";

export type RequestStatus = "pending_blood_bank" | "matching_donors" | "fulfilled" | "unfulfilled" | "cancelled";
export type Urgency = "normal" | "urgent" | "critical";
export type DonorAction = "accept" | "decline" | "withdraw";
export type Gender = "male" | "female";

export type DonorRequest = {
  match_id: string;
  match_status: MatchStatus;
  distance_km: number;
  notified_at: string;
  responded_at: string | null;
  can_respond: boolean;
  request: {
    id: string;
    blood_type: string;
    units_needed: number;
    units_confirmed: number;
    units_remaining: number;
    urgency: Urgency;
    status: RequestStatus;
    created_at: string;
  };
  hospital: {
    name: string;
    address: string;
    city: string;
    latitude: number;
    longitude: number;
    contact_phone: string;
  };
};

export type Page<T> = { items: T[]; page: number; page_size: number; total: number };

export type BloodBank = {
  id: string;
  name: string;
  address: string;
  city: string;
  latitude: number;
  longitude: number;
  distance_km: number | null; // only when the call sent the donor's coordinates
};

export type DonorProfile = {
  id: string;
  blood_bank_id: string;
  blood_bank_name?: string | null;
  full_name: string;
  blood_type: string;
  gender: Gender;
  date_of_birth: string;
  weight_kg: number;
  latitude: number;
  longitude: number;
  last_donation_date: string | null;
  is_available: boolean;
  verification_status: "unverified" | "verified" | "suspended";
};

/** What the donor can send when updating a profile. The blood bank is chosen once, when creating it. */
export type ProfileInput = {
  full_name: string;
  blood_type: string;
  gender: Gender;
  date_of_birth: string;
  weight_kg: number;
  latitude: number;
  longitude: number;
  last_donation_date: string | null; // null keeps the date already recorded
};

export type CreateProfileInput = ProfileInput & { blood_bank_id: string };

type Requester = { request<T>(path: string, init?: RequestInit): Promise<T> };

export const PAGE_SIZE = 50;
export const BANK_PAGE_SIZE = 100;

export function createDonorApi(client: Requester) {
  return {
    listRequests: (openOnly = false) =>
      client.request<Page<DonorRequest>>(`/donors/requests?page_size=${PAGE_SIZE}${openOnly ? "&open_only=true" : ""}`),

    getRequest: (matchId: string) => client.request<DonorRequest>(`/donors/requests/${encodeURIComponent(matchId)}`),

    /** Accept, decline or withdraw. The server answers with the updated request. */
    respond: (matchId: string, action: DonorAction) =>
      client.request<DonorRequest>(`/donors/requests/${encodeURIComponent(matchId)}/${action}`, { method: "POST" }),

    getProfile: () => client.request<DonorProfile>("/donors/profile"),

    createProfile: (input: CreateProfileInput) =>
      client.request<DonorProfile>("/donors/profile", { method: "POST", body: JSON.stringify(input) }),

    updateProfile: (input: ProfileInput) =>
      client.request<DonorProfile>("/donors/profile", { method: "PUT", body: JSON.stringify(input) }),

    setAvailability: (isAvailable: boolean) =>
      client.request<unknown>("/donors/availability", {
        method: "PATCH",
        body: JSON.stringify({ is_available: isAvailable }),
      }),

    /** The approved, active blood banks. With the donor's coordinates they come nearest first. */
    listBloodBanks: (latitude?: number, longitude?: number) => {
      const where = latitude !== undefined && longitude !== undefined ? `&lat=${latitude}&lng=${longitude}` : "";
      return client.request<Page<BloodBank>>(`/blood-banks?page_size=${BANK_PAGE_SIZE}${where}`);
    },
  };
}

export type DonorApi = ReturnType<typeof createDonorApi>;
