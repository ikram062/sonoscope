/**
 * Beat grid of public/soundtrack.wav (built by capture/soundtrack.ts): "Tech"
 * by Kulakovka (Pixabay), 118 BPM, entered two bars before its drop so that
 * beat 8 below is the drop. Beat 0 is a downbeat; every 4th beat after it is too.
 *
 * Measured from onset autocorrelation across the track: 118.0 BPM, drift under 10 ms over 2 minutes.
 */

export const BPM = 118;
/** Seconds per beat. */
export const BEAT = 60 / BPM;
/** Time of beat 0 (seconds, in soundtrack.wav and in the composition). */
export const OFFSET = 0.5915;
export const BEATS_PER_BAR = 4;

/** Time (s) of beat n. */
export const beat = (n: number) => OFFSET + BEAT * n;
/** Time (s) of the downbeat of bar k (bar 0 starts at beat 0). */
export const bar = (k: number) => beat(k * BEATS_PER_BAR);
/** Frame of beat n at the given fps. */
export const beatFrame = (n: number, fps: number) => Math.round(beat(n) * fps);
