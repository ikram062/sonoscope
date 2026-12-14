/**
 * Blend: a two-deck DJ mixer in plain Web Audio, for songs' previews and for whole
 * songs from the person's own files.
 *
 * A preview or a whole song plays through once, from its cue (a preview's last bar
 * echoes out rather than being cut off at its 30 s); only a loop roll repeats. The
 * second deck to start plays at the first one's tempo (or half or double it, whichever
 * is closest) and comes in on the same beat of the bar. Every channel has what a club
 * mixer has, plus a vocal and an instrumental fader once a song is split into stems:
 *
 *   (vocals, instrumental) → trim → EQ (low, mid, high, each with a kill) → filter
 *   (one knob: low-pass to the left, high-pass to the right) → channel fader →
 *   crossfader → out
 *                └→ echo send (its own delay)
 *                └→ reverb send (shared)
 *
 * The sends are taken after the faders, so cutting a channel leaves its echo ringing
 * out, the way an echo-out works on real gear. Transitions start on a phrase (on a whole
 * song) or a bar (on a preview), automate the same controls the person moves (the knobs
 * on screen turn with them), and touching any control hands it back. No time-stretching:
 * a deck that changes speed changes pitch too (keyAfter says where its key lands).
 */
import { previewTempoKey, searchSongs, type SongHit } from "./lyrics-api";
import { bpmKeyExcerpt, findBpmKey } from "./song-api";
import { beatOffset } from "./groove";
import { beatGrid } from "./beatgrid";
import { barFeatures, type BarInfo } from "./sections";
import { earOffset } from "./phase";
import { OWN_TEMPO } from "./mixplan";
import { camelotKey, parseCamelot } from "./camelot";
import playerUrl from "./deck-player.worklet.ts?worker&url";
import type { PlayerMsg } from "./deck-player.worklet";

export type DeckId = "a" | "b";

/** Peaks of a track, for the waveforms: `rate` a second, 0–1. */
export type Peaks = {
  rate: number;
  mix: Float32Array;
  vocals: Float32Array | null;
};

/** A loaded deck: the audio, its tempo and key, and where its bars and phrases fall. */
export type Track = {
  song: SongHit;
  buffer: AudioBuffer;
  /** A whole song from a file rather than a 30 s preview. */
  full: boolean;
  /** The audio as it came, for splitting into stems. */
  source: Blob;
  fileName: string;
  bpm: number | null;
  key: string | null;
  camelot: string | null;
  /**
   * How sure the key reading is (0–1), and the runner-up: when it's unsure, a match has
   * to fit both readings.
   */
  keyConfidence: number;
  altCamelot: string | null;
  /** A downbeat's time (s). */
  beat0: number;
  /** Where an 8-bar phrase starts (s). */
  phrase0: number;
  /** A preview's whole bars: from the first full one to the end of the last (s). */
  loopStart: number;
  loopEnd: number;
  /** How sure the beat grid is (0–1); 0 when it fell back to the catalogue's tempo. */
  grid: number;
  /** Where it starts when it comes in (s), on a bar. */
  cue: number;
  /** Whether the person (or the vocals) moved the cue. */
  cueSet: boolean;
  /** Where the music ends, before any fade or silence (s). */
  end: number;
  /** Loudness (dB RMS of the loud part), for the auto-gain. */
  loud: number;
  peaks: Peaks;
  /** Whether it's split into vocals and the rest (they play on the deck in its place). */
  split: boolean;
  /**
   * Settles when what's still being looked up (a file's key) has arrived, with a better
   * beat grid if the server's tempo reading found one (for `BlendEngine.regrid`).
   */
  pending: Promise<Regrid | null> | null;
  /** What it does bar by bar (lib/sections), for planning a mix. */
  bars: BarInfo[];
};

/** A re-measured beat grid for a loaded song. */
export type Regrid = {
  bpm: number;
  beat0: number;
  phrase0: number;
  grid: number;
};

const BAR = 4;
const PHRASE = 8; // bars
/** A preview's last bars, which echo out (so the planner leaves them to song 2 alone). */
export const OUTRO_BARS = 2;
const PEAK_RATE = 100;

/** A song's tempo and key measured ahead of time (the crate's): no need to ask the server. */
export type Known = { bpm: number; camelot: string | null; alt: string | null };

/** Loads a song's preview into a deck: decodes it, then its tempo, key and beat. */
export async function loadTrack(
  ctx: BaseAudioContext,
  song: SongHit,
  known?: Known,
): Promise<Track> {
  if (!song.preview) throw new Error("This song has no preview to mix.");
  const c = known ? parseCamelot(known.camelot) : null;
  const [blob, tk] = await Promise.all([
    fetch(song.preview).then((r) => {
      if (!r.ok) throw new Error("Couldn't load the preview.");
      return r.blob();
    }),
    known
      ? {
          bpm: known.bpm,
          key: c ? camelotKey(c) : null,
          camelot: known.camelot,
          keyConfidence: known.alt ? 0.3 : 0.9,
          altCamelot: known.alt,
        }
      : previewTempoKey(song).catch(() => null),
  ]);
  const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
  const ext = /\.(m4a|mp3|aac|wav)(\?|$)/i.exec(song.preview)?.[1] ?? "m4a";
  return analyse(buffer, song, {
    full: false,
    source: blob,
    fileName: `preview.${ext}`,
    bpm: tk?.bpm ?? null,
    key: tk?.key ?? null,
    camelot: tk?.camelot ?? null,
    keyConfidence: tk?.keyConfidence ?? 0,
    altCamelot: tk?.altCamelot ?? null,
  });
}

/** "Artist - Title (Extended Mix).mp3" → artist and title. */
function nameOf(file: File) {
  const base = file.name
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/_/g, " ")
    .replace(/^\d{1,3}[\s.-]+/, "")
    .trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(base);
  return m
    ? { artist: m[1].trim(), title: m[2].trim() }
    : { artist: "", title: base };
}

/**
 * Loads a whole song from a file: decodes it, measures its beat grid here, and asks the
 * server for its key. The catalogue lends a cover, year and genre when it knows the song.
 */
export async function loadFile(
  ctx: BaseAudioContext,
  file: File,
): Promise<Track> {
  if (file.size > 150e6) throw new Error("That file is over 150 MB.");
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error(
      "This browser can't play that file. Try an MP3, M4A, WAV or FLAC.",
    );
  }
  if (buffer.duration < 20)
    throw new Error("That file is under 20 seconds: too short to mix.");
  if (buffer.duration > 20 * 60)
    throw new Error("That file is over 20 minutes long.");
  const { artist, title } = nameOf(file);
  // The key takes the server a few seconds: the deck is ready before it, and it fills in.
  const key = bpmKeyExcerpt(middle(buffer, 60))
    .then(findBpmKey)
    .catch(() => null);
  // Only a sure match (artist and title both) lends its cover: a title alone could be anyone's.
  const hit = artist
    ? await searchSongs(`${artist} ${title}`)
        .then(
          (hits) =>
            hits.find((h) => same(h.title, title) && same(h.artist, artist)) ??
            null,
        )
        .catch(() => null)
    : null;
  const song: SongHit = {
    title: hit?.title ?? title,
    artist: hit?.artist ?? (artist || "Your file"),
    album: hit?.album ?? null,
    released: hit?.released ?? null,
    genre: hit?.genre ?? null,
    appGenre: hit?.appGenre ?? null,
    artwork: hit?.artwork ?? null,
    preview: null,
    appleUrl: hit?.appleUrl ?? null,
    duration: buffer.duration,
  };
  const tr = analyse(buffer, song, {
    full: true,
    source: file,
    fileName: file.name,
    bpm: null,
    key: null,
    camelot: null,
    keyConfidence: 0,
    altCamelot: null,
  });
  tr.pending = key.then((k) => {
    tr.key = k?.key ?? null;
    tr.camelot = k?.camelot ?? null;
    tr.keyConfidence = k?.keyConfidence ?? 0;
    tr.altCamelot = k?.altCamelot ?? null;
    tr.pending = null;
    // A loose grid gets a second try with the server's tempo as the hint (a soft or
    // syncopated beat can fool the search into two-thirds or half the tempo).
    if (!k?.bpm || tr.grid >= 0.4) return null;
    const hint = k.bpm < 85 ? k.bpm * 2 : k.bpm;
    const again = beatGrid(buffer, hint);
    if (!again || again.confidence <= tr.grid + 0.1) return null;
    return {
      bpm: again.bpm,
      beat0: again.downbeat,
      phrase0: again.phrase,
      grid: Math.max(0.01, again.confidence),
    };
  });
  return tr;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Whether two titles (or artists) name the same thing: one inside the other, near enough in length. */
