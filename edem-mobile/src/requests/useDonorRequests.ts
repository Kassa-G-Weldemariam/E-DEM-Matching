import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState } from "react-native";

import type { DonorRequest } from "../api/donor";
import { donorApi } from "../api/instance";
import { errorMessage } from "./errors";
import { onRequestsChanged } from "./events";

const POLL_MS = 30_000;

/** The donor's requests. They reload on focus, every 30 s, when the app returns, and when a push arrives. */
export function useDonorRequests() {
  const [items, setItems] = useState<DonorRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const page = await donorApi.listRequests();
      if (ticket !== latest.current) return; // a newer load is already on its way
      setItems(page.items);
      setError(null);
    } catch (caught) {
      if (ticket === latest.current) setError(errorMessage(caught));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), POLL_MS);
      const appState = AppState.addEventListener("change", (state) => {
        if (state === "active") void load();
      });
      const stopListening = onRequestsChanged(() => void load());
      return () => {
        clearInterval(timer);
        appState.remove();
        stopListening();
      };
    }, [load]),
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  return { items, error, loading: items === null && error === null, refreshing, refresh };
}
