import type { ServerDeps } from "./deps";
import { problem } from "./http";
import { loginResponse } from "./login";
import { sameOrigin } from "./security";

function postJson(deps: ServerDeps, path: string, body: unknown): Promise<Response> {
  return deps.fetchImpl(`${deps.apiUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
}

/**
 * Creates a HOSPITAL account and logs it in. The role is fixed here, on the server: whatever the browser
 * sends for it is ignored, so this route can never create an admin or a blood bank.
 */
export async function handleRegister(request: Request, deps: ServerDeps): Promise<Response> {
  if (!sameOrigin(request)) return problem(403, "FORBIDDEN", "Requests from other sites are not allowed");

  let email: unknown;
  let password: unknown;
  try {
    ({ email, password } = (await request.json()) as Record<string, unknown>);
  } catch {
    return problem(400, "BAD_REQUEST", "Send your email and password as JSON");
  }
  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
    return problem(400, "BAD_REQUEST", "Enter your email and a password");
  }
  const credentials = { email: email.trim(), password };

  let created: Response;
  try {
    created = await postJson(deps, "/auth/register", { ...credentials, role: "hospital" });
  } catch {
    return problem(503, "SERVICE_UNAVAILABLE", "The server cannot be reached right now. Please try again.");
  }
  if (!created.ok) {
    // For example 409 EMAIL_ALREADY_REGISTERED, or a 422 with the message of each field.
    return new Response(await created.text(), {
      status: created.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  let upstream: Response;
  try {
    upstream = await postJson(deps, "/auth/login", credentials);
  } catch {
    return problem(
      503,
      "SERVICE_UNAVAILABLE",
      "Your account was created, but we could not log you in. Please log in with your email and password.",
    );
  }
  return loginResponse(upstream, deps);
}
