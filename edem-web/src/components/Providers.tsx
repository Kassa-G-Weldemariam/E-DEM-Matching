"use client";

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { ApiProblem } from "@/lib/api/problem";

export function Providers({ children }: { children: ReactNode }) {
  const router = useRouter();

  const [client] = useState(() => {
    // A 401 means the session is over. Everything this tab knew about the hospital is forgotten too,
    // so the next person to log in on this computer cannot see it.
    const sessionEnded = (error: unknown) => {
      if (
        error instanceof ApiProblem &&
        error.status === 401 &&
        !window.location.pathname.startsWith("/login")
      ) {
        router.replace("/login");
        queryClient.clear();
      }
    };
    const queryClient = new QueryClient({
      queryCache: new QueryCache({ onError: sessionEnded }),
      mutationCache: new MutationCache({ onError: sessionEnded }),
      defaultOptions: {
        queries: {
          // A problem the server answered (4xx) will not fix itself, so it is not retried.
          retry: (count, error) =>
            !(error instanceof ApiProblem && error.status > 0 && error.status < 500) && count < 2,
          refetchOnWindowFocus: true,
          staleTime: 2_000,
        },
      },
    });
    return queryClient;
  });

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
