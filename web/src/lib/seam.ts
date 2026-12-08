/**
 * How smoothly a loop wraps, musically: does the jump from its end back to its
 * start sound like the song's own bar changes?
 *
 * At the wrap, the loop's last beat takes the place of the beat that comes
 * before its start in the song (and its first beat takes the place of the beat
 * after its end). If either swap is no bigger than the change from one bar to
 * the next inside the loop, the wrap sounds like the music carrying on.
 *
 * Returns the ratio wrap / typical-bar-change: ~1 or below is seamless, around
 * 2 a noticeable change, 3+ a jump. (Validated against real songs: the picks
 * land at 0.9-1.3; the worst 4-bar windows of a song reach 5-6.)
 */

const BANDS = 16;
const FLOOR = 0.08; // a minimum "bar change", so a near-static loop doesn't inflate the ratio

export const SEAM_SMOOTH = 1.6;
export const SEAM_JUMP = 3;

/** In-place radix-2 FFT (re, im of length 2^k). */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Log energy in 16 log-spaced bands (60 Hz-11 kHz) of one window. */
function bands(x: Float32Array, sr: number): Float64Array {
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < x.length; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1)));
  fft(re, im);
  const out = new Float64Array(BANDS);
  const lo = Math.log(60);
  const step = (Math.log(11000) - lo) / BANDS;
  for (let k = 1; k <= n / 2; k++) {
    const f = (k * sr) / n;
    const b = Math.floor((Math.log(f) - lo) / step);
    if (b >= 0 && b < BANDS) out[b] += re[k] * re[k] + im[k] * im[k];
  }
  for (let b = 0; b < BANDS; b++) out[b] = Math.log10(out[b] + 1e-9 * x.length);
  return out;
}

const dist = (p: Float64Array, q: Float64Array) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) s += (p[i] - q[i]) ** 2;
  return Math.sqrt(s / p.length);
};

/**
 * `window(t0, n)`: n samples of the mix (as heard) from sample t0, or null when
 * out of range. `downbeats`: the bar lines in samples, from the loop's start
 * to its end inclusive. `beat`: one beat in samples.
 */
export function seamRatio(
  window: (t0: number, n: number) => Float32Array | null,
  downbeats: number[],
  beat: number,
  sr: number,
): number | null {
  if (downbeats.length < 2 || beat < 64) return null;
  const w = Math.round(beat);
  const feat = (t0: number) => {
    const x = window(t0, w);
    return x ? bands(x, sr) : null;
  };
  const A = downbeats[0];
  const B = downbeats[downbeats.length - 1];
  const d = (p: Float64Array | null, q: Float64Array | null) => (p && q ? dist(p, q) : null);
  const pre = d(feat(B - w), feat(A - w)); // the loop's last beat vs the song's beat before the start
  const post = d(feat(A), feat(B)); // the loop's first beat vs the song's beat after the end
  const wraps = [pre, post].filter((x): x is number => x !== null);
  if (!wraps.length) return null;
  const wrap = Math.min(...wraps);
  const inner: number[] = [];
  for (let k = 1; k < downbeats.length - 1; k++) {
    const x = d(feat(downbeats[k] - w), feat(downbeats[k - 1] - w));
    if (x !== null) inner.push(x);
  }
  inner.sort((a, b) => a - b);
  const m = inner.length >> 1;
  const median = !inner.length ? wrap : inner.length % 2 ? inner[m] : (inner[m - 1] + inner[m]) / 2;
  return wrap / Math.max(median, FLOOR);
}
