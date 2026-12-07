/** Talks to the Sonoscope API (server/), keeping the signed-in session's tokens. */

export type Tokens = { accessToken: string; refreshToken: string };

const KEY = "sonoscope:session";
const listeners = new Set<(tokens: Tokens | null) => void>();

export const session = {
  get(): Tokens | null {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? (JSON.parse(raw) as Tokens) : null;
    } catch {
      return null;
    }
  },
  set(tokens: Tokens | null) {
    try {
      if (tokens) localStorage.setItem(KEY, JSON.stringify(tokens));
      else localStorage.removeItem(KEY);
    } catch {
      /* storage unavailable: the session lasts until reload */
    }
    listeners.forEach((l) => l(tokens));
  },
  subscribe(listener: (tokens: Tokens | null) => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export class ApiError extends Error {
  status: number;
  /** Field errors from validation, keyed like "body.email". */
  errors: Record<string, string[]> | undefined;
  constructor(status: number, message: string, errors?: Record<string, string[]>) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

const UNREACHABLE = "Can't reach the Sonoscope server. Check that it's running.";

// One refresh at a time, shared by every request that hit an expired token.
let refreshing: Promise<boolean> | null = null;

function refresh(): Promise<boolean> {
  const tokens = session.get();
  if (!tokens) return Promise.resolve(false);
  refreshing ??= fetch("/api/auth/refreshtoken", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: tokens.refreshToken }),
  })
    .then(async (res) => {
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) session.set(null);
        return false;
      }
      const json = (await res.json()) as { data: { tokens: Tokens } };
      session.set(json.data.tokens);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

type Options = { method?: string; body?: unknown; auth?: boolean };

/** Calls /api<path> and returns the response's `data`. Throws ApiError. */
export async function api<T>(path: string, { method = "GET", body, auth = true }: Options = {}, retry = true): Promise<T> {
  const tokens = auth ? session.get() : null;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        // FormData sets its own multipart Content-Type (with the boundary).
        ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }),
        ...(tokens ? { Authorization: `Bearer ${tokens.accessToken}` } : {}),
      },
      ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, UNREACHABLE);
  }

  // Expired access token: refresh once and try again.
  if (tokens && retry && (res.status === 401 || res.status === 403) && (await refresh()))
    return api<T>(path, { method, body, auth }, false);

  const json = (await res.json().catch(() => null)) as {
    data?: T;
    message?: string;
    error?: string;
    errors?: Record<string, string[]>;
  } | null;
  if (!res.ok) {
    // The dev proxy answers 5xx with no body when the server is down.
    if (!json && res.status >= 500) throw new ApiError(0, UNREACHABLE);
    throw new ApiError(res.status, json?.message || json?.error || `Request failed (${res.status})`, json?.errors);
  }
  return json?.data as T;
}
