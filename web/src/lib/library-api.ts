import { api } from "./api";
import { GENRE_LABEL, type DecidedBy, type Factor } from "./analyze-api";
import type { SongInfo } from "./song-api";
import type { StemKey } from "./stems-api";

/** What a saved loop's own page shows beyond the list's columns. */
export type LoopDetails = {
  reasons?: string[];
  decidedBy?: DecidedBy;
  score?: number;
  /** The loop's mix as saved (0-1 per stem; 0 = muted). */
  mix?: Record<string, number>;
  mixNotes?: string[];
  /** Click times within the loop, seconds from its start, one per beat. */
  clicks?: number[];
  /** The loop's own bar lines and beats, in song seconds. */
  grid?: { beats: number[]; first_downbeat: number };
  seam?: number | null;
  factors?: Factor[];
  considered?: number;
  editedByHand?: boolean;
  song?: SongInfo | null;
  /** The untouched song over the loop, for A/B (Cloudinary). */
  original?: string;
};

/** A loop saved to the signed-in user's library (server/src/routes/library.routes.ts). */
export type SavedLoop = {
  id: string;
  title: string;
  /** Prisma Genre value, e.g. HIP_HOP. */
  genre: string;
  /** Seconds into the song. */
  start: number;
  end: number;
  /** The song's length, seconds. */
  duration: number;
  bpm: number;
  key: string;
  bars: number;
  reason: string;
  loopStems: string[];
  /** The song's waveform overview (0-100). */
  peaks: number[];
  /** The sample's WAV (Cloudinary). */
  sample: string;
  stems: Record<StemKey, string> | null;
  createdAt: string;
  /** Only from getLoop. */
  details: LoopDetails | null;
};

export type SaveLoop = Omit<SavedLoop, "id" | "sample" | "stems" | "createdAt" | "details">;

export const genreLabel = (genre: string) => GENRE_LABEL[genre] ?? genre;

export const listLoops = () => api<SavedLoop[]>("/library");
export const getLoop = (id: string) => api<SavedLoop>(`/library/${id}`);

export function saveLoop(
  meta: SaveLoop,
  sample: Blob,
  stems: Partial<Record<StemKey, Blob>>,
  extra: { details?: Omit<LoopDetails, "original">; original?: Blob | null } = {},
) {
  const form = new FormData();
  form.append("meta", JSON.stringify(meta));
  if (extra.details) form.append("details", JSON.stringify(extra.details));
  form.append("sample", sample, "sample.wav");
  if (extra.original) form.append("original", extra.original, "original.wav");
  for (const [k, blob] of Object.entries(stems)) if (blob) form.append(k, blob, `${k}.wav`);
  return api<SavedLoop>("/library", { method: "POST", body: form });
}

export const deleteLoop = (id: string) => api<{ id: string }>(`/library/${id}`, { method: "DELETE" });
