import { api } from "./api";
import { GENRE_LABEL } from "./analyze-api";
import type { StemKey } from "./stems-api";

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
};

export type SaveLoop = Omit<SavedLoop, "id" | "sample" | "stems" | "createdAt">;

export const genreLabel = (genre: string) => GENRE_LABEL[genre] ?? genre;

export const listLoops = () => api<SavedLoop[]>("/library");

export function saveLoop(meta: SaveLoop, sample: Blob, stems: Partial<Record<StemKey, Blob>>) {
  const form = new FormData();
  form.append("meta", JSON.stringify(meta));
  form.append("sample", sample, "sample.wav");
  for (const [k, blob] of Object.entries(stems)) if (blob) form.append(k, blob, `${k}.wav`);
  return api<SavedLoop>("/library", { method: "POST", body: form });
}

export const deleteLoop = (id: string) => api<{ id: string }>(`/library/${id}`, { method: "DELETE" });
