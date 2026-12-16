"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { isOpenRequest, type MatchAction } from "../domain/status";
import type {
  ActionResult,
  BloodRequest,
  HistoryItem,
  HospitalProfile,
  MatchesResponse,
  NewRequestBody,
  Page,
  RequestStatus,
  BloodBank,
  HospitalProfileBody,
} from "../domain/types";
import { apiAction, apiFetch } from "./problem";

const PAGE_SIZE = 20;
const LIST_REFRESH_MS = 15_000;
const LIVE_REFRESH_MS = 5_000;

export type StatusFilter = RequestStatus | "all";

/** The current time, updated every `intervalMs`, for countdowns. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function useHospitalProfile() {
  return useQuery({ queryKey: ["profile"], queryFn: () => apiFetch<HospitalProfile>("hospitals/profile") });
}

export function useRequests(status: StatusFilter, page: number) {
  const filter = status === "all" ? "" : `&status=${status}`;
  return useQuery({
    queryKey: ["requests", status, page],
    queryFn: () =>
      apiFetch<Page<BloodRequest>>(`hospitals/requests?page=${page}&page_size=${PAGE_SIZE}${filter}`),
    refetchInterval: LIST_REFRESH_MS,
    placeholderData: keepPreviousData,
  });
}

/** An open request is reloaded every few seconds. A closed one is not: nothing can change any more. */
export function useRequest(id: string) {
  return useQuery({
    queryKey: ["request", id],
    queryFn: () => apiFetch<BloodRequest>(`hospitals/requests/${id}`),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && !isOpenRequest(status) ? false : LIVE_REFRESH_MS;
    },
  });
}

export function useMatches(id: string, live: boolean) {
  return useQuery({
    queryKey: ["matches", id],
    queryFn: () => apiFetch<MatchesResponse>(`hospitals/requests/${id}/matches`),
    refetchInterval: live ? LIVE_REFRESH_MS : false,
  });
}

export function useHistory(id: string, live: boolean) {
  return useQuery({
    queryKey: ["history", id],
    queryFn: () => apiFetch<{ items: HistoryItem[] }>(`hospitals/requests/${id}/history`),
    refetchInterval: live ? LIVE_REFRESH_MS : false,
  });
}

export function useCreateRequest() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: NewRequestBody) =>
      apiAction<BloodRequest>("hospitals/requests", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["requests"] }),
  });
}

function useRefreshRequest(requestId: string) {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["request", requestId] }),
      client.invalidateQueries({ queryKey: ["matches", requestId] }),
      client.invalidateQueries({ queryKey: ["history", requestId] }),
      client.invalidateQueries({ queryKey: ["requests"] }),
    ]);
}

export function useMatchAction(requestId: string) {
  const refresh = useRefreshRequest(requestId);
  return useMutation({
    mutationFn: ({ matchId, action }: { matchId: string; action: MatchAction }) =>
      apiAction<ActionResult>(`hospitals/requests/${requestId}/matches/${matchId}/${action}`, {
        method: "POST",
      }),
    onSettled: refresh, // also after a failure: the real state may have changed
  });
}

export function useCancelRequest(requestId: string) {
  const refresh = useRefreshRequest(requestId);
  return useMutation({
    mutationFn: () => apiAction<BloodRequest>(`hospitals/requests/${requestId}/cancel`, { method: "POST" }),
    onSettled: refresh,
  });
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The approved blood banks, nearest first when the hospital's location is known. */
export function useBloodBanks(coordinates: { latitude: number; longitude: number } | null) {
  const where = coordinates ? `&lat=${coordinates.latitude}&lng=${coordinates.longitude}` : "";
  return useQuery({
    queryKey: [
      "blood-banks",
      coordinates ? [round(coordinates.latitude), round(coordinates.longitude)] : null,
    ],
    queryFn: () => apiFetch<Page<BloodBank>>(`blood-banks?page_size=100${where}`),
    staleTime: 60_000,
  });
}

/** Creating the profile is a POST, correcting it later a PUT with every field. */
export function useSaveProfile(mode: "create" | "edit") {
  return useMutation({
    mutationFn: (body: HospitalProfileBody) =>
      apiAction<HospitalProfile>("hospitals/profile", {
        method: mode === "create" ? "POST" : "PUT",
        body: JSON.stringify(body),
      }),
  });
}
