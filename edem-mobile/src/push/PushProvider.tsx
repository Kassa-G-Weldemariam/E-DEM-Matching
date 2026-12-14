import { createContext, useContext, useMemo, type ReactNode } from "react";

import { isExpoGo } from "./environment";
import { freshSteps, usePushRegistration, type Steps } from "./usePushRegistration";

type PushStatus = { available: boolean; steps: Steps; register: () => Promise<void> };

const INERT: PushStatus = { available: false, steps: freshSteps(), register: async () => undefined };
const PushContext = createContext<PushStatus>(INERT);

function RegisteringProvider({ children }: { children: ReactNode }) {
  const { steps, register } = usePushRegistration(true);
  const value = useMemo(() => ({ available: true, steps, register }), [steps, register]);
  return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
}

/** Registers this phone for push while a donor is logged in. Expo Go cannot do push, so it is skipped there. */
export function PushProvider({ children }: { children: ReactNode }) {
  if (isExpoGo) return <PushContext.Provider value={INERT}>{children}</PushContext.Provider>;
  return <RegisteringProvider>{children}</RegisteringProvider>;
}

export function usePushStatus(): PushStatus {
  return useContext(PushContext);
}
