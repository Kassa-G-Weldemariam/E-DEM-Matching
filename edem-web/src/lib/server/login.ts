import type { ServerDeps } from "./deps";
import { jsonResponse, problem } from "./http";
import { sameOrigin } from "./security";
import { accessCookie, clearSessionCookies, refreshCookie } from "./session";

const CROSS_SITE = "Requests from other sites are not allowed";

type LoginData = {
  access_token?: unknown;
  refresh_token?: unknown;
  user?: { id?: unknown; email?: unknown; role?: unknown };
};

/**
 * Turns the backend's answer to a login into our answer: the tokens go into httpOnly cookies and the
 * browser only gets the user's name and role back, never a token. Only hospital accounts are let in for now.
 */
export async function loginResponse(upstream: Response, deps: ServerDeps): Promise<Response> {
  const text = await upstream.text();
  if (!upstream.ok) {
    // For example "Invalid email or password": the backend's own message is the right one.
    return new Response(text, {
      status: upstream.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  let data: LoginData | undefined;
  try {
    data = (JSON.parse(text) as { data?: LoginData }).data;
  } catch {
    data = undefined;
  }
  const { access_token: access, refresh_token: refresh, user } = data ?? {};
  if (typeof access !== "string" || typeof refresh !== "string" || !user || typeof user.role !== "string") {
    return problem(502, "BAD_GATEWAY", "The server gave an unexpected answer. Please try again.");
  }
  if (user.role !== "hospital") {
    return problem(
      403,
      "FORBIDDEN",
      "This site is for hospital accounts for now. Blood bank and admin screens are coming soon.",
    );
  }

  return jsonResponse(
    200,
    { success: true, data: { user: { id: user.id, email: user.email, role: user.role } } },
    [accessCookie(access, deps.secure), refreshCookie(refresh, deps.secure)],
  );
}

export async function handleLogin(request: Request, deps: ServerDeps): Promise<Response> {
  if (!sameOrigin(request)) return problem(403, "FORBIDDEN", CROSS_SITE);

  let email: unknown;
  let password: unknown;
  try {
    ({ email, password } = (await request.json()) as Record<string, unknown>);
  } catch {
    return problem(400, "BAD_REQUEST", "Send your email and password as JSON");
  }
  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
    return problem(400, "BAD_REQUEST", "Enter your email and password");
  }

  let upstream: Response;
  try {
    upstream = await deps.fetchImpl(`${deps.apiUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ email: email.trim(), password }),
      cache: "no-store",
    });
  } catch {
    return problem(503, "SERVICE_UNAVAILABLE", "The server cannot be reached right now. Please try again.");
  }
  return loginResponse(upstream, deps);
}

export async function handleLogout(request: Request, deps: ServerDeps): Promise<Response> {
  if (!sameOrigin(request)) return problem(403, "FORBIDDEN", CROSS_SITE);
  return jsonResponse(
    200,
    { success: true, data: null, message: "Logged out" },
    clearSessionCookies(deps.secure),
  );
}
