/** Client for the loop analysis API (server/src/routes/analyze.routes.ts). */

import { StemApiError, type StemKey } from "./stems-api";
import { authFetch, session } from "./api";
import { trialId } from "./trial";

export type LoopPick = {
  start: number;
  end: number;
  bars: number;
  score: number;
  repeats: number;
  reason: string;
  reasons: string[];
  loop_stems: string[];
  /** Metronome click times within the loop, in seconds from its start (one per beat). */
  beats: number[];
  /** Suggested level per stem for this genre (0 = muted, 1 = full), and why. */
  mix?: Record<string, number>;
  mix_notes?: string[];
  /** The score, factor by factor (stems/find_loop.py _factors). */
  factors?: Factor[];
  /** How many windows of the song were weighed. */
  considered?: number;
};

/**
 * One factor of a loop's score: its value (0-1), its share of the genre's
 * weighting, and the share of the other windows it beats on it.
 */
export type Factor = { key: string; label: string; value: number; weight: number; beats?: number };

/** The AI that can choose the loop (stems/loop_agent.py). */
export type AiProvider = "gemini" | "claude";

/** Who chose the loop: an AI model (with the steps it took), or the rule-based fallback (and why). */
export type DecidedBy =
  | {
      kind: "ai";
      /** Missing in results analysed before Gemini support; those were all Claude. */
      provider?: AiProvider;
      /** The exact model, e.g. "gemini-3.8-flash" or "claude-opus-5-5". */
      model: string;
      steps: string[];
    }
  | { kind: "rules"; why: string };

/** "Gemini" or "Claude" for an AI decision; "AI" when there is none. */
export function aiName(decided: DecidedBy | undefined): string {
  if (decided?.kind !== "ai") return "AI";
  const provider = decided.provider ?? (decided.model.startsWith("gemini") ? "gemini" : "claude");
  return provider === "gemini" ? "Gemini" : "Claude";
}

export type LoopResult = {
  bpm: number;
  key: string;
  genre: string;
  duration: number;
  best: LoopPick;
  candidates: LoopPick[];
  decided_by?: DecidedBy;
  /** Every beat of the song in seconds; beats[first_downbeat], and every 4th after it, start a bar. */
  grid?: BeatGrid;
};

/** Bar-line times (seconds) from a result's beat grid. */
export type BeatGrid = { beats: number[]; first_downbeat: number };
/** Half time, as detected, or double time. */
export type Feel = 0.5 | 1 | 2;

/** The bar lines of a beat grid: every 4th beat from the first downbeat. */
export function downbeatsOf(grid: BeatGrid | null | undefined): number[] {
  if (!grid?.beats.length) return [];
  return grid.beats.filter((_, i) => i >= grid.first_downbeat && (i - grid.first_downbeat) % 4 === 0);
}

/**
 * The grid at half or double the detected tempo, for songs whose pulse the
 * analysis read an octave off (a 73 BPM ballad heard as 146). Half time keeps
 * every other beat, phased so `anchor` (the loop's start, a downbeat) stays
 * on bar 1; double time adds the midpoints.
 */
export function scaleGrid(grid: BeatGrid, feel: Feel, anchor: number): BeatGrid {
  const { beats, first_downbeat } = grid;
  if (feel === 1 || beats.length < 2) return grid;
  const mod = (x: number, n: number) => ((x % n) + n) % n;
  if (feel === 2) {
    const out = beats.flatMap((t, i) => (i + 1 < beats.length ? [t, (t + beats[i + 1]) / 2] : [t]));
    return { beats: out, first_downbeat: mod(2 * first_downbeat, 4) };
  }
  const near = beats.reduce((best, t, i) => (Math.abs(t - anchor) < Math.abs(beats[best] - anchor) ? i : best), 0);
  const kept = beats.map((t, i) => [t, i] as const).filter(([, i]) => mod(i - near, 2) === 0);
  const first = kept.findIndex(([, i]) => mod(i - near, 8) === 0);
  return { beats: kept.map(([t]) => t), first_downbeat: Math.max(0, first) };
}

