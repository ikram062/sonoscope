/**
 * The beat of a full song played through Spotify, whose audio a page can't listen to:
 * the tempo (measured on the catalogue preview), and where the beats fall, found in
 * the preview's kicks and carried into the song by where the preview sits in it
 * (the lyrics sync, ~0.3 s). Good enough for light to move with; not for DJing.
 */
import { previewSync, previewTempoKey, type SongHit } from "./lyrics-api";

export type Groove = {
  bpm: number;
  /** A beat's time in the song (s), or null when it couldn't be placed. */
  beat: number | null;
};

const HOP = 512;

/** The time (s, mod one beat) the preview's kicks line up on at `bpm`. */
async function previewBeat(url: string, bpm: number): Promise<number | null> {
  const bytes = await fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null));
  if (!bytes) return null;
  return beatOffset(await new OfflineAudioContext(1, 1, 22050).decodeAudioData(bytes), bpm);
}

/** Where (s, mod one beat) the kicks of `audio` line up on a grid at `bpm`; null if none. */
export function beatOffset(audio: AudioBuffer, bpm: number): number | null {
  const sr = audio.sampleRate;
  const x = audio.getChannelData(0);
  // The low end's energy per hop (a one-pole low-pass near 150 Hz), and its rises: kicks.
  const a = 1 - Math.exp((-2 * Math.PI * 150) / sr);
  const frames = Math.floor(x.length / HOP);
  const rise = new Float32Array(frames);
  let lp = 0;
  let last = 0;
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = f * HOP; i < (f + 1) * HOP; i++) {
      lp += a * (x[i] - lp);
      e += lp * lp;
    }
    e = Math.sqrt(e / HOP);
    rise[f] = Math.max(0, e - last);
    last = e;
  }
  // Every phase of one beat, scored by the kicks on its grid.
  const hop = HOP / sr;
  const period = 60 / bpm;
  let best = 0;
  let bestScore = -1;
  for (let ph = 0; ph < period; ph += hop) {
    let s = 0;
    for (let t = ph; t < frames * hop; t += period) s += rise[Math.round(t / hop)] ?? 0;
    if (s > bestScore) [best, bestScore] = [ph, s];
  }
  return bestScore > 0 ? best : null;
}

const grooves = new Map<string, Promise<Groove | null>>();

/** The song's groove, or null without a tempo. Cached per preview. */
export function grooveOf(song: SongHit): Promise<Groove | null> {
  const url = song.preview;
  if (!url) return Promise.resolve(null);
  let job = grooves.get(url);
  if (!job) {
    job = (async () => {
      const tempo = await previewTempoKey(song);
      const bpm = tempo?.bpm;
      if (!bpm) return null;
      const [offset, beat] = await Promise.all([
        previewSync(song).catch(() => null),
        previewBeat(url, bpm).catch(() => null),
      ]);
      return { bpm, beat: offset !== null && beat !== null ? offset + beat : null };
    })();
    grooves.set(url, job);
  }
  return job;
}
