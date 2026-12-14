import { api } from "./api";
import { encodeWav } from "./use-stem-player";

/** What's known about the song being sampled (server/src/services/songinfo.services.ts). */
export type SongRef = { title: string; artist: string; url: string };
export type SongInfo = {
  title: string;
  artist: string;
  album: string | null;
  /** ISO date. */
  released: string | null;
  /** The catalogue's genre, e.g. "Hip-Hop/Rap". */
  genre: string | null;
  artwork: string | null;
  appleUrl: string | null;
  /** "exact": the file name names the artist and the title; "likely": only the title. */
  match: "exact" | "likely";
  about: { text: string; source: "Genius" | "Wikipedia"; url: string } | null;
  geniusUrl: string | null;
  producers: string[];
  writers: string[];
  samples: SongRef[];
  sampledIn: SongRef[];
  /** On the free plan: what the story, credits and sample history would show (they're left out). */
  locked?: { story: boolean; credits: number; samples: number };
};

/** Look a song up by its file name, or a typed "artist - title". */
export const getSongInfo = (q: string) =>
  api<{ song: SongInfo | null }>(`/song?${new URLSearchParams({ q })}`).then((r) => r.song);

/** The song's genre: from how it sounds (MAEST), or the catalogue's when the model isn't sure. */
export type GenreGuess = {
  /** The app's genre enum (HIP_HOP …), or null when neither source is sure. */
  genre: string | null;
  /** The model's best guess even when it isn't sure. */
  guess?: string;
  source: "audio" | "catalogue" | null;
  /** The finer label: ROCK, JAZZ … for audio; "Hip-Hop/Rap" for the catalogue. */
  label?: string;
  confidence?: number;
  /** The strongest Discogs styles the model heard. */
  styles?: { style: string; family: string; score: number }[];
  catalogue?: string | null;
  song?: { title: string; artist: string };
};

const RATE = 16_000;
const EXCERPT_S = 30;

/**
 * Up to three 30 s excerpts of the song (from 15% to 85% of the way through,
 * skipping intro and outro), mono at 16 kHz (what the model listens at), as one WAV.
 */
export async function genreExcerpts(audio: AudioBuffer): Promise<Blob> {
  const n = Math.min(3, Math.max(1, Math.floor(audio.duration / EXCERPT_S)));
  const len = Math.min(EXCERPT_S, audio.duration);
  const starts =
    audio.duration <= EXCERPT_S * 3
      ? Array.from({ length: n }, (_, i) => i * len)
      : Array.from({ length: 3 }, (_, i) => audio.duration * (0.15 + (0.7 * i) / 2) - (i === 2 ? len : i === 1 ? len / 2 : 0));
  const ctx = new OfflineAudioContext(1, Math.ceil(starts.length * len * RATE), RATE);
  starts.forEach((at, i) => {
    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.connect(ctx.destination);
    src.start(i * len, Math.max(0, at), len);
  });
  const out = await ctx.startRendering();
  return encodeWav([out.getChannelData(0)], RATE);
}

export const detectGenre = (fileName: string, excerpts: Blob) =>
  api<GenreGuess>(`/song/genre?${new URLSearchParams({ name: fileName })}`, { method: "POST", body: excerpts });

/** The free BPM and key finder (server: POST /api/song/bpm-key, stems/bpm_key.py). */
export type BpmKey = {
  bpm: number | null;
  /** How clear the pulse is, 0-1. */
  clarity: number;
  /** Half and double time, for when the beat is felt the other way. */
  half: number | null;
  double: number | null;
  /** E.g. "F minor"; null when nothing tonal was heard. */
  key: string | null;
  /** The key on the Camelot wheel, e.g. "4A". */
  camelot: string | null;
  keyConfidence: number;
  /** The runner-up key (often the relative major or minor). */
  altKey: string | null;
  altCamelot: string | null;
  seconds: number;
};

const BPM_KEY_RATE = 22_050; // what the analyzer works at
const BPM_KEY_MAX_S = 240;

/** Up to four minutes from the middle of the song, mono at 22.05 kHz, as a WAV (~10 MB at most). */
export async function bpmKeyExcerpt(audio: AudioBuffer): Promise<Blob> {
  const len = Math.min(BPM_KEY_MAX_S, audio.duration);
  const from = Math.max(0, (audio.duration - len) / 2);
  const ctx = new OfflineAudioContext(1, Math.ceil(len * BPM_KEY_RATE), BPM_KEY_RATE);
  const src = ctx.createBufferSource();
  src.buffer = audio;
  src.connect(ctx.destination);
  src.start(0, from, len);
  const out = await ctx.startRendering();
  return encodeWav([out.getChannelData(0)], BPM_KEY_RATE);
}

export const findBpmKey = (wav: Blob) => api<BpmKey>("/song/bpm-key", { method: "POST", body: wav, auth: false });