export type AnalyzeJob = {
  id: string;
  /** Set when it was started: a signed-out visitor's free analysis. */
  trial?: boolean;
  status: "running" | "done" | "error";
  stage: "queued" | "separating" | "beats" | "scoring" | "matching" | "deciding" | "done" | "error";
  stageLabel: string;
  fileName: string;
  genre: string;
  clipSeconds: number | null;
  elapsedSeconds: number;
  runtimeSeconds: number | null;
  result: LoopResult | null;
  files: {
    loop: string;
    mix: string;
    stems: Record<StemKey, string>;
    loopStems: Record<StemKey, string>;
  } | null;
  rescoring: boolean;
  error: { type: string; message: string } | null;
};

/** UI genre labels (Hip-Hop, R&B, ...) ↔ the API's enum values. */
export const GENRE_ENUM: Record<string, string> = {
  "Hip-Hop": "HIP_HOP",
  "R&B": "RNB",
  "Lo-Fi": "LOFI",
  Pop: "POP",
  Electronic: "ELECTRONIC",
  Other: "OTHER",
};
export const GENRE_LABEL: Record<string, string> = {
  ...Object.fromEntries(Object.entries(GENRE_ENUM).map(([label, value]) => [value, label])),
  ROCK: "Rock",
  JAZZ: "Jazz",
};

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body?.error && typeof body.error === "object" ? body.error : null;
    throw new StemApiError(
      err?.type ?? `HTTP ${res.status}`,
      err?.message ??
        body?.message ??
        (typeof body?.error === "string" ? body.error : null) ??
        (res.status >= 502 && res.status <= 504
          ? "Can't reach the Sonoscope server. Is it running (cd server && npm run dev)?"
          : res.status >= 500
            ? "The server hit an error. Its terminal has the details."
            : res.statusText),
      err?.upgrade ?? null,
    );
  }
  return body as T;
}

export async function startAnalysis(file: File, genre: string, clipSeconds?: number, opts?: { batch?: boolean }) {
  const q = new URLSearchParams({ genre: GENRE_ENUM[genre] ?? genre });
  if (clipSeconds) q.set("clip", String(clipSeconds));
  const headers: Record<string, string> = {
    "X-Filename": encodeURIComponent(file.name),
    "Content-Type": "application/octet-stream",
  };
  // Signed out: the visitor's one free analysis, counted by this id (and their IP).
  if (!session.get()) headers["X-Trial-Id"] = trialId();
  if (opts?.batch) headers["X-Batch"] = "1"; // one song of batch mode (a Producer feature)
  const res = await authFetch(`/api/analyze?${q}`, { method: "POST", headers, body: file });
  return parse<AnalyzeJob>(res);
}

/**
 * The demo on the upload page: a real analysis of a royalty-free song, made once and
 * shipped as static files (web/public/demo/city-stroll, see its CREDITS.md). It opens
 * instantly, on any server, without using a visitor's free analysis.
 */
export const DEMO_ID = "demo-city-stroll";
export const DEMO_SONG = { title: "City Stroll", artist: "9JackJack8", source: "Pixabay Music" };

export async function getAnalysis(id: string) {
  if (id === DEMO_ID) return parse<AnalyzeJob>(await fetch("/demo/city-stroll/job.json"));
  return parse<AnalyzeJob>(await fetch(`/api/analyze/${id}`));
}

/** Re-pick the loop for another genre: no new separation, but the AI decides again (~20-60 s). */
export async function rescoreAnalysis(id: string, genre: string) {
  const q = new URLSearchParams({ genre: GENRE_ENUM[genre] ?? genre });
  return parse<AnalyzeJob>(await authFetch(`/api/analyze/${id}/rescore?${q}`, { method: "POST" }));
}

export function deleteAnalysis(id: string) {
  return authFetch(`/api/analyze/${id}`, { method: "DELETE", keepalive: true }).catch(() => undefined);
}

/** Rough wall time for the whole analysis on the M3 Pro CPU we benchmarked. */
export function estimateAnalysisSeconds(audioSeconds: number) {
  return 6 + audioSeconds * 0.36; // separation only; the AI step adds ~20-60 s after it
}
