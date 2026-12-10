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
  /** A plan limit (402): "LimitReached" or "PlanRequired", and the plan that allows it. */
  type: string | undefined;
  upgrade: string | null | undefined;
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

/** When the access token expires (ms since epoch), from its JWT payload; null if unreadable. */
function expiresAt(token: string): number | null {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const exp = (JSON.parse(atob(part)) as { exp?: number }).exp;
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * The session's tokens, refreshed first when the access token is about to expire: the
 * request then goes out with a valid one instead of failing with a 403 (which the
 * browser logs as an error) and being retried.
 */
async function freshTokens(): Promise<Tokens | null> {
  const tokens = session.get();
  if (!tokens) return null;
  const exp = expiresAt(tokens.accessToken);
  if (exp !== null && exp - Date.now() < 30_000) await refresh();
  return session.get();
}

/**
 * fetch() with the session's access token, refreshed once if it has expired.
 * For requests api() can't make: raw uploads whose replies aren't { data }.
 */
export async function authFetch(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const tokens = await freshTokens();
  const headers = new Headers(init.headers);
  if (tokens) headers.set("Authorization", `Bearer ${tokens.accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (tokens && retry && (res.status === 401 || res.status === 403) && (await refresh())) return authFetch(url, init, false);
  return res;
}

type Options = { method?: string; body?: unknown; auth?: boolean };

/** Calls /api<path> and returns the response's `data`. Throws ApiError. */
export async function api<T>(path: string, { method = "GET", body, auth = true }: Options = {}, retry = true): Promise<T> {
  const tokens = auth ? await freshTokens() : null;
  let res: Response;
  // FormData sets its own multipart Content-Type (with the boundary); a Blob is sent as is.
  const raw = body instanceof FormData || body instanceof Blob;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body instanceof FormData
          ? {}
          : { "Content-Type": body instanceof Blob ? body.type || "application/octet-stream" : "application/json" }),
        ...(tokens ? { Authorization: `Bearer ${tokens.accessToken}` } : {}),
      },
      ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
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
    error?: string | { type?: string; message?: string; upgrade?: string | null };
    errors?: Record<string, string[]>;
  } | null;
  if (!res.ok) {
    // The dev proxy answers 502/503/504 with no body when the server is down.
    if (!json && res.status >= 502 && res.status <= 504) throw new ApiError(0, UNREACHABLE);
    if (!json && res.status >= 500)
      throw new ApiError(res.status, "The server hit an error. Its terminal has the details.");
    const detail = typeof json?.error === "object" ? json.error : null;
    const err = new ApiError(
      res.status,
      json?.message || detail?.message || (typeof json?.error === "string" ? json.error : "") || `Request failed (${res.status})`,
      json?.errors,
    );
    err.type = detail?.type;
    err.upgrade = detail?.upgrade;
    throw err;
  }
  return json?.data as T;
}
