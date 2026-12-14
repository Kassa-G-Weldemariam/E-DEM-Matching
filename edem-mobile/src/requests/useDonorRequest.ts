import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState } from "react-native";

import type { DonorAction, DonorRequest } from "../api/donor";
import { donorApi } from "../api/instance";
import { errorMessage } from "./errors";
import { notifyRequestsChanged, onRequestsChanged } from "./events";

const POLL_MS = 20_000;

/** One request, always reloaded from the server, plus the donor's answers to it. */
export function useDonorRequest(matchId: string) {
  const [item, setItem] = useState<DonorRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const loaded = await donorApi.getRequest(matchId);
      if (ticket !== latest.current) return;
      setItem(loaded);
      setError(null);
    } catch (caught) {
      if (ticket === latest.current) setError(errorMessage(caught));
    }
  }, [matchId]);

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

  const perform = useCallback(
    async (action: DonorAction) => {
      setBusy(true);
      setActionError(null);
      try {
        const updated = await donorApi.respond(matchId, action);
        latest.current += 1; // a reload started before this answer is now older than it
        setItem(updated);
        notifyRequestsChanged();
      } catch (caught) {
        setActionError(errorMessage(caught));
        void load(); // show the real state: it may have changed (for example the limit was reached)
      } finally {
        setBusy(false);
      }
    },
    [matchId, load],
  );

  return { item, error, actionError, busy, loading: item === null && error === null, perform };
}
