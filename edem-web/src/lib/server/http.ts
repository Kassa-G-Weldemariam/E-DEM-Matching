export function jsonResponse(status: number, body: unknown, cookies: string[] = []): Response {
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

export function problem(status: number, code: string, message: string, cookies: string[] = []): Response {
  return jsonResponse(status, { success: false, error: { code, message } }, cookies);
}
