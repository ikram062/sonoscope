/**
 * Lining two songs up by ear: where their kicks actually land against each other over
 * the stretch they're about to play together, to the millisecond. A beat grid can be a
 * few milliseconds out on either song (or more on a soft kick); this hears the result
 * and says how far to move the incoming song, or nothing when it can't tell (a beatless
 * intro, a kick too soft to pick out).
 */

/**
 * Onsets, one a millisecond, for `seconds` of real time from `from` (s) at `rate`: the
 * kick (below 150 Hz) and the snare and clap's crack (1.5–6 kHz), each over its own
 * usual level. Kicks alone mislead on hip-hop, where the 808 often plays off the beat;
 * snares and claps sit on it in nearly everything.
 */
function onsets(
  buffer: AudioBuffer,
  from: number,
  rate: number,
  seconds: number,
) {
  const sr = buffer.sampleRate;
  const n = Math.floor(seconds * 1000);
  const a0 = Math.max(0, Math.floor(from * sr) - Math.round(0.02 * sr));
  const a1 = Math.min(
    buffer.length,
    Math.ceil((from + seconds * rate) * sr) + Math.round(0.02 * sr),
  );
  if (a1 - a0 < sr) return null;
  const chans = Array.from(
    { length: Math.min(2, buffer.numberOfChannels) },
    (_, c) => buffer.getChannelData(c),
  );
  const pole = (hz: number) => 1 - Math.exp((-2 * Math.PI * hz) / sr);
  const kL = pole(150);
  const kH1 = pole(1500);
  const kH2 = pole(6000);
  const cumL = new Float64Array(a1 - a0 + 1);
  const cumH = new Float64Array(a1 - a0 + 1);
  let l1 = 0;
  let l2 = 0;
  let h1 = 0;
  let h1b = 0;
  let h2 = 0;
  for (let i = a0; i < a1; i++) {
    let x = 0;
    for (const ch of chans) x += ch[i];
    // Two one-pole low-passes at 150 Hz: the kick, not the bassline's upper harmonics.
    l1 += kL * (x - l1);
    l2 += kL * (l1 - l2);
    // Above 1.5 kHz (twice), below 6 kHz: the crack, not the hats.
    h1 += kH1 * (x - h1);
    h1b += kH1 * (x - h1 - h1b);
    const hp = x - h1 - h1b;
    h2 += kH2 * (hp - h2);
    cumL[i - a0 + 1] = cumL[i - a0] + l2 * l2;
    cumH[i - a0 + 1] = cumH[i - a0] + h2 * h2;
  }
  const half = Math.round(0.004 * sr);
  const rise = (cum: Float64Array) => {
    const energy = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const c = Math.round((from + (j / 1000) * rate) * sr) - a0;
      const lo = Math.max(0, c - half);
      const hi = Math.min(cum.length - 1, c + half);
      energy[j] = Math.log(1e-9 + (cum[hi] - cum[lo]) / Math.max(1, hi - lo));
    }
    const out = new Float32Array(n);
    let sum = 0;
    for (let j = 12; j < n; j++) {
      out[j] = Math.max(0, energy[j] - energy[j - 12]);
      sum += out[j];
    }
    const mean = sum / n || 1;
    for (let j = 0; j < n; j++) out[j] /= mean;
    return out;
  };
  const low = rise(cumL);
  const high = rise(cumH);
  const out = new Float32Array(n);
  for (let j = 0; j < n; j++) out[j] = low[j] + 0.8 * high[j];
  return out;
}

/**
 * How many milliseconds later the follower's kicks land than the lead's, over `seconds`
 * from the given positions and speeds, or null when the answer isn't clear.
 */
export function earOffset(
  lead: { buffer: AudioBuffer; from: number; rate: number },
  follow: { buffer: AudioBuffer; from: number; rate: number },
  seconds = 12,
): number | null {
  const A = onsets(lead.buffer, lead.from, lead.rate, seconds);
  const B = onsets(follow.buffer, follow.from, follow.rate, seconds);
  if (!A || !B) return null;
  const n = Math.min(A.length, B.length);
  const MAX = 45;
  const scores: number[] = [];
  for (let L = -MAX; L <= MAX; L++) {
    let s = 0;
    for (let j = MAX; j < n - MAX; j++) s += A[j] * B[j + L];
    scores.push(s);
  }
  let best = 0;
  for (let i = 1; i < scores.length; i++)
    if (scores[i] > scores[best]) best = i;
  const sorted = [...scores].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)];
  const spread =
    sorted[Math.floor(sorted.length * 0.9)] -
      sorted[Math.floor(sorted.length * 0.1)] || 1e-9;
  // A clear peak: well above the typical lag, and not at the edge of the search.
  if (
    scores[best] <= 0 ||
    (scores[best] - median) / spread < 0.9 ||
    best === 0 ||
    best === scores.length - 1
  )
    return null;
  // Between whole milliseconds: a parabola through the peak.
  const y0 = scores[best - 1];
  const y1 = scores[best];
  const y2 = scores[best + 1];
  const d = y0 - 2 * y1 + y2;
  const frac = d !== 0 ? (0.5 * (y0 - y2)) / d : 0;
  return best - MAX + frac;
}
