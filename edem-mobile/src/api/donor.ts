// Typed calls for the donor screens. No React or Expo code, so it is easy to test.

export type MatchStatus =
  "notified" | "accepted" | "arrived" | "donated" | "declined" | "expired" | "deferred" | "no_show" | "released";

export type RequestStatus = "pending_blood_bank" | "matching_donors" | "fulfilled" | "unfulfilled" | "cancelled";
export type Urgency = "normal" | "urgent" | "critical";
export type DonorAction = "accept" | "decline" | "withdraw";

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

export type DonorProfile = {
  full_name: string;
  blood_type: string;
  is_available: boolean;
  verification_status: "unverified" | "verified" | "suspended";
  last_donation_date: string | null;
  blood_bank_name?: string;
};

type Requester = { request<T>(path: string, init?: RequestInit): Promise<T> };

export const PAGE_SIZE = 50;

export function createDonorApi(client: Requester) {
  return {
    listRequests: (openOnly = false) =>
      client.request<Page<DonorRequest>>(`/donors/requests?page_size=${PAGE_SIZE}${openOnly ? "&open_only=true" : ""}`),

    getRequest: (matchId: string) => client.request<DonorRequest>(`/donors/requests/${encodeURIComponent(matchId)}`),

    /** Accept, decline or withdraw. The server answers with the updated request. */
    respond: (matchId: string, action: DonorAction) =>
      client.request<DonorRequest>(`/donors/requests/${encodeURIComponent(matchId)}/${action}`, { method: "POST" }),

    getProfile: () => client.request<DonorProfile>("/donors/profile"),

    setAvailability: (isAvailable: boolean) =>
      client.request<unknown>("/donors/availability", {
        method: "PATCH",
        body: JSON.stringify({ is_available: isAvailable }),
      }),
  };
}

export type DonorApi = ReturnType<typeof createDonorApi>;
