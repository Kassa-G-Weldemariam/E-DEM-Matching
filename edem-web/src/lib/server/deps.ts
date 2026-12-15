import { readApiUrl } from "./config";

export type ServerDeps = { fetchImpl: typeof fetch; apiUrl: string; secure: boolean };

export function serverDeps(): ServerDeps {
  return {
    fetchImpl: (input, init) => fetch(input, init),
    apiUrl: readApiUrl(),
    secure: process.env.NODE_ENV === "production", // the cookies need https in production
  };
}
