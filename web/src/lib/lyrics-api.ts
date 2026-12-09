/** Song search and lyrics (server/src/services/lyrics.services.ts). */
import { api } from "./api";

export type LyricWord = { start: number; text: string };
export type LyricLine = { start: number; end: number | null; text: string; words?: LyricWord[] };
export type Lyrics = {
  source: "lrclib" | "lyrica";
  /** Length of the release the timings belong to, in seconds. */
  duration: number | null;
  instrumental: boolean;
  /** Timed lines (seconds), or null when only plain text is known. */
  lines: LyricLine[] | null;
  plain: string | null;
  sync: "word" | "line" | "none";
};

export type SongHit = {
  title: string;
  artist: string;
  album: string | null;
  released: string | null;
  genre: string | null;
  /** The app's genre (HIP_HOP …) for the catalogue's, or null. */
  appGenre: string | null;
  artwork: string | null;
  /** 30 s preview, played next to the Apple Music link. */
  preview: string | null;
  appleUrl: string | null;
  duration: number | null;
};

export const searchSongs = (q: string) =>
  api<{ songs: SongHit[] }>(`/song/search?${new URLSearchParams({ q })}`, { auth: false }).then((r) => r.songs);

export const getLyrics = (title: string, artist: string, duration?: number | null) =>
  api<{ lyrics: Lyrics | null }>(
    `/song/lyrics?${new URLSearchParams({ title, artist, ...(duration ? { duration: String(Math.round(duration)) } : {}) })}`,
    { auth: false },
  ).then((r) => r.lyrics);

/**
 * How far the lyrics' timings are from this recording, in seconds (add it to a
 * lyric time to get the song time). Lyric databases time one release; an upload
 * can be an edit, a rip with silence in front, or timed a little off by whoever
 * typed it in.
 *
 * Each sung line starts with a jump in the vocal stem's energy, so the lines'
 * start times are slid over the vocal onsets (±maxShift) to where they land on the
 * most. Kept only when that fit stands clearly out from every other shift (z ≥ 4);
 * otherwise 0. On a real song it recovers shifts of ±0.4–4.5 s to within 0.08 s.
 */
export function alignLyrics(lines: LyricLine[], vocals: AudioBuffer, maxShift = 8): number {
  const hop = 0.02;
  const step = Math.round(vocals.sampleRate * hop);
  const n = Math.floor(vocals.length / step);
  const starts = lines.filter((l) => l.text.trim()).map((l) => Math.round(l.start / hop));
  if (n < 200 || starts.length < 4) return 0;
  const chans = Array.from({ length: vocals.numberOfChannels }, (_, c) => vocals.getChannelData(c));
  // Log energy every 20 ms.
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const ch of chans) for (let j = i * step; j < (i + 1) * step; j++) sum += ch[j] * ch[j];
    e[i] = Math.log10(1e-6 + Math.sqrt(sum / (step * chans.length)));
  }
  // Onsets: how far the energy rises above the 120 ms before it.
  const onset = new Float32Array(n);
  for (let i = 6; i < n; i++) {
    let before = -Infinity;
    for (let k = i - 6; k < i - 1; k++) before = Math.max(before, e[k]);
    onset[i] = Math.max(0, e[i] - before);
  }
  // How well the line starts, moved by s frames, sit on onsets (±100 ms each).
  const score = (s: number) => {
    let total = 0;
    for (const j of starts) {
      let m = 0;
      for (let k = Math.max(0, j + s - 5); k <= Math.min(n - 1, j + s + 5); k++) m = Math.max(m, onset[k]);
      total += m;
    }
    return total / starts.length;
  };
  const max = Math.round(maxShift / hop);
  const scores: number[] = [];
  let best = 0;
  let bestScore = -1;
  for (let s = -max; s <= max; s++) {
    const v = score(s);
    scores.push(v);
    if (v > bestScore) [best, bestScore] = [s, v];
  }
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length) || 1e-9;
  const shift = best * hop;
  return (bestScore - mean) / sd >= 4 && Math.abs(shift) >= 0.15 ? shift : 0;
}

/**
 * Where the 30 s catalogue preview starts in the song, in seconds (lyric time =
 * preview time + offset), so the lyrics can follow it. null when it can't be told.
 * The server transcribes the preview and finds its words in the timed lyrics.
 */
export async function previewSync(song: SongHit): Promise<number | null> {
  const url = `/song/preview-sync?${new URLSearchParams({
    preview: song.preview ?? "",
    title: song.title,
    artist: song.artist,
    ...(song.duration ? { duration: String(Math.round(song.duration)) } : {}),
  })}`;
  // A refusal (too many at once) or a dropped connection is worth another try or two
  // before the page falls back to reading along: syncing is what makes the lyrics live.
  for (const wait of [0, 4000, 10000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      return (await api<{ offset: number | null }>(url, { auth: false })).offset;
    } catch {
      /* try again */
    }
  }
  return null;
}

export type SongTempoKey = {
  bpm: number | null;
  half: number | null;
  double: number | null;
  /** Measured on the preview, or Deezer's whole-song tempo (when the server checks it). */
  tempoFrom: "preview" | "catalogue";
  /** E.g. "E♭ minor"; null when nothing tonal was heard. */
  key: string | null;
  camelot: string | null;
  keyConfidence: number;
  /** The runner-up, often the relative or parallel key. */
  altKey: string | null;
  altCamelot: string | null;
};

/** Tempo and key of the song, measured on its 30 s preview (~4 s; cached on the server). */
export async function previewTempoKey(song: SongHit): Promise<SongTempoKey | null> {
  const url = `/song/preview-bpm-key?${new URLSearchParams({
    preview: song.preview ?? "",
    title: song.title,
    artist: song.artist,
  })}`;
  for (const wait of [0, 4000, 10000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      return (await api<{ result: SongTempoKey | null }>(url, { auth: false })).result;
    } catch {
      /* try again */
    }
  }
  return null;
}
