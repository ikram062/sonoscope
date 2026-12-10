/** Client for the stem separation API (server/src/routes/stems.routes.ts). */

import { track } from "./analytics";
import { authFetch } from "./api";

export const STEM_KEYS = ["vocals", "drums", "bass", "guitar", "piano", "other"] as const;
export type StemKey = (typeof STEM_KEYS)[number];

export type StemJob = {
  id: string;
  status: "running" | "done" | "error";
  fileName: string;
  clipSeconds: number | null;
  device: string;
  elapsedSeconds: number;
  runtimeSeconds: number | null;
  stems: Record<StemKey, string> | null;
  error: { type: string; message: string } | null;
};

export class StemApiError extends Error {
  type: string;
  /** When a plan limit stopped it (402): the plan that would allow it. */
  upgrade: string | null;
  constructor(type: string, message: string, upgrade: string | null = null) {
    super(message);
    this.type = type;
    this.upgrade = upgrade;
  }
}

/** A plan limit or a paid feature (HTTP 402): show "See plans" next to the message. */
export const isPlanError = (e: unknown) =>
  e instanceof StemApiError && (e.type === "LimitReached" || e.type === "PlanRequired");

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body?.error && typeof body.error === "object" ? body.error : null;
    throw new StemApiError(
      err?.type ?? `HTTP ${res.status}`,
      err?.message ??
        body?.message ??
        (typeof body?.error === "string"
          ? body.error
          : res.status >= 502 && res.status <= 504
            ? "Can't reach the stem server. Is it running (cd server && npm run dev)?"
            : res.status >= 500
              ? "The server hit an error. Its terminal has the details."
              : res.statusText),
      err?.upgrade ?? null,
    );
  }
  return body as T;
}

export async function startSeparation(file: File, opts: { clipSeconds: number | null; device: string }) {
  track("stems_started", { clipSeconds: opts.clipSeconds, mb: Math.round(file.size / 1e6) });
  const q = new URLSearchParams({ device: opts.device });
  if (opts.clipSeconds) q.set("clip", String(opts.clipSeconds));
  const res = await authFetch(`/api/stems?${q}`, {
    method: "POST",
    headers: { "X-Filename": encodeURIComponent(file.name), "Content-Type": "application/octet-stream" },
    body: file,
  });
  return parse<StemJob>(res);
}

export async function getSeparation(id: string) {
  return parse<StemJob>(await fetch(`/api/stems/${id}`));
}

/** Deletes the job's files on the server. `keepalive` lets it run during page unload. */
export function deleteSeparation(id: string) {
  return authFetch(`/api/stems/${id}`, { method: "DELETE", keepalive: true }).catch(() => undefined);
}

/** Rough wall time on the M3 Pro CPU we benchmarked (see stems/README.md). */
export function estimateSeconds(audioSeconds: number) {
  return 4 + audioSeconds * 0.33;
}
