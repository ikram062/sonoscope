/**
 * The edit, in beats of the music (see beats.ts, 118 BPM). Every cut and every
 * caption entrance lands on a beat; every scene change lands on a bar line.
 *
 *   0       title         beat 0
 *   4.7 s   landing       beat 8    (the drop)
 *   8.7 s   sign in       beat 16
 *  12.8 s   upload        beat 24
 *  18.9 s   analysis      beat 36
 *  25.0 s   sample        beat 48   (the loop plays from beat 50)
 *  31.1 s   details       beat 60   (why, A/B, re-score, download)
 *  37.2 s   stems         beat 72   (the Stem Separator)
 *  43.3 s   library       beat 84
 *  47.4 s   plans         beat 92   (pricing and account)
 *  51.4 s   end card      beat 100  (the outro's first hit)
 *  59.6 s   final hit     beat 116
 *  62.0 s   end           the final hit has rung out
 */
import { beat } from "./beats";

export const FPS = 60;

/** Beat (index) at which each scene's cut lands. */
export const CUTS = {
  title: 0,
  landing: 8,
  signin: 16,
  upload: 24,
  analysis: 36,
  sample: 48,
  details: 60,
  stems: 72,
  library: 84,
  plans: 92,
  end: 100,
  final: 116,
} as const;

export type SceneKey = Exclude<keyof typeof CUTS, "final">;
export const ORDER: SceneKey[] = [
  "title", "landing", "signin", "upload", "analysis", "sample", "details", "stems", "library", "plans", "end",
];

/**
 * Length of the transition INTO each scene, in frames at 60 fps: 1.0 s
 * between app scenes, 1.2 s out of the title and into the end card.
 */
export const XF: Record<Exclude<SceneKey, "title">, number> = {
  landing: 72,
  signin: 60,
  upload: 60,
  analysis: 60,
  sample: 60,
  details: 60,
  stems: 60,
  library: 60,
  plans: 60,
  end: 72,
};

/** Frame of beat n. */
export const f = (beatIndex: number) => Math.round(beat(beatIndex) * FPS);

/** The final hit rings for 2.4 s; the composition ends with soundtrack.wav (capture/soundtrack.ts: END). */
export const DURATION = Math.round((beat(CUTS.final) + 2.4) * FPS);

/**
 * With TransitionSeries, scene i+1 starts XF frames before scene i ends.
 * Centre every transition on its cut: scene i+1 starts at cut − XF/2.
 */
export function sceneStart(key: SceneKey) {
  return key === "title" ? 0 : f(CUTS[key]) - XF[key] / 2;
}

export function sceneDuration(key: SceneKey) {
  const i = ORDER.indexOf(key);
  const next = ORDER[i + 1];
  const end = next ? sceneStart(next) + XF[next as Exclude<SceneKey, "title">] : DURATION;
  return end - sceneStart(key);
}

/** Frame of beat n, local to the scene `key`. */
export const local = (key: SceneKey, beatIndex: number) => f(beatIndex) - sceneStart(key);