function same(a: string, b: string) {
  const x = norm(a.replace(/\s*[([].*$/, ""));
  const y = norm(b.replace(/\s*[([].*$/, ""));
  if (x.length < 3 || y.length < 3) return false;
  return (
    (x.includes(y) || y.includes(x)) &&
    Math.min(x.length, y.length) / Math.max(x.length, y.length) > 0.6
  );
}

/** `sec` seconds from the middle of `buffer` (all of it if it's shorter). */
function middle(buffer: AudioBuffer, sec: number) {
  if (buffer.duration <= sec) return buffer;
  const len = Math.round(sec * buffer.sampleRate);
  const from = Math.floor((buffer.length - len) / 2);
  const out = new AudioBuffer({
    length: len,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  });
  for (let c = 0; c < buffer.numberOfChannels; c++)
    out.copyToChannel(buffer.getChannelData(c).subarray(from, from + len), c);
  return out;
}

function analyse(
  buffer: AudioBuffer,
  song: SongHit,
  o: {
    full: boolean;
    source: Blob;
    fileName: string;
    bpm: number | null;
    key: string | null;
    camelot: string | null;
    keyConfidence: number;
    altCamelot: string | null;
  },
): Track {
  // The beat grid measured here, precisely (lib/beatgrid); the server's whole-number
  // tempo only as a hint, and as the fallback when there's no clear beat.
  const hint = o.bpm ? (o.bpm < 85 ? o.bpm * 2 : o.bpm) : null;
  const grid = beatGrid(buffer, hint);
  const bpm = grid ? grid.bpm : hint;
  const beat0 = grid ? grid.downbeat : bpm ? (beatOffset(buffer, bpm) ?? 0) : 0;
  const bar = bpm ? (BAR * 60) / bpm : 2;
  let loopStart = 0.2;
  let loopEnd = buffer.duration - 0.2;
  if (bpm) {
    loopStart = beat0 + Math.ceil((0.25 - beat0) / bar) * bar;
    const bars = Math.max(
      1,
      Math.floor((buffer.duration - 0.25 - loopStart) / bar),
    );
    loopEnd = loopStart + bars * bar;
  }
  const peaks = peaksOf(buffer);
  // The end of the music: the last moment it's still at a fifth of its usual level.
  const usual = percentile(peaks, 0.6);
  let endAt = peaks.length - 1;
  while (endAt > 0 && peaks[endAt] < usual * 0.2) endAt--;
  // A whole song comes in from its first bar with sound; a preview from its first full bar.
  let cue = loopStart;
  if (o.full && bpm) {
    let first = 0;
    while (first < peaks.length && peaks[first] < usual * 0.1) first++;
    cue = beat0 + Math.floor((first / PEAK_RATE - beat0) / bar) * bar;
    if (cue < 0) cue += bar;
  }
  return {
    song,
    buffer,
    full: o.full,
    source: o.source,
    fileName: o.fileName,
    bpm,
    key: o.key,
    camelot: o.camelot,
    keyConfidence: o.keyConfidence,
    altCamelot: o.altCamelot,
    beat0,
    phrase0: grid ? grid.phrase : beat0,
    bars: bpm ? barFeatures(buffer, beat0, bpm) : [],
    loopStart,
    loopEnd,
    grid: grid ? Math.max(0.01, grid.confidence) : 0,
    cue,
    cueSet: false,
    end: Math.min(buffer.duration, (endAt + 1) / PEAK_RATE),
    loud: loudness(buffer),
    peaks: { rate: PEAK_RATE, mix: peaks, vocals: null },
    split: false,
    pending: null,
  };
}

/**
 * A song's loudness a millisecond at a time (log energy), for the player's key lock:
 * where it jumps is a hit (a kick, a snare), and the key lock keeps its joins off those.
 */
export function hitMap(buffer: AudioBuffer) {
  const blk = Math.round(buffer.sampleRate / 1000);
  const n = Math.floor(buffer.length / blk);
  const chans = Array.from(
    { length: Math.min(2, buffer.numberOfChannels) },
    (_, c) => buffer.getChannelData(c),
  );
  const out = new Float32Array(n);
  for (let b = 0; b < n; b++) {
    let e = 0;
    for (let i = b * blk, end = i + blk; i < end; i++) {
      let x = 0;
      for (const ch of chans) x += ch[i];
      e += x * x;
    }
    out[b] = Math.log(1e-10 + e / blk);
  }
  return out;
}

/** The loudest sample in each 1/100 s, scaled so the song's peak is 1. */
function peaksOf(buffer: AudioBuffer) {
  return peaksOfChannels(
    Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) =>
      buffer.getChannelData(c),
    ),
    buffer.sampleRate,
  );
}

function peaksOfChannels(chans: Float32Array[], sampleRate: number) {
  const length = chans[0].length;
  const n = Math.ceil((length / sampleRate) * PEAK_RATE);
  const out = new Float32Array(n);
  const step = sampleRate / PEAK_RATE;
  const buffer = { length };
  let top = 1e-6;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const a = Math.floor(i * step);
    const b = Math.min(buffer.length, Math.floor((i + 1) * step));
    for (const ch of chans)
      for (let k = a; k < b; k += 3) m = Math.max(m, Math.abs(ch[k]));
    out[i] = m;
    top = Math.max(top, m);
  }
  for (let i = 0; i < n; i++) out[i] /= top;
  return out;
}

function percentile(x: Float32Array, q: number) {
  const s = Float32Array.from(x).sort();
  return s[Math.floor((s.length - 1) * q)] ?? 0;
}

/** dB RMS of the louder half of the song (quiet intros don't count). */
function loudness(buffer: AudioBuffer) {
  const ch = buffer.getChannelData(0);
  const win = Math.round(buffer.sampleRate * 0.4);
  const levels: number[] = [];
  for (let a = 0; a + win <= ch.length; a += win) {
    let s = 0;
    for (let i = a; i < a + win; i += 8) s += ch[i] * ch[i];
    levels.push(s / (win / 8));
  }
  levels.sort((x, y) => y - x);
  const loud = levels.slice(0, Math.max(1, Math.floor(levels.length / 2)));
  const ms = loud.reduce((s, v) => s + v, 0) / loud.length;
  return 10 * Math.log10(ms + 1e-12);
}

/**
 * Vocals and instrumental from a split: the vocals stem lined up with the deck's audio
 * (the separator decodes the file its own way, a few milliseconds apart), and the
 * instrumental as everything else, so the two always add back up to the song.
 */
export function splitWith(mix: AudioBuffer, vocals: AudioBuffer) {
  const lag = lagOf(mix, vocals);
  const chs = mix.numberOfChannels;
  const vox: Float32Array[] = [];
  const inst: Float32Array[] = [];
  for (let c = 0; c < chs; c++) {
    const m = mix.getChannelData(c);
    const v = vocals.getChannelData(Math.min(c, vocals.numberOfChannels - 1));
    const vo = new Float32Array(m.length);
    const io = new Float32Array(m.length);
    vox.push(vo);
    inst.push(io);
    for (let i = 0; i < m.length; i++) {
      const j = i + lag;
      const x = j >= 0 && j < v.length ? v[j] : 0;
      vo[i] = x;
      io[i] = m[i] - x;
    }
  }
  return { vocals: vox, inst };
}

/** How many samples later the vocals stem runs than the mix (cross-correlation). */
function lagOf(mix: AudioBuffer, vocals: AudioBuffer) {
  const m = mix.getChannelData(0);
  const v = vocals.getChannelData(0);
  const sr = mix.sampleRate;
  // Three seconds where the vocals are loudest.
  const win = Math.min(
    Math.round(sr * 3),
    Math.floor(Math.min(m.length, v.length) / 2),
  );
  let at = 0;
  let best = -1;
  for (
    let a = 0;
    a + win < Math.min(m.length, v.length);
    a += Math.round(sr / 2)
  ) {
    let s = 0;
    for (let i = a; i < a + win; i += 64) s += v[i] * v[i];
    if (s > best) [best, at] = [s, a];
  }
  const D = 4;
  const R = Math.round(0.05 * sr); // ±50 ms
  const corr = (lag: number, step: number) => {
    let s = 0;
    for (let i = at; i < at + win; i += step) {
      const j = i + lag;
      if (j >= 0 && j < v.length) s += m[i] * v[j];
    }
    return s;
  };
  let lag = 0;
  let top = -Infinity;
  for (let l = -R; l <= R; l += D) {
    const c = corr(l, D);
    if (c > top) [top, lag] = [c, l];
  }
  const coarse = lag;
  top = -Infinity;
  for (let l = coarse - D; l <= coarse + D; l++) {
    const c = corr(l, 2);
    if (c > top) [top, lag] = [c, l];
  }
  return lag;
}

/**
 * Where a split song's vocals come in: the first 4-bar group, from its cue on, whose
 * vocals are well above a whisper. That's where a vocal blend starts it, so its singer
 * comes in over the other song's beat.
 */
export function vocalCue(tr: Track): number | null {
  const v = tr.peaks.vocals;
  if (!v || !tr.bpm) return null;
  const bar = (BAR * 60) / tr.bpm;
  const group = 4 * bar;
  const level = (a: number, b: number) => {
    let s = 0;
    let c = 0;
    for (
      let i = Math.floor(a * PEAK_RATE);
      i < Math.min(v.length, b * PEAK_RATE);
      i++, c++
    )
      s += v[i];
    return c ? s / c : 0;
  };
  const usual = percentile(v, 0.75);
  if (usual < 0.05) return null; // an instrumental
  for (
    let t =
      tr.phrase0 + Math.ceil((tr.cue - tr.phrase0) / group - 1e-6) * group;
    t + group < tr.end;
    t += group
  ) {
    if (level(t, t + group) > usual * 0.45) return Math.max(0, t);
  }
  return null;
}

/** Moves a song's grid (and its cue and loop) by `delta` seconds: a correction that sticks. */
function shiftGrid(tr: Track, delta: number) {
  for (const k of ["beat0", "phrase0", "cue", "loopStart", "loopEnd"] as const)
    tr[k] += delta;
}

/* ---------- the controls ---------- */

/**
 * A channel's knobs. Bipolar ones (trim, EQ, filter) run -1–1 with 0 in the middle;
 * the rest 0–1. The EQ cuts all the way down at -1 (-26 dB) and boosts to +6 dB. `vox`
 * and `inst` are the vocal and instrumental levels of a split song.
 */
export type Knobs = {
  trim: number;
  hi: number;
  mid: number;
  lo: number;
  filter: number;
  echo: number;
  verb: number;
  fader: number;
  vox: number;
  inst: number;
};
export type Band = "hi" | "mid" | "lo";
export const NEUTRAL: Knobs = {
  trim: 0,
  hi: 0,
  mid: 0,
  lo: 0,
  filter: 0,
  echo: 0,
  verb: 0,
  fader: 1,
  vox: 1,
  inst: 1,
};
export const BIPOLAR: Record<keyof Knobs, boolean> = {
  trim: true,
  hi: true,
  mid: true,
  lo: true,
  filter: true,
  echo: false,
  verb: false,
  fader: false,
  vox: false,
  inst: false,
};

export type Curve = "smooth" | "sharp" | "linear";
export const ECHO_BEATS = [0.25, 0.5, 0.75, 1] as const;

export type TransitionStyle =
  "vocal" | "eq" | "filter" | "echo" | "brake" | "cut" | "smooth";
export const TRANSITIONS: {
  id: TransitionStyle;
  name: string;
  what: string;
  bars: number | null;
}[] = [
  {
    id: "vocal",
    name: "Vocal blend",
    what: "The new song's vocals come in over the old one's beat, its drums and bass drop on the middle downbeat as the basses trade, and the old song thins through a high-pass into a half-beat echo.",
    bars: 32,
  },
  {
    id: "eq",
    name: "EQ swap",
    what: "Both songs at full volume, the new one without its bass. The basses trade on the middle downbeat, then the old song thins through a high-pass and echoes out on the last one.",
    bars: 16,
  },
  {
    id: "filter",
    name: "Filter sweep",
    what: "A crossfade: the old song thins out through a rising high-pass while the new one opens up from a low-pass, the basses trading in the middle.",
    bars: 16,
  },
  {
    id: "echo",
    name: "Echo out",
    what: "The old song is fed into a one-beat echo, then cut on the downbeat: its echoes ring out over the new one.",
    bars: 8,
  },
  {
    id: "smooth",
    name: "Smooth",
    what: "A long crossfade, with the bass handed over in one go on the middle downbeat.",
    bars: 16,
  },
  {
    id: "brake",
    name: "Brake",
    what: "The outgoing record slows to a stop like a turntable switched off, and the new one slams in on the downbeat.",
    bars: null,
  },
  {
    id: "cut",
    name: "Cut",
    what: "A clean switch on the next downbeat.",
    bars: null,
  },
];

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
const ramp = (p: number, a: number, b: number) =>
  clamp((p - a) / (b - a), 0, 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
const sine = (p: number) => 0.5 - 0.5 * Math.cos(Math.PI * p);

/* ---------- transitions as lanes ---------- */

/**
 * A transition built from separate lanes, each doing one job, the way a DJ layers them:
 * how the two volumes overlap, where the bass changes hands, a filter, an effect on the
 * way out, and whether the new song is beatmatched to the old one.
 */
export type Recipe = {
  volume: "blend" | "overlap" | "crossfade" | "fadein" | "fadeout" | "cut";
  eq: "none" | "swapStart" | "swapMid" | "swapEnd" | "blend" | "vocals";
  filter: "none" | "hpOut" | "lpOut" | "lpIn" | "hpIn" | "sweep";
  fx: "none" | "echoHalf" | "echoBeat" | "reverb";
  beatmatch: boolean;
};

export const LANES: {
  [K in Exclude<keyof Recipe, "beatmatch">]: {
    name: string;
    options: { id: Recipe[K]; name: string; what: string }[];
  };
} = {
  volume: {
    name: "Volume",
    options: [
      {
        id: "blend",
        name: "Blend",
        what: "The new song rises slowly under the old one, then the old one fades away: one long, even blend with no seam.",
      },
      {
        id: "overlap",
        name: "Overlap",
        what: "Both songs at full volume together; the EQ does the mixing.",
      },
      {
        id: "crossfade",
        name: "Crossfade",
        what: "One fades down as the other fades up.",
      },
      {
        id: "fadein",
        name: "Fade in",
        what: "The new song fades in under the old one, which stops at the end.",
      },
      {
        id: "fadeout",
        name: "Fade out",
        what: "The new song starts at full; the old one fades away.",
      },
      {
        id: "cut",
        name: "Cut",
        what: "No overlap: the new song lands on the last downbeat.",
      },
    ],
  },
  eq: {
    name: "EQ",
    options: [
      { id: "none", name: "None", what: "Both songs keep their full EQ." },
      {
        id: "swapStart",
        name: "Bass swap at start",
        what: "The old song loses its bass as the new one comes in with it.",
      },
      {
        id: "swapMid",
        name: "Bass swap in the middle",
        what: "The new song comes in without bass; the basses trade on the middle downbeat.",
      },
      {
        id: "swapEnd",
        name: "Bass swap late",
        what: "The new song plays bassless until the last quarter, then takes the bass.",
      },
      {
        id: "blend",
        name: "Three-band blend",
        what: "Highs, then mids come in; the basses trade in the middle; the old mids and highs go last.",
      },
      {
        id: "vocals",
        name: "Vocals first",
        what: "The new song's voice comes in over the old beat; its drums and bass drop in the middle.",
      },
    ],
  },
  filter: {
    name: "Filter",
    options: [
      { id: "none", name: "None", what: "No filter." },
      {
        id: "hpOut",
        name: "High-pass out",
        what: "The old song thins out through a rising high-pass.",
      },
      {
        id: "lpOut",
        name: "Low-pass out",
        what: "The old song gets muffled as it goes.",
      },
      {
        id: "lpIn",
        name: "Low-pass in",
        what: "The new song opens up from a muffled low-pass.",
      },
      {
        id: "hpIn",
        name: "High-pass in",
        what: "The new song starts thin and fills in from the bottom.",
      },
      {
        id: "sweep",
        name: "Sweep across",
        what: "Both at once: the old one high-passed away, the new one opened up.",
      },
    ],
  },
  fx: {
    name: "Effects",
    options: [
      { id: "none", name: "None", what: "No effect." },
      {
        id: "echoHalf",
        name: "Echo ½ beat out",
        what: "The old song is fed into a half-beat echo and cut on the last downbeat; its echoes ring on.",
      },
      {
        id: "echoBeat",
        name: "Echo 1 beat out",
        what: "The same with a one-beat echo: longer, wider repeats.",
      },
      {
        id: "reverb",
        name: "Reverb out",
        what: "The old song washes out into reverb at the end.",
      },
    ],
  },
};

/** The lanes each transition is made of (a brake is its own thing). */
export const RECIPES: Record<TransitionStyle, Recipe | null> = {
  // The blends are seamless: the new song rises under the old one, the basses trade on
  // a downbeat, the old one fades away. No cut and no echo to give the hand-over away.
  vocal: {
    volume: "blend",
    eq: "vocals",
    filter: "none",
    fx: "none",
    beatmatch: true,
  },
  eq: {
    volume: "overlap",
    eq: "swapMid",
    filter: "none",
    fx: "none",
    beatmatch: true,
  },
  filter: {
    volume: "crossfade",
    eq: "swapMid",
    filter: "sweep",
    fx: "none",
    beatmatch: true,
  },
  echo: {
    volume: "cut",
    eq: "none",
    filter: "none",
    fx: "echoBeat",
    beatmatch: true,
  },
  smooth: {
    volume: "blend",
    eq: "blend",
    filter: "none",
    fx: "none",
    beatmatch: true,
  },
  brake: null,
  cut: {
    volume: "cut",
    eq: "none",
    filter: "none",
    fx: "none",
    beatmatch: true,
  },
};

export const sameRecipe = (a: Recipe, b: Recipe) =>
  a.volume === b.volume &&
  a.eq === b.eq &&
  a.filter === b.filter &&
  a.fx === b.fx &&
  a.beatmatch === b.beatmatch;

/** Where the basses change hands (0–1), or null when they don't. */
export function swapAt(r: Recipe): number | null {
  if (r.volume === "cut") return null;
  switch (r.eq) {
    case "swapStart":
      return 0;
    case "swapMid":
    case "blend":
    case "vocals":
      return 0.5;
    case "swapEnd":
      return 0.75;
    default:
      return null;
  }
}

/** Whether the outgoing song is cut on the last downbeat rather than faded to nothing. */
export const cutsOut = (r: Recipe) =>
  r.volume === "cut" ||
  (r.fx !== "none" &&
    (r.volume === "overlap" || r.volume === "fadein" || r.volume === "blend"));

/**
 * A recipe at `p` (0–1): the two channels' volumes (outgoing, incoming), the crossfader
 * for show, and the knobs it moves on each channel. Pure, so the page can draw it.
 */
export function recipeAt(
  r: Recipe,
  p: number,
  c: PlanCtx,
): {
  gains: [number, number];
  x: number;
  out: Partial<Knobs>;
  inn: Partial<Knobs>;
} {
  const s = c.start;
  const out: Partial<Knobs> = {};
  const inn: Partial<Knobs> = {};
  const end = p >= 1;
  const cut = cutsOut(r);
  // Volume.
  let gOut = 1;
  let gIn = 1;
  switch (r.volume) {
    case "blend":
      // In under the old song over the first half, which then fades over the second:
      // never a moment where either jumps.
      gIn = sine(ramp(p, 0, 0.5));
      gOut = cut ? 1 : 1 - sine(ramp(p, 0.5, 1));
      break;
    case "overlap":
      gIn = sine(ramp(p, 0, 0.25));
      gOut = cut ? 1 : 1 - sine(ramp(p, 0.7, 1));
      break;
    case "crossfade": {
      const e = ease(p);
      gOut = Math.cos((e * Math.PI) / 2);
      gIn = Math.sin((e * Math.PI) / 2);
      break;
    }
    case "fadein":
      gIn = sine(p);
      gOut = cut ? 1 : 1 - sine(ramp(p, 0.85, 1));
      break;
    case "fadeout":
      gIn = 1;
      gOut = 1 - sine(p);
      break;
    case "cut":
      gIn = end ? 1 : 0;
      break;
  }
  if (end) {
    gOut = 0;
    gIn = 1;
  }
  // Two songs at full would add up louder than either: trimmed by up to 3 dB while
  // they overlap, so the mix holds one level and never sounds like a second song piled on.
  const room = 1 - 0.29 * Math.min(gOut, gIn);
  gOut *= room;
  gIn *= room;
  // EQ: the bass trades in one go on a downbeat, so two kicks never pile up.
  const sw = swapAt(r);
  if (sw !== null) {
    // (A swap at the very start waits for the first downbeat itself.)
    const swapped = sw === 0 ? p > 0 : p >= sw;
    out.lo = swapped ? -1 : s.lo;
    inn.lo = swapped ? 0 : -1;
  }
  if (r.eq === "blend") {
    inn.hi = lerp(-0.8, 0, sine(ramp(p, 0, 0.45)));
    inn.mid = lerp(-0.65, 0, sine(ramp(p, 0.15, 0.6)));
    out.mid = lerp(s.mid, -0.65, sine(ramp(p, 0.4, 0.9)));
    out.hi = lerp(s.hi, -0.8, sine(ramp(p, 0.55, 1)));
  }
  if (r.eq === "vocals" && r.volume !== "cut") {
    const drop = p >= 0.5;
    if (c.split.to) {
      // Its vocals alone over the old beat, then everything else on the drop.
      inn.vox = 1;
      inn.inst = drop ? 1 : 0;
      inn.lo = 0;
    } else {
      // Not split: its highs and mids only, with room scooped out of the old mids.
      inn.mid = drop ? 0 : 0.1;
      inn.hi = lerp(-0.45, 0, ramp(p, 0.2, 0.5));
    }
    if (c.split.from) out.vox = lerp(s.vox, 0, sine(ramp(p, 0.02, 0.2)));
    else out.mid = lerp(s.mid, -0.45, sine(ramp(p, 0.02, 0.25)));
    if (drop) out.hi = lerp(s.hi, -0.7, ramp(p, 0.6, 1));
  }
  // Filter.
  switch (r.filter) {
    case "hpOut":
      out.filter = lerp(s.filter, 0.72, ramp(p, 0.45, 1) ** 1.5);
      break;
    case "lpOut":
      out.filter = lerp(s.filter, -0.7, ramp(p, 0.4, 1) ** 1.5);
      break;
    case "lpIn":
      inn.filter = lerp(-0.8, 0, ease(ramp(p, 0, 0.6)));
      break;
    case "hpIn":
      inn.filter = lerp(0.55, 0, ease(ramp(p, 0, 0.6)));
      break;
    case "sweep":
      out.filter = lerp(s.filter, 0.6, ramp(p, 0.2, 1) ** 1.6);
      inn.filter = lerp(-0.7, 0, ease(ramp(p, 0, 0.75)));
      break;
  }
  // Effects on the way out: they build over the last bars, and what's in them rings on
  // after the cut.
  const from = r.volume === "cut" ? 0.5 : 0.78;
  if (r.fx === "echoHalf" || r.fx === "echoBeat")
    out.echo = end ? 0 : lerp(s.echo, 0.85, ramp(p, from, 0.97));
  if (r.fx === "reverb")
    out.verb = end ? 0 : lerp(s.verb, 0.75, ramp(p, from - 0.08, 0.97));
  if (end) out.fader = 0;
  // The crossfader follows whichever song is louder, for the page.
  const share = gIn / Math.max(1e-3, gIn + gOut);
  return {
    gains: [gOut, gIn],
    x: end ? c.xTo : lerp(c.x0, c.xTo, share),
    out,
    inn,
  };
}

/** The loudness a deck's auto-gain aims for (dB RMS). */
const TARGET_DB = -15;

/* ---------- a deck ---------- */

class Deck {
  track: Track | null = null;
  /** The player on the audio thread (lib/deck-player.worklet). */
  node: AudioWorkletNode | null = null;
  playing = false;
  /** Counts starts, so an "ended" from an old one is ignored. */
  gen = 0;
  onEnded: (() => void) | null = null;
  readonly vox: GainNode;
  readonly inst: GainNode;
  readonly trim: GainNode;
  readonly eq: Record<Band, BiquadFilterNode>;
  readonly lp: BiquadFilterNode;
  readonly hp: BiquadFilterNode;
  readonly swap: BiquadFilterNode; // the crossfader's bass hand-over
  readonly fader: GainNode;
  readonly xf: GainNode;
  readonly analyser: AnalyserNode;
  echoSend!: GainNode;
  delay!: DelayNode;
  feedback!: GainNode;
  private echoOut: GainNode | null = null;
  private readonly out: AudioNode;
  readonly verbSend: GainNode;
  knobs: Knobs = { ...NEUTRAL };
  kills: Record<Band, boolean> = { hi: false, mid: false, lo: false };
  /** When it was last anchored (context time), where it was then, and how fast. */
  t0 = 0;
  from = 0;
  rate = 1;
  /** The tempo its beats are counted at (its own, or half or double it). */
  bpm = 120;
  /** Played to its end or mixed out of since it was loaded: the auto-mix won't go back to it. */
  spent = false;
  /** The bars a loop roll holds; otherwise all of it. */
  region: [number, number] = [0, 1];
  roll: number | null = null;
  brake: { t0: number; dur: number } | null = null;

  readonly id: DeckId;

  constructor(ctx: AudioContext, id: DeckId, out: AudioNode, verb: AudioNode) {
    this.id = id;
    this.vox = new GainNode(ctx);
    this.inst = new GainNode(ctx);
    this.trim = new GainNode(ctx);
    this.vox.connect(this.trim);
    this.inst.connect(this.trim);
    this.eq = {
      lo: new BiquadFilterNode(ctx, { type: "lowshelf", frequency: 220 }),
      mid: new BiquadFilterNode(ctx, {
        type: "peaking",
        frequency: 1100,
        Q: 0.75,
      }),
      hi: new BiquadFilterNode(ctx, { type: "highshelf", frequency: 3800 }),
    };
    this.lp = new BiquadFilterNode(ctx, {
      type: "lowpass",
      frequency: 22000,
      Q: 0.7,
    });
    this.hp = new BiquadFilterNode(ctx, {
      type: "highpass",
      frequency: 10,
      Q: 0.7,
    });
    this.swap = new BiquadFilterNode(ctx, { type: "lowshelf", frequency: 220 });
    this.fader = new GainNode(ctx);
    this.xf = new GainNode(ctx, { gain: 0 });
    this.analyser = new AnalyserNode(ctx, {
      fftSize: 256,
      smoothingTimeConstant: 0.6,
    });
    this.trim
      .connect(this.eq.lo)
      .connect(this.eq.mid)
      .connect(this.eq.hi)
      .connect(this.lp)
      .connect(this.hp)
      .connect(this.swap)
      .connect(this.fader)
      .connect(this.xf)
      .connect(this.analyser)
      .connect(out);
    this.out = out;
    this.newEcho(0.5, 0.45);
    this.verbSend = new GainNode(ctx, { gain: 0 });
    this.xf.connect(this.verbSend).connect(verb);
  }

  /**
   * Echo: its own delay line, darkened a little on each repeat. Called again when the
   * deck starts from stopped, so a song never comes in under the repeats the last one
   * left ringing: the old line fades out over a few ms and is let go.
   */
  newEcho(delayTime: number, feedback: number) {
    const ctx = this.xf.context;
    if (this.echoOut) {
      const t = ctx.currentTime;
      const [send, back, ret] = [this.echoSend, this.feedback, this.echoOut];
      for (const g of [send.gain, back.gain, ret.gain])
        g.setTargetAtTime(0, t, 0.004);
      window.setTimeout(() => {
        this.xf.disconnect(send);
        ret.disconnect();
      }, 100);
    }
    this.echoSend = new GainNode(ctx, { gain: this.knobs.echo });
    this.delay = new DelayNode(ctx, { maxDelayTime: 4, delayTime });
    const tone = new BiquadFilterNode(ctx, {
      type: "lowpass",
      frequency: 4200,
    });
    const thin = new BiquadFilterNode(ctx, {
      type: "highpass",
      frequency: 180,
    });
    this.feedback = new GainNode(ctx, { gain: feedback });
    this.echoOut = new GainNode(ctx);
    this.xf
      .connect(this.echoSend)
      .connect(this.delay)
      .connect(tone)
      .connect(thin);
    thin.connect(this.feedback).connect(this.delay);
    thin.connect(this.echoOut).connect(this.out);
  }

  /** Makes its player (once the worklet module is loaded): vocals (or the mix) out of 0, the rest out of 1. */
  attach(ctx: AudioContext) {
    const node = new AudioWorkletNode(ctx, "deck-player", {
      numberOfInputs: 0,
      numberOfOutputs: 2,
      outputChannelCount: [2, 2],
    });
    node.connect(this.vox, 0);
    node.connect(this.inst, 1);
    node.port.onmessage = (e: MessageEvent<{ type: string; gen: number }>) => {
      if (e.data.type === "ended" && e.data.gen === this.gen && this.playing) {
        this.playing = false;
        this.brake = null;
        this.roll = null;
        this.onEnded?.();
      }
    };
    this.node = node;
  }

  send(m: PlayerMsg, transfer: Transferable[] = []) {
    this.node?.port.postMessage(m, transfer);
  }

  /** The loop the player should hold, in samples (none for a whole song playing through). */
  sendLoop() {
    const sr = this.track?.buffer.sampleRate ?? 48000;
    this.send({
      type: "loop",
      loop: this.looping
        ? [Math.round(this.region[0] * sr), Math.round(this.region[1] * sr)]
        : null,
    });
  }

  /** Only a loop roll loops: a song (a preview too) plays through once. */
  get looping() {
    return this.roll !== null;
  }

  /** Where it is in the track (s) at context time `t`, loops included. */
  pos(t: number) {
    let raw = this.from + Math.max(0, t - this.t0) * this.rate;
    const b = this.brake;
    if (b && t > b.t0) {
      // Through a brake the speed falls in a straight line to 2%, then stays there.
      const e = Math.min(t, b.t0 + b.dur) - b.t0;
      const r0 = this.rate;
      raw =
        this.from +
        Math.max(0, b.t0 - this.t0) * r0 +
        r0 * e +
        ((0.02 - r0) * e * e) / (2 * b.dur) +
        0.02 * Math.max(0, t - b.t0 - b.dur);
    }
    if (!this.looping) return raw;
    const [s, e] = this.region;
    if (raw < e) return raw;
    return s + ((raw - e) % (e - s));
  }

  /** Re-anchors the position before a change of speed or loop. */
  anchor(t: number) {
    this.from = this.pos(t);
    this.t0 = t;
  }

  get barSec() {
    return (BAR * 60) / this.bpm; // in the track's own seconds
  }

  /** How far through the bar it is (0–1) at `t`. */
  barPhase(t: number) {
    const tr = this.track;
    if (!tr) return 0;
    return ((((this.pos(t) - tr.beat0) / this.barSec) % 1) + 1) % 1;
  }

  /** The speed the platter turns at now (it slows through a brake). */
  speedAt(t: number) {
    if (!this.playing || t < this.t0) return 0;
    if (!this.brake) return this.rate;
    return this.rate * clamp(1 - (t - this.brake.t0) / this.brake.dur, 0, 1);
  }

  /** Stops the sound (fading over 3 ms, at context time `at`, or now). */
  silence(at = 0) {
    if (this.playing)
      this.send({
        type: "stop",
        frame: Math.round(at * (this.node?.context.sampleRate ?? 48000)),
      });
    this.playing = false;
    this.brake = null;
    this.roll = null;
  }
}

/* ---------- the engine ---------- */

type Auto = {
  style: TransitionStyle;
  /** Its lanes (null for a brake). */
  recipe: Recipe | null;
  /** Whether it set the echo to its own (an echo out), to put back after. */
  ownEcho: boolean;
  from: DeckId;
  to: DeckId;
  t0: number;
  dur: number;
  x0: number;
  start: Record<DeckId, Knobs>;
  /** Whether the songs on each deck are split into vocals and the rest. */
  split: Record<DeckId, boolean>;
  done: () => void;
};

/** An auto-mix: the transition it runs; `once` turns it off after it starts. */
export type AutoMix = { style: TransitionStyle; bars: number; once?: boolean };

export class BlendEngine {
  readonly ctx = new AudioContext({ latencyHint: "interactive" });
  readonly master: GainNode;
  readonly analyser: AnalyserNode;
  readonly decks: Record<DeckId, Deck>;
  private readonly verbReturn: GainNode;
  /** The tempo both decks play at: the first deck started sets it. */
  tempo: number | null = null;
  /** The crossfader: 0 is all deck A, 1 all deck B. */
  x = 0;
  curve: Curve = "smooth";
  bassSwap = true;
  echoBeats: (typeof ECHO_BEATS)[number] = 0.5;
  echoFeedback = 0.45;
  /**
   * The person's own echo setting while an echo out or a preview's ending uses its own,
   * to put back once that has rung out (null when nothing has borrowed it).
   */
  private echoHome: {
    beats: (typeof ECHO_BEATS)[number];
    feedback: number;
  } | null = null;
  /** A preview echoing out at its end: its channel's echo and fader before, and when it stops. */
  private ending: {
    id: DeckId;
    echo: number;
    fader: number;
    stopAt: number | null;
  } | null = null;
  volume = 0.85;
  /** Mix into the other deck by itself as a whole song nears its end. */
  autoMix: AutoMix | null = null;
  /** Called when something changes that the page didn't ask for (a song ending, an auto-mix). */
  onChange: (() => void) | null = null;
  /** Key lock: speed changes don't move the pitch. */
  keylock = true;
  /** The last by-ear alignment: which deck, and by how much (null when it couldn't tell). */
  lastAlign: { id: DeckId; ms: number | null } | null = null;
  /** Settles once the decks' players are ready (the worklet module has loaded). */
  readonly ready: Promise<void>;
  private auto: Auto | null = null;

  constructor() {
    const ctx = this.ctx;
    const limiter = new DynamicsCompressorNode(ctx, {
      threshold: -9,
      knee: 6,
      ratio: 10,
      attack: 0.002,
      release: 0.18,
    });
    this.master = new GainNode(ctx, { gain: this.volume });
    this.analyser = new AnalyserNode(ctx, {
      fftSize: 512,
      smoothingTimeConstant: 0.55,
    });
    this.master
      .connect(limiter)
      .connect(this.analyser)
      .connect(ctx.destination);
    // A hall, made from decaying noise: no file to load.
    const verb = new ConvolverNode(ctx, { buffer: impulse(ctx, 2.6) });
    this.verbReturn = new GainNode(ctx, { gain: 0.7 });
    verb.connect(this.verbReturn).connect(this.master);
    this.decks = {
      a: new Deck(ctx, "a", this.master, verb),
      b: new Deck(ctx, "b", this.master, verb),
    };
    for (const id of ["a", "b"] as const) this.applyChannel(id, true);
    this.setX(0, true);
    this.ready = ctx.audioWorklet.addModule(playerUrl).then(() => {
      for (const d of Object.values(this.decks)) d.attach(ctx);
    });
  }

  setAutoMix(m: AutoMix | null) {
    this.autoMix = m;
  }

  other(id: DeckId): DeckId {
    return id === "a" ? "b" : "a";
  }

  load(id: DeckId, track: Track) {
    const d = this.decks[id];
    if (this.auto && (this.auto.from === id || this.auto.to === id))
      this.cancelTransition();
    d.silence();
    d.track = track;
    d.region = [0, track.buffer.duration];
    d.spent = false;
    // The player gets its own copy of the audio (handed over, not shared).
    const chans = Array.from(
      { length: track.buffer.numberOfChannels },
      (_, c) => track.buffer.getChannelData(c).slice(),
    );
    const env = hitMap(track.buffer);
    d.send({ type: "layers", layers: [chans], env }, [
      ...chans.map((c) => c.buffer),
      env.buffer,
    ]);
    // Auto-gain: songs mastered at different levels meet at the same loudness.
    d.knobs = {
      ...d.knobs,
      trim: clamp((TARGET_DB - track.loud) / 12, -1, 1),
      vox: 1,
      inst: 1,
    };
    this.applyChannel(id);
    if (!this.decks[this.other(id)].playing) this.tempo = null;
  }

  /** Puts a better beat grid on a loaded song that isn't playing (from `Track.pending`). */
  regrid(id: DeckId, g: Regrid) {
    const d = this.decks[id];
    const tr = d.track;
    if (!tr || d.playing) return false;
    const bar = (BAR * 60) / g.bpm;
    tr.bpm = g.bpm;
    tr.beat0 = g.beat0;
    tr.phrase0 = g.phrase0;
    tr.grid = g.grid;
    tr.bars = barFeatures(tr.buffer, g.beat0, g.bpm);
    if (!tr.cueSet)
      tr.cue = Math.max(
        0,
        g.beat0 + Math.round((tr.cue - g.beat0) / bar) * bar,
      );
    return true;
  }

  /** Key lock: tempo changes leave the pitch where it is (on by default). */
  setKeylock(on: boolean) {
    this.keylock = on;
    for (const d of Object.values(this.decks)) d.send({ type: "keylock", on });
  }

  /* ----- transport ----- */

  private frame(t: number) {
    return Math.round(t * this.ctx.sampleRate);
  }

  /** The speed and tempo for a deck joining the other at `this.tempo`. */
  private fit(d: Deck) {
    const tr = d.track!;
    if (!tr.bpm || !this.tempo) return { bpm: tr.bpm ?? 120, rate: 1 };
    const own = [tr.bpm, tr.bpm * 2, tr.bpm / 2].reduce((a, b) =>
      Math.abs(Math.log(this.tempo! / b)) < Math.abs(Math.log(this.tempo! / a))
        ? b
        : a,
    );
    return { bpm: own, rate: this.tempo / own };
  }

  /** Plays a deck from `from` (s) at context time `t`; while it's playing, a jump there (crossfaded). */
  private start(d: Deck, t: number, from: number) {
    const tr = d.track!;
    if (this.ending?.id === d.id) this.endOutro();
    // From stopped: an empty echo line, none of the last song's repeats under this one.
    if (!d.playing) d.newEcho(this.echoSec(), this.echoFeedback);
    let at = clamp(from, 0, tr.buffer.duration - 0.01);
    if (d.looping) {
      const [s, e] = d.region;
      if (at >= e || at < s)
        at = s + ((((at - s) % (e - s)) + (e - s)) % (e - s));
    }
    d.sendLoop();
    d.gen++;
    d.send({
      type: "start",
      frame: this.frame(t),
      pos: at * tr.buffer.sampleRate,
      rate: d.rate,
      gen: d.gen,
    });
    d.playing = true;
    d.onEnded = () => {
      if (!this.decks[this.other(d.id)].playing) this.tempo = null;
      this.onChange?.();
    };
    d.t0 = t;
    d.from = at;
  }

  /** Where `d` should be at `t` to land on the same beat of the bar as `o`, from its cue. */
  private aligned(d: Deck, o: Deck, t: number) {
    const tr = d.track!;
    let from = tr.cue + o.barPhase(t) * d.barSec;
    if (d.looping && from >= d.region[1]) from = d.region[0];
    return from;
  }

  /**
   * Fine-tunes by ear where `d` should be at `t` to play over `o`: compares where their
   * kicks land over the next 12 s and moves `d`'s grid by the difference (up to 40 ms),
   * so the correction sticks. Returns the corrected position.
   */
  private byEar(d: Deck, o: Deck, t: number, from: number) {
    const tr = d.track!;
    if (!o.track || !o.playing) return from;
    const off = earOffset(
      { buffer: o.track.buffer, from: o.pos(t), rate: o.rate },
      { buffer: tr.buffer, from, rate: d.rate },
    );
    if (off === null || Math.abs(off) > 40) {
      this.lastAlign = { id: d.id, ms: null };
      return from;
    }
    const delta = (off / 1000) * d.rate;
    shiftGrid(tr, delta);
    this.lastAlign = { id: d.id, ms: off };
    return from + delta;
  }

  /** Starts a deck: from its cue on its own tempo if it's alone, else locked to the other one. */
  play(id: DeckId, from?: number) {
    const d = this.decks[id];
    if (!d.track || d.playing) return;
    void this.ctx.resume();
    const o = this.decks[this.other(id)];
    const t = this.ctx.currentTime + 0.06;
    d.region = [0, d.track.buffer.duration];
    // Started by hand with nothing else playing: a fresh start, both songs in play again.
    if (!o.playing) d.spent = o.spent = false;
    if (o.playing && o.track && this.tempo && d.track.bpm) {
      Object.assign(d, this.fit(d));
      this.start(d, t, this.byEar(d, o, t, this.aligned(d, o, t)));
    } else {
      d.bpm = d.track.bpm ?? 120;
      d.rate = 1;
      if (!this.tempo) this.tempo = d.track.bpm;
      else Object.assign(d, this.fit(d));
      this.start(d, t, from ?? d.track.cue);
    }
    this.applyEcho();
  }

  stop(id: DeckId) {
    this.decks[id].silence(this.ctx.currentTime);
    if (!this.decks[this.other(id)].playing && !this.decks[id].playing) {
      // Nothing plays: the next deck to start sets the tempo again.
      this.tempo = null;
    }
  }

  /** Puts a deck back in step with the other one: on its grid, then by ear. */
  resync(id: DeckId) {
    const d = this.decks[id];
    const o = this.decks[this.other(id)];
    if (!d.playing || !o.playing || !d.track) return;
    const t = this.ctx.currentTime + 0.04;
    // Keep its place in the song: only the bar's phase moves to match.
    const tr = d.track;
    const bar = Math.floor(
      (d.pos(t) - tr.beat0) / d.barSec + 0.5 - o.barPhase(t),
    );
    const roll = d.roll;
    this.start(
      d,
      t,
      this.byEar(d, o, t, tr.beat0 + (bar + o.barPhase(t)) * d.barSec),
    );
    d.roll = roll;
  }

  /** Jumps a deck by whole bars, keeping its place in the bar. */
  beatJump(id: DeckId, bars: number) {
    const d = this.decks[id];
    if (!d.playing || !d.track) return;
    const t = this.ctx.currentTime + 0.03;
    let from = d.pos(t) + bars * d.barSec;
    if (d.looping) {
      const [s, e] = d.region;
      const len = e - s;
      from = s + ((((from - s) % len) + len) % len);
    } else from = clamp(from, 0, d.track.buffer.duration - 0.5);
    this.start(d, t, from);
  }

  /**
   * Clicking the overview: a stopped deck sets its cue there (on the bar); a playing one
   * jumps there, to the same beat of the bar, so it stays in time.
   */
  seek(id: DeckId, sec: number) {
    const d = this.decks[id];
    const tr = d.track;
    if (!tr) return;
    const bar = tr.bpm ? (BAR * 60) / tr.bpm : 2;
    const snap = (s: number) =>
      clamp(
        tr.beat0 + Math.round((s - tr.beat0) / bar) * bar,
        0,
        tr.buffer.duration - bar,
      );
    if (!d.playing) {
      tr.cue = snap(sec);
      tr.cueSet = true;
      return;
    }
    const t = this.ctx.currentTime + 0.03;
    const from = snap(sec) + d.barPhase(t) * d.barSec;
    if (d.roll !== null) this.loopRoll(id, null);
    this.start(d, t, from);
  }

  /**
   * Nudges a deck's beat by `ms` (a short speed bend, like a hand on the platter), and
   * moves its grid along, so the lock keeps the correction.
   */
  nudge(id: DeckId, ms: number, bend = 0.04) {
    const d = this.decks[id];
    const tr = d.track;
    if (!d.playing || !tr) return;
    const t = this.ctx.currentTime + 0.01;
    const delta = ms / 1000;
    const dur = Math.abs(delta) / (bend * d.rate);
    d.anchor(t);
    d.send({
      type: "rate",
      frame: this.frame(t),
      rate: d.rate * (1 + Math.sign(delta) * bend),
    });
    d.send({ type: "rate", frame: this.frame(t + dur), rate: d.rate });
    d.from += delta;
    shiftGrid(tr, delta);
  }

  /** Loops the bar(s) it's in (1, 2 or 4), or lets go of the loop with null. */
  loopRoll(id: DeckId, bars: number | null) {
    const d = this.decks[id];
    if (!d.playing || !d.track) return;
    const t = this.ctx.currentTime;
    d.anchor(t);
    const tr = d.track;
    if (bars === null) {
      d.region = [0, tr.buffer.duration];
      d.roll = null;
    } else {
      const s =
        tr.beat0 + Math.floor((d.from - tr.beat0) / d.barSec) * d.barSec;
      d.region = [
        Math.max(0, s),
        Math.min(tr.buffer.duration, s + bars * d.barSec),
      ];
      d.roll = bars;
    }
    d.sendLoop();
  }

  /** Changes the master tempo; both decks follow, staying in step (and in key, with key lock). */
  setTempo(bpm: number) {
    if (!this.tempo) return;
    const t = this.ctx.currentTime + 0.02;
    this.tempo = clamp(bpm, 50, 220);
    for (const d of Object.values(this.decks)) {
      if (!d.playing) continue;
      d.anchor(t);
      d.rate = this.tempo / d.bpm;
      d.send({ type: "rate", frame: this.frame(t), rate: d.rate });
    }
    this.applyEcho();
  }

  /** Puts a song's split into vocals and instrumental on its deck, seamlessly if it's playing. */
  setStems(id: DeckId, vocals: AudioBuffer) {
    const d = this.decks[id];
    const tr = d.track;
    if (!tr) return;
    const st = splitWith(tr.buffer, vocals);
    tr.peaks.vocals = peaksOfChannels(st.vocals, tr.buffer.sampleRate);
    tr.split = true;
    d.send(
      { type: "layers", layers: [st.vocals, st.inst] },
      [...st.vocals, ...st.inst].map((c) => c.buffer),
    );
    // A vocal blend brings a song in where its singer starts, unless the person chose.
    if (!tr.cueSet) {
      const v = vocalCue(tr);
      if (v !== null) tr.cue = v;
    }
  }

  /* ----- the mixer ----- */

  /** Sets a channel knob, as the person does (an automatic transition lets go). */
  setKnob(id: DeckId, k: keyof Knobs, v: number) {
    this.cancelTransition();
    this.decks[id].knobs[k] = clamp(v, BIPOLAR[k] ? -1 : 0, 1);
    this.applyChannel(id);
  }

  setKill(id: DeckId, band: Band, on: boolean) {
    this.cancelTransition();
    this.decks[id].kills[band] = on;
    this.applyChannel(id);
  }

  private applyChannel(id: DeckId, now = false) {
    const d = this.decks[id];
    const k = d.knobs;
    const t = this.ctx.currentTime;
    const tc = now ? 0.001 : 0.018;
    d.trim.gain.setTargetAtTime(10 ** ((k.trim * 12) / 20), t, tc);
    d.vox.gain.setTargetAtTime(k.vox ** 1.6, t, tc);
    d.inst.gain.setTargetAtTime(k.inst ** 1.6, t, tc);
    for (const band of ["lo", "mid", "hi"] as const) {
      const v = k[band];
      const db = d.kills[band] ? -48 : v < 0 ? v * 26 : v * 6;
      d.eq[band].gain.setTargetAtTime(db, t, tc);
    }
    // The filter: off in the middle, low-pass sweeping down to the left, high-pass up to the right.
    const f = k.filter;
    const lp = f < -0.02 ? 20000 * (160 / 20000) ** -f : 22000;
    const hp = f > 0.02 ? 20 * (6000 / 20) ** f : 10;
    d.lp.frequency.setTargetAtTime(lp, t, 0.025);
    d.hp.frequency.setTargetAtTime(hp, t, 0.025);
    const q = 0.7 + 4.5 * Math.abs(f) ** 1.5; // a little resonance as it sweeps
    d.lp.Q.setTargetAtTime(f < -0.02 ? q : 0.7, t, 0.025);
    d.hp.Q.setTargetAtTime(f > 0.02 ? q : 0.7, t, 0.025);
    d.fader.gain.setTargetAtTime(k.fader ** 1.6, t, tc);
    d.echoSend.gain.setTargetAtTime(k.echo, t, tc);
    d.verbSend.gain.setTargetAtTime(k.verb * 0.9, t, tc);
  }

  /** Moves the crossfader. */
  setX(x: number, now = false, gains?: [number, number]) {
    this.x = clamp(x, 0, 1);
    const t = this.ctx.currentTime;
    const k = now ? 0.001 : 0.01;
    // A transition sets the two volumes itself (an overlap keeps both at full, which no
    // crossfader curve does).
    const [ga, gb] = gains ?? curveGains(this.curve, this.x);
    this.decks.a.xf.gain.setTargetAtTime(ga, t, k);
    this.decks.b.xf.gain.setTargetAtTime(gb, t, k);
    // The bass hands over at the middle, so two kicks never pile up (when switched on,
    // and unless a transition is doing the EQ itself).
    const swap = this.bassSwap && !this.auto;
    this.decks.a.swap.gain.setTargetAtTime(
      swap && this.x > 0.5 ? -26 : 0,
      t,
      0.05,
    );
    this.decks.b.swap.gain.setTargetAtTime(
      swap && this.x <= 0.5 ? -26 : 0,
      t,
      0.05,
    );
  }

  /** The crossfader, moved by the person. */
  moveX(x: number) {
    this.cancelTransition();
    this.setX(x);
  }

  setCurve(c: Curve) {
    this.curve = c;
    this.setX(this.x);
  }

  setBassSwap(on: boolean) {
    this.bassSwap = on;
    this.setX(this.x);
  }

  setVolume(v: number) {
    this.volume = clamp(v, 0, 1);
    this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
  }

  /** The person's echo setting: its length in beats, and how much each repeat feeds back. */
  setEcho(beats: (typeof ECHO_BEATS)[number] | null, feedback?: number) {
    if (this.echoHome) {
      // Set by hand while something else had it: that becomes the setting to put back.
      if (beats !== null) this.echoHome.beats = beats;
      if (feedback !== undefined)
        this.echoHome.feedback = clamp(feedback, 0, 0.9);
    }
    this.tuneEcho(beats, feedback);
  }

  private tuneEcho(
    beats: (typeof ECHO_BEATS)[number] | null,
    feedback?: number,
  ) {
    if (beats !== null) this.echoBeats = beats;
    if (feedback !== undefined) this.echoFeedback = clamp(feedback, 0, 0.9);
    this.applyEcho();
  }

  /** An echo out's or a preview ending's own echo: `beats` long, at least `feedback`. */
  private borrowEcho(
    beats: (typeof ECHO_BEATS)[number] | null,
    feedback: number,
  ) {
    const home = (this.echoHome ??= {
      beats: this.echoBeats,
      feedback: this.echoFeedback,
    });
    this.tuneEcho(beats, Math.max(home.feedback, feedback));
  }

  /** Puts the person's echo back, `ms` from now, unless something still uses its own. */
  private returnEcho(ms: number) {
    window.setTimeout(() => {
      const home = this.echoHome;
      if (!home || this.auto?.ownEcho || this.ending) return;
      this.echoHome = null;
      this.tuneEcho(home.beats, home.feedback);
    }, ms);
  }

  /** The echo's delay in seconds, at the current tempo. */
  private echoSec() {
    return Math.min(3.9, (this.echoBeats * 60) / (this.tempo ?? 120));
  }

  private applyEcho() {
    const t = this.ctx.currentTime;
    const sec = this.echoSec();
    for (const d of Object.values(this.decks)) {
      d.delay.delayTime.setTargetAtTime(sec, t, 0.05);
      d.feedback.gain.setTargetAtTime(this.echoFeedback, t, 0.05);
    }
  }

  /** The deck the mix is mostly on. */
  get lead(): DeckId {
    return this.x < 0.5 ? "a" : "b";
  }

  /* ----- transitions ----- */

  /**
   * When a transition from the lead deck would start: its next phrase on a whole song
   * (8 bars, where songs change section), its next bar on a preview. Context time.
   */
  private nextStart(lead: Deck, t: number) {
    const tr = lead.track!;
    const unit = (tr.full ? PHRASE : 1) * lead.barSec;
    const origin = tr.full ? tr.phrase0 : tr.beat0;
    const p = lead.pos(t);
    let next = origin + Math.ceil((p - origin) / unit) * unit;
    if ((next - p) / lead.rate < 0.15) next += unit;
    return t + (next - p) / lead.rate;
  }

  /**
   * Hands the mix over to the other deck in `style`, across `bars` bars where the style
   * takes a length, from the lead's next phrase (or bar). The incoming song starts from
   * its cue right on that downbeat if it isn't playing; the one left behind stops.
   */
  transition(
    style: TransitionStyle,
    bars: number,
    done: () => void,
    at?: number,
    inFrom?: number,
    recipe: Recipe | null = RECIPES[style],
  ) {
    const from = this.lead;
    const to = this.other(from);
    const dIn = this.decks[to];
    if (!dIn.track) return false;
    this.cancelTransition();
    this.endOutro();
    void this.ctx.resume();
    if (!this.decks[from].playing) this.play(from);
    const lead = this.decks[from];
    const t = this.ctx.currentTime;
    const barSec = (BAR * 60) / (this.tempo ?? 120);
    const beatSec = barSec / BAR;
    let t0 = at !== undefined && at > t + 0.05 ? at : this.nextStart(lead, t);
    let dur = bars * barSec;
    if (style === "brake") recipe = null;
    if (style === "cut" || (recipe?.volume === "cut" && bars <= 0)) dur = 0.02;
    if (style === "brake") {
      // Two beats of braking, from beat 3 of the bar before, so the new song lands on the downbeat.
      dur = 2 * beatSec;
      t0 = Math.max(t + 0.05, t0 - dur);
      lead.anchor(t);
      lead.brake = { t0, dur };
      // A brake is a record slowing down: the pitch falls with it, key lock or not.
      lead.send({
        type: "brake",
        frame: this.frame(t0),
        frames: Math.round(dur * this.ctx.sampleRate),
        to: 0.02,
      });
    }
    // The incoming song starts from its cue on the downbeat it's heard from: the start
    // of the blend, or the switch for the styles that cut over.
    let own = false;
    if (!dIn.playing) {
      const at = !recipe || recipe.volume === "cut" ? t0 + dur : t0;
      dIn.region = [0, dIn.track.buffer.duration];
      const fit =
        this.tempo && dIn.track.bpm
          ? this.fit(dIn)
          : { bpm: dIn.track.bpm ?? 120, rate: 1 };
      // The songs never play together in a cut, a brake or an echo: one far from the
      // other's tempo comes in on the beat at its own, rather than stretched out of shape.
      // Beatmatching switched off, it always does.
      own =
        recipe?.beatmatch === false ||
        (at !== t0 && Math.abs(fit.rate - 1) > OWN_TEMPO);
      Object.assign(dIn, own ? { bpm: dIn.track.bpm ?? 120, rate: 1 } : fit);
      // Over a blend, where the two will play together, the kicks are lined up by ear too.
      this.start(
        dIn,
        at,
        at === t0 && !own
          ? this.byEar(dIn, lead, at, inFrom ?? dIn.track.cue)
          : (inFrom ?? dIn.track.cue),
      );
    }
    // The incoming channel starts clean (its fader up, EQ flat, no sends).
    dIn.knobs = {
      ...dIn.knobs,
      hi: 0,
      mid: 0,
      lo: 0,
      filter: 0,
      echo: 0,
      verb: 0,
      fader: 1,
      vox: 1,
      inst: 1,
    };
    dIn.kills = { hi: false, mid: false, lo: false };
    // An echo out sets the delay to its own length (and enough feedback to ring).
    const ownEcho = recipe?.fx === "echoHalf" || recipe?.fx === "echoBeat";
    if (ownEcho) this.borrowEcho(recipe?.fx === "echoHalf" ? 0.5 : 1, 0.55);
    this.auto = {
      style,
      recipe,
      ownEcho,
      from,
      to,
      t0,
      dur,
      x0: this.x,
      start: { a: { ...this.decks.a.knobs }, b: { ...this.decks.b.knobs } },
      split: { a: !!this.decks.a.track?.split, b: !!this.decks.b.track?.split },
      done: () => {
        this.stop(from);
        this.decks[from].spent = true;
        // Song 2 came in at its own tempo: from here on that's the tempo.
        if (own && dIn.playing) {
          this.tempo = dIn.bpm;
          this.applyEcho();
        }
        // The outgoing channel is left as it was found, ready for the next song.
        this.decks[from].knobs = {
          ...this.decks[from].knobs,
          hi: 0,
          mid: 0,
          lo: 0,
          filter: 0,
          echo: 0,
          verb: 0,
          fader: 1,
          vox: 1,
          inst: 1,
        };
        this.applyChannel(from);
        // Once what's in the delay has rung out.
        if (ownEcho) this.returnEcho(4000);
        done();
      },
    };
    this.applyStyle(0);
    this.schedule(this.auto);
    return true;
  }

  /**
   * The moments that must land right on the beat are set in audio time, ahead of the
   * frames: the bass changing hands and the last downbeat's cut.
   */
  private schedule(a: Auto) {
    const r = a.recipe;
    if (!r) return;
    const out = this.decks[a.from];
    const inn = this.decks[a.to];
    const tc = 0.004;
    const sw = swapAt(r);
    if (sw !== null) {
      const t = a.t0 + sw * a.dur;
      const db = (v: number) => (v < 0 ? v * 26 : v * 6);
      out.eq.lo.gain.setTargetAtTime(out.kills.lo ? -48 : -26, t, tc);
      inn.eq.lo.gain.setTargetAtTime(db(0), t, tc);
      if (r.eq === "vocals" && a.split[a.to])
        inn.inst.gain.setTargetAtTime(1, t, tc);
    }
    const tEnd = a.t0 + a.dur;
    if (cutsOut(r)) {
      out.xf.gain.setTargetAtTime(0, tEnd, tc);
      out.echoSend.gain.setTargetAtTime(0, tEnd, tc);
      out.verbSend.gain.setTargetAtTime(0, tEnd, tc);
    }
    if (r.volume === "cut") inn.xf.gain.setTargetAtTime(1, tEnd, 0.002);
  }

  cancelTransition() {
    const a = this.auto;
    if (!a) return;
    this.auto = null;
    const lead = this.decks[a.from];
    const t = this.ctx.currentTime;
    if (lead.brake && lead.playing) {
      // Let go of a brake halfway: back up to speed.
      lead.anchor(t);
      lead.brake = null;
      lead.send({ type: "clear" });
      lead.send({ type: "rate", frame: this.frame(t), rate: lead.rate });
    }
    // An incoming song that hadn't been heard yet doesn't start after all.
    const dIn = this.decks[a.to];
    if (dIn.playing && dIn.t0 > t + 0.02) this.stop(a.to);
    // Nothing scheduled ahead is left to happen.
    for (const d of [lead, dIn]) {
      for (const prm of [
        d.eq.lo.gain,
        d.inst.gain,
        d.xf.gain,
        d.echoSend.gain,
        d.verbSend.gain,
      ])
        prm.cancelScheduledValues(t);
    }
    // The knobs go back to where they were before it: none of its echo, filter or EQ
    // is left on a channel, for the next play or the next song loaded there.
    this.decks[a.from].knobs = { ...a.start[a.from] };
    this.decks[a.to].knobs = { ...a.start[a.to] };
    this.applyChannel(a.from);
    this.applyChannel(a.to);
    this.setX(this.x);
    if (a.ownEcho) this.returnEcho(0);
  }

  /** How far the running transition is (0–1), or null. */
  get progress(): number | null {
    const a = this.auto;
    return a ? clamp((this.ctx.currentTime - a.t0) / a.dur, 0, 1) : null;
  }

  /** Seconds until the running transition starts (0 once it has). */
  get startsIn(): number {
    const a = this.auto;
    return a ? Math.max(0, a.t0 - this.ctx.currentTime) : 0;
  }

  /**
   * Plays a planned mix (lib/mixplan) of deck A into deck B: A from a phrase before the
   * transition (or from the top; a preview from its first bar), the transition on the
   * planned bar of A, and B coming in on its planned bar, through to its end (a
   * preview's last bars echo out).
   */
  playPlan(
    p: { style: TransitionStyle; bars: number; outAt: number; inAt: number },
    from: "near" | "top",
    done: () => void,
    recipe: Recipe | null = RECIPES[p.style],
  ) {
    const a = this.decks.a;
    const b = this.decks.b;
    if (!a.track || !b.track || !a.track.bpm) return false;
    const now = this.ctx.currentTime;
    this.autoMix = null;
    this.cancelTransition();
    a.silence(now);
    b.silence(now);
    this.tempo = null;
    const barA = (BAR * 60) / a.track.bpm;
    const start =
      !a.track.full || from === "top"
        ? a.track.cue
        : Math.max(a.track.cue, p.outAt - PHRASE * barA);
    this.play("a", Math.min(start, p.outAt));
    const at = a.t0 + (p.outAt - a.from) / a.rate;
    return this.transition(
      p.style,
      Math.max(1, p.bars),
      done,
      at,
      p.inAt,
      recipe,
    );
  }

  /** The deck the running transition mixes out of. */
  get mixFrom(): DeckId | null {
    return this.auto?.from ?? null;
  }

  /** How many bars the running transition lasts (0 for a cut or a brake). */
  get bars(): number {
    const a = this.auto;
    return a ? Math.round(a.dur / ((BAR * 60) / (this.tempo ?? 120))) : 0;
  }

  get transitioning(): TransitionStyle | null {
    return this.auto?.style ?? null;
  }

  /** Once a frame: carries a transition along, or starts an auto-mix. Returns its progress. */
  tick(): number | null {
    const a = this.auto;
    if (!a) {
      this.maybeAutoMix();
      if (!this.auto) this.outro();
      return null;
    }
    const p = (this.ctx.currentTime - a.t0) / a.dur;
    if (p < 0) return 0;
    this.lockBeats(a);
    this.applyStyle(Math.min(1, p));
    if (p >= 1) {
      this.auto = null;
      this.setX(this.x);
      a.done();
      return null;
    }
    return p;
  }

  /** When the beat lock next listens (context time). */
  private lockAt = 0;

  /**
   * Keeps the two songs' beats together while they play over each other. Their tempos
   * are matched from measurements, and a hundredth of a percent out is 30 ms apart
   * after a long blend: two kicks where there should be one. So every two bars it hears
   * where both songs' kicks land over the next few seconds and eases the new song back
   * on, a 1% speed bend too small to hear.
   */
  private lockBeats(a: Auto) {
    const r = a.recipe;
    if (!r?.beatmatch || r.volume === "cut") return;
    const t = this.ctx.currentTime;
    if (t < this.lockAt) return;
    const out = this.decks[a.from];
    const inn = this.decks[a.to];
    const barSec = (BAR * 60) / (this.tempo ?? 120);
    this.lockAt = t + 2 * barSec;
    if (!out.track || !inn.track || !out.playing || !inn.playing) return;
    if (out.brake || out.roll !== null || inn.roll !== null) return;
    // From a beat in, until a bar from the end (by then the old song is nearly gone).
    if (t < inn.t0 + 0.5 || t > a.t0 + a.dur - barSec) return;
    const at = t + 0.05;
    const off = earOffset(
      { buffer: out.track.buffer, from: out.pos(at), rate: out.rate },
      { buffer: inn.track.buffer, from: inn.pos(at), rate: inn.rate },
      6,
    );
    // Under 3 ms is as tight as ears can tell; past 35, it's misheard, not drifting.
    if (off === null || Math.abs(off) < 3 || Math.abs(off) > 35) return;
    const bend = 0.01;
    this.nudge(a.to, off * inn.rate, bend);
    // Not to listen again until the bend is over (it would hear it half done).
    this.lockAt = Math.max(this.lockAt, t + Math.abs(off) / 1000 / bend + 0.5);
  }

  /**
   * A preview's ending: it would stop dead at 30 s, mid-bar, so its last bars echo out
   * and it stops on the bar line, the delay ringing on after it.
   */
  private outro() {
    const t = this.ctx.currentTime;
    const e = this.ending;
    if (e?.stopAt != null) {
      if (this.decks[e.id].playing && t >= e.stopAt) {
        this.stop(e.id);
        this.decks[e.id].spent = true;
        this.onChange?.();
      }
      // Once it's quiet, the channel is put back as it was, ready for the next song.
      if (t >= e.stopAt + 0.25) this.endOutro();
      return;
    }
    for (const d of Object.values(this.decks)) {
      const tr = d.track;
      if (!d.playing || !tr || tr.full || d.roll !== null || d.brake) continue;
      if (t < d.t0 || (e && e.id !== d.id)) continue;
      const win = (OUTRO_BARS * d.barSec) / d.rate;
      const left = (tr.loopEnd - d.pos(t)) / d.rate;
      if (left > win || left < -0.5) {
        // Not there yet (or jumped back out of it).
        if (e) this.endOutro();
        continue;
      }
      const end = (this.ending ??= {
        id: d.id,
        echo: d.knobs.echo,
        fader: d.knobs.fader,
        stopAt: null,
      });
      const p = 1 - left / win;
      if (p < 1) {
        if (!this.echoHome) this.borrowEcho(null, 0.6);
        d.knobs.echo = lerp(end.echo, 0.95, ramp(p, 0.45, 0.95));
      } else {
        // The downbeat: the channel is cut, what's in the delay rings out.
        d.knobs.echo = 0;
        d.knobs.fader = 0;
        end.stopAt = t + 0.04;
      }
      this.applyChannel(d.id);
    }
  }

  /** Puts the channel of a preview that echoed out back as it was. */
  private endOutro() {
    const e = this.ending;
    if (!e) return;
    this.ending = null;
    const d = this.decks[e.id];
    d.knobs = { ...d.knobs, echo: e.echo, fader: e.fader };
    this.applyChannel(e.id);
    this.returnEcho(4000);
  }

  /**
   * Auto-mix: on the last phrase of the lead's whole song from which the transition
   * still ends before its music does, mix into the other deck's song. (Turned on too
   * late for that, it takes as long a blend as still fits, in 4-bar steps.)
   */
  private maybeAutoMix() {
    const m = this.autoMix;
    if (!m) return;
    const id = this.lead;
    const d = this.decks[id];
    const o = this.decks[this.other(id)];
    // Not back into a song that's already had its turn (two previews would go round
    // and round): the other deck needs a new one.
    if (
      !d.playing ||
      !d.track ||
      d.roll !== null ||
      !o.track ||
      o.playing ||
      o.spent
    )
      return;
    const t = this.ctx.currentTime;
    if (t < d.t0) return;
    const barSec = (BAR * 60) / (this.tempo ?? 120);
    const style = TRANSITIONS.find((s) => s.id === m.style);
    const bars = style?.bars === null ? 1 : m.bars;
    const wait = this.nextStart(d, t) - t;
    // From the next phrase to the end of the music, in real seconds.
    const end = d.track.full ? d.track.end : d.track.loopEnd;
    const after = (end - d.pos(t)) / d.rate - wait;
    if (after - PHRASE * barSec >= bars * barSec) return; // a later phrase still fits
    const fits =
      after >= bars * barSec
        ? m.bars
        : Math.max(4, Math.floor(after / barSec / 4) * 4);
    if (m.once) this.autoMix = null;
    this.transition(m.style, fits, () => this.onChange?.());
    this.onChange?.();
  }

  /** The controls at `p` (0–1) through the transition. */
  private applyStyle(p: number) {
    const a = this.auto!;
    const out = this.decks[a.from].knobs;
    const inn = this.decks[a.to].knobs;
    const ctx: PlanCtx = {
      x0: a.x0,
      xTo: a.to === "b" ? 1 : 0,
      beat: 1 / (BAR * this.bars || 1),
      start: a.start[a.from],
      split: { from: a.split[a.from], to: a.split[a.to] },
    };
    if (!a.recipe) {
      this.setX(brakeAt(p, ctx));
      return;
    }
    const plan = recipeAt(a.recipe, p, ctx);
    // The outgoing side starts from wherever the crossfader had it.
    const g0 = curveGains(this.curve, a.x0)[a.from === "a" ? 0 : 1];
    const gOut = plan.gains[0] * g0;
    const gIn = plan.gains[1];
    this.setX(plan.x, false, a.from === "a" ? [gOut, gIn] : [gIn, gOut]);
    Object.assign(out, plan.out);
    Object.assign(inn, plan.inn);
    this.applyChannel(a.from);
    this.applyChannel(a.to);
    // Its channel is cut on the last downbeat, then its fader left as it was.
    if (p >= 1) out.fader = a.start[a.from].fader;
  }

  /* ----- for the meters and the backdrop ----- */

  /** Low, mid and high levels 0–1 of the mix. */
  bands(): [number, number, number] {
    const bins = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(bins);
    const avg = (a: number, b: number) => {
      let s = 0;
      for (let i = a; i < b; i++) s += bins[i];
      return s / (b - a) / 255;
    };
    return [avg(1, 5), avg(5, 40), avg(40, 120)];
  }

  /** A deck's level (0–1) after its fader. */
  level(id: DeckId) {
    const d = this.decks[id];
    if (!d.playing) return 0;
    const bins = new Uint8Array(d.analyser.frequencyBinCount);
    d.analyser.getByteTimeDomainData(bins);
    let s = 0;
    for (const v of bins) s += ((v - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(s / bins.length) * 3.4);
  }

  close() {
    this.decks.a.silence();
    this.decks.b.silence();
    void this.ctx.close();
  }
}

type PlanCtx = {
  /** The crossfader where it started, and where it ends (the incoming side). */
  x0: number;
  xTo: number;
  /** One beat, as a share of the transition. */
  beat: number;
  /** The outgoing channel's knobs when it started. */
  start: Knobs;
  /** Whether each song is split into vocals and the rest. */
  split: { from: boolean; to: boolean };
};

/** A brake at `p` (0–1): the crossfader switches when the record has stopped. */
function brakeAt(p: number, c: PlanCtx) {
  return p >= 1 ? c.xTo : c.x0;
}

/** Roughly how loud (0–1) a channel's vocals, low end and highs are, from its knobs. */
function bandsOf(k: Knobs, xf: number, split: boolean) {
  const eq = (v: number) =>
    v <= -0.99 ? 0 : v < 0 ? 10 ** ((v * 26) / 20) : 1;
  const hp = k.filter > 0 ? k.filter : 0;
  const lp = k.filter < 0 ? -k.filter : 0;
  const g = xf * k.fader ** 1.6;
  const inst = split ? k.inst : 1;
  return {
    vocals:
      g *
      eq(k.mid) *
      (split ? k.vox : 1) *
      clamp(1 - Math.max(0, hp - 0.35) * 2, 0, 1) *
      clamp(1 - Math.max(0, lp - 0.35) * 2, 0, 1),
    low: g * inst * eq(k.lo) * clamp(1 - hp * 2.6, 0, 1),
    high: g * inst * eq(k.hi) * clamp(1 - lp * 2.6, 0, 1),
  };
}

/** What's heard of each song at `p` through a transition, for drawing it. */
export function levelsAt(
  style: TransitionStyle,
  p: number,
  split: { from: boolean; to: boolean },
  bars: number,
  recipe: Recipe | null = RECIPES[style],
) {
  const c: PlanCtx = {
    x0: 0,
    xTo: 1,
    beat: 1 / (BAR * Math.max(1, bars)),
    start: NEUTRAL,
    split,
  };
  if (!recipe) {
    const [ga, gb] = curveGains("smooth", brakeAt(p, c));
    return {
      out: bandsOf(NEUTRAL, ga, split.from),
      inn: bandsOf(NEUTRAL, gb, split.to),
    };
  }
  const r = recipeAt(recipe, p, c);
  return {
    out: bandsOf({ ...NEUTRAL, ...r.out }, r.gains[0], split.from),
    inn: bandsOf({ ...NEUTRAL, ...r.inn }, r.gains[1], split.to),
  };
}

/** The two channels' gains for a crossfader position, in each curve. */
function curveGains(curve: Curve, x: number): [number, number] {
  if (curve === "linear") return [1 - x, x];
  if (curve === "sharp") {
    // A scratch curve: both full across the middle, cutting in at the very ends.
    return [clamp((1 - x) / 0.08, 0, 1), clamp(x / 0.08, 0, 1)];
  }
  return [Math.cos((x * Math.PI) / 2), Math.sin((x * Math.PI) / 2)];
}

/** A stereo impulse for the reverb: noise dying away, a little darker as it goes. */
function impulse(ctx: BaseAudioContext, seconds: number) {
  const len = Math.round(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const ch = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      lp += (Math.random() * 2 - 1 - lp) * (0.9 - 0.75 * t);
      ch[i] = lp * (1 - t) ** 3.2;
    }
  }
  return buf;
}

/** Semitones a change of speed moves the pitch by. */
export const semitones = (rate: number) => 12 * Math.log2(rate);

export { keyAfter, keyMatch, type Match } from "./camelot";
