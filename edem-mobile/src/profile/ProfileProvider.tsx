import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { ApiError } from "../api/client";
import type { DonorProfile } from "../api/donor";
import { donorApi } from "../api/instance";
import { useAuth } from "../auth/AuthProvider";
import { errorMessage } from "../requests/errors";

type State = { status: "loading" | "missing" | "ready" | "error"; profile: DonorProfile | null; error: string | null };
type ProfileContextValue = State & { refresh: () => Promise<void> };

const LOADING: State = { status: "loading", profile: null, error: null };
const ProfileContext = createContext<ProfileContextValue | null>(null);

/** Knows whether the logged-in donor has a profile yet. The screens use it to choose between setup and tabs. */
export function ProfileProvider({ children }: { children: ReactNode }) {
  const { status: authStatus, user } = useAuth();
  const [state, setState] = useState<State>(LOADING);
  const userId = user?.id ?? null;

  const refresh = useCallback(async () => {
    try {
      setState({ status: "ready", profile: await donorApi.getProfile(), error: null });
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) {
        setState({ status: "missing", profile: null, error: null });
      } else {
        // A failed refresh must not throw a donor out of an app they were already using.
        setState((previous) =>
          previous.status === "ready" ? previous : { status: "error", profile: null, error: errorMessage(caught) },
        );
      }
    }
  }, []);

  useEffect(() => {
    setState(LOADING);
    if (authStatus === "signedIn") void refresh();
  }, [authStatus, userId, refresh]);

  const value = useMemo(() => ({ ...state, refresh }), [state, refresh]);
  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

export function useProfile(): ProfileContextValue {
  const context = useContext(ProfileContext);
  if (!context) throw new Error("useProfile must be used inside ProfileProvider");
  return context;
}
