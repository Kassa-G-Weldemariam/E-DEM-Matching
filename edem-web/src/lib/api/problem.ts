export type FieldError = { field: string; message: string };

export class ApiProblem extends Error {
  status: number;
  code: string;
  details: FieldError[];

  constructor(status: number, code: string, message: string, details: FieldError[] = []) {
    super(message);
    this.name = "ApiProblem";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function readDetails(value: unknown): FieldError[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { field, message } = entry as Record<string, unknown>;
    return typeof field === "string" && typeof message === "string" ? [{ field, message }] : [];
  });
}

type Envelope = {
  data?: unknown;
  message?: unknown;
  error?: { code?: string; message?: string; details?: unknown };
};

/** The data of a successful answer and its message, or an ApiProblem. */
export async function readFull<T>(response: Response): Promise<{ data: T; message: string | null }> {
  let body: Envelope | null = null;
  try {
    body = (await response.json()) as Envelope;
  } catch {
    body = null; // for example an HTML error page from a proxy
  }
  if (response.ok) {
    return {
      data: (body?.data ?? null) as T,
      message: typeof body?.message === "string" ? body.message : null,
    };
  }
  throw new ApiProblem(
    response.status,
    body?.error?.code ?? "HTTP_ERROR",
    body?.error?.message ?? `Request failed (${response.status})`,
    readDetails(body?.error?.details),
  );
}

export async function readEnvelope<T>(response: Response): Promise<T> {
  return (await readFull<T>(response)).data;
}

async function send(path: string, init: RequestInit): Promise<Response> {
  const hasBody = init.body !== undefined && init.body !== null;
  try {
    return await fetch(`/api/proxy/${path}`, {
      ...init,
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiProblem(0, "NETWORK_ERROR", "Cannot reach the server. Check your connection and try again.");
  }
}

/** A call to the backend, through our own server. `path` is relative to the API, for example "hospitals/requests". */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  return readEnvelope<T>(await send(path, init));
}

/** Like apiFetch, for actions: the server's message comes back too. */
export async function apiAction<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ data: T; message: string | null }> {
  return readFull<T>(await send(path, init));
}

/** A message that is safe to show to a person, for any kind of error. */
export function errorText(error: unknown): string {
  return error instanceof ApiProblem ? error.message : "Something went wrong. Please try again.";
}
