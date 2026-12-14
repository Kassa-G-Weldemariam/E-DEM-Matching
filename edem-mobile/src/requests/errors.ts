import { ApiError } from "../api/client";

/** The server's own message when there is one (for example "Enough donors are already on their way"). */
export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong. Please try again.";
}
