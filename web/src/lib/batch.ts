/**
 * Batch mode (Producer): a whole album in, a pack of loops out. The queue lives here,
 * outside any page, so it keeps going while you open the loops it has found. The
 * server runs one analysis at a time, so the songs go one after another; each counts
 * as a sample find. A reload loses the queue (the batch page warns first), and the
 * server keeps each result for an hour: download the pack, or open and save loops.
 */
import { useSyncExternalStore } from "react";
import {
  deleteAnalysis,
  getAnalysis,
  startAnalysis,
  type AnalyzeJob,
} from "./analyze-api";
import { StemApiError, isPlanError } from "./stems-api";
import { encodeWav, wavRate } from "./use-stem-player";
import { keyRoot, loopName } from "./daw";
import { refreshBilling } from "./billing-api";
import { track } from "./analytics";

export type BatchItem = {
  key: string;
  file: File;
  status: "waiting" | "running" | "done" | "error";
  /** What it's doing now, while running. */
  stage: string | null;
  /** The genre it was (or will be) analysed for. */
  genre: string;
  job: AnalyzeJob | null;
  error: string | null;
  /** The loop as a WAV that carries its tempo and key, ready to drag or zip. */
  wav: { blob: Blob; name: string } | null;
};

type State = {
  items: BatchItem[];
  genre: string;
  running: boolean;
  /** Why the queue stopped by itself (a plan limit), to show above it. */
  halted: string | null;
  haltedForPlan: boolean;
};

export const MAX_BATCH = 30;
const AUDIO = /\.(wav|mp3|aiff?|flac|m4a|aac|ogg)$/i;

let state: State = { items: [], genre: "Hip-Hop", running: false, halted: null, haltedForPlan: false };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};
const update = (key: string, patch: Partial<BatchItem>) =>
  set({ items: state.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) });

export function useBatch() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => state,
  );
}

/** Adds audio files to the queue (others, repeats and any past the limit are left out). Returns how many. */
export function addFiles(files: File[]) {
  const seen = new Set(state.items.map((i) => `${i.file.name}:${i.file.size}`));
  const fresh = files
    .filter((f) => f.type.startsWith("audio/") || AUDIO.test(f.name))
    .filter((f) => !seen.has(`${f.name}:${f.size}`) && seen.add(`${f.name}:${f.size}`))
    .slice(0, Math.max(0, MAX_BATCH - state.items.length))
    .map<BatchItem>((file) => ({
      key: crypto.randomUUID(),
      file,
      status: "waiting",
      stage: null,
      genre: state.genre,
      job: null,
      error: null,
      wav: null,
    }));
  set({ items: [...state.items, ...fresh], halted: null });
  return fresh.length;
}

export const removeItem = (key: string) => set({ items: state.items.filter((i) => i.key !== key || i.status === "running") });
export const clearFinished = () => set({ items: state.items.filter((i) => i.status === "waiting" || i.status === "running") });
/** The genre for songs not started yet. */
export const setBatchGenre = (genre: string) =>
  set({ genre, items: state.items.map((i) => (i.status === "waiting" ? { ...i, genre } : i)) });
/** Failed songs back in the queue. */
export const retryFailed = () =>
  set({ items: state.items.map((i) => (i.status === "error" ? { ...i, status: "waiting", error: null } : i)) });

let stopping = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The server's loop (already seamless) again as a WAV with its tempo, bars and key. */
async function loopWav(job: AnalyzeJob) {
  if (!job.files || !job.result) return null;
  const res = await fetch(job.files.loop);
  if (!res.ok) return null;
  const bytes = await res.arrayBuffer();
  const rate = wavRate(bytes) ?? 44100;
  const audio = await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
  const { best, bpm, key } = job.result;
  return {
    blob: encodeWav(channels, audio.sampleRate, best.bars * 4, keyRoot(key)),
    name: loopName({ title: job.fileName, bars: best.bars, bpm, key }),
  };
}

/** Runs the queue, one song at a time, until it's empty or cancelled. */
export async function startBatch() {
  if (state.running) return;
  stopping = false;
  set({ running: true, halted: null, haltedForPlan: false });
  track("batch_started", { songs: state.items.filter((i) => i.status === "waiting").length, genre: state.genre });
  for (;;) {
    const next = state.items.find((i) => i.status === "waiting");
    if (!next || stopping) break;
    update(next.key, { status: "running", stage: "Uploading", error: null });
    try {
      let job: AnalyzeJob | null = null;
      while (!job) {
        try {
          job = await startAnalysis(next.file, next.genre, undefined, { batch: true });
        } catch (e) {
          // Another analysis or separation is running (another tab, say): wait for it.
          if (e instanceof StemApiError && e.type === "Busy" && !stopping) {
            update(next.key, { stage: "Waiting for another analysis to finish" });
            await sleep(5000);
            continue;
          }
          throw e;
        }
        if (stopping) {
          void deleteAnalysis(job.id);
          throw new Error("cancelled");
        }
      }
      while (job.status === "running") {
        update(next.key, { stage: job.stageLabel, job });
        await sleep(1500);
        if (stopping) {
          void deleteAnalysis(job.id);
          throw new Error("cancelled");
        }
        job = await getAnalysis(job.id);
      }
      if (job.status === "error") throw new Error(job.error?.message ?? "The analysis failed.");
      update(next.key, { stage: "Preparing the loop", job });
      const wav = await loopWav(job).catch(() => null);
      update(next.key, { status: "done", stage: null, job, wav });
    } catch (e) {
      if (stopping) {
        update(next.key, { status: "waiting", stage: null, job: null });
        break;
      }
      const message = e instanceof Error ? e.message : "The analysis failed.";
      update(next.key, { status: "error", stage: null, error: message });
      // Out of sample finds (or not on Producer): the rest would fail the same way.
      if (isPlanError(e)) {
        set({ halted: message, haltedForPlan: true });
        break;
      }
    }
  }
  set({ running: false });
  void refreshBilling();
}

/**
 * Stops the queue: the song analysing now is dropped (the queue deletes its job
 * within a poll, 1.5 s) and goes back to waiting.
 */
export function cancelBatch() {
  stopping = true;
}
