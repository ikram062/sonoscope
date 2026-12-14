/**
 * What a song does bar by bar, for planning a mix: how loud each bar is, how much bass
 * and kick, how much top end, how clearly the beat hits, and how much singing there is.
 * Measured once when the song loads, on its beat grid (lib/beatgrid).
 *
 * Singing is told by where it sits: in the middle of the stereo picture and the middle
 * of the range (300 Hz–3.4 kHz), where instruments are usually spread wider. It's a
 * guess, not a separation, and it's read against the song itself: the bars with the most
 * of it, for this song.
 */
export type BarInfo = {
  /** Where the bar starts (s). */
  t: number;
  /** 0–1: how loud, against the song's loud parts. */
  energy: number;
  /** 0–1: bass and kick (below 150 Hz), against the song's most. */
  low: number;
  /** 0–1: the top end (above 5 kHz), against the song's most. */
  high: number;
  /** 0–1: how clearly the beat hits (kicks and snares on the beats against the rest). */
  beat: number;
  /** 0–1: how much singing, against the song's most. */
  vocal: number;
};

const BLOCK = 0.01; // s

export function barFeatures(
  buffer: AudioBuffer,
  beat0: number,
  bpm: number,
): BarInfo[] {
  const sr0 = buffer.sampleRate;
  const down = sr0 >= 32000 ? 2 : 1;
  const sr = sr0 / down;
  const L = buffer.getChannelData(0);
  const R = buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1));
  const blk = Math.round(sr * BLOCK);
  const nb = Math.floor(buffer.length / down / blk);
  const total = new Float32Array(nb);
  const low = new Float32Array(nb);
  const high = new Float32Array(nb);
  const midC = new Float32Array(nb);
  const midS = new Float32Array(nb);
  const pole = (hz: number) => 1 - Math.exp((-2 * Math.PI * hz) / sr);
  const k150 = pole(150);
  const k300 = pole(300);
  const k3400 = pole(3400);
  const k5000 = pole(5000);
  // One-pole filters, two in a row where the edge matters.
  let l1 = 0,
    l2 = 0,
    c3a = 0,
    c3b = 0,
    c34a = 0,
    c34b = 0,
    s3a = 0,
    s3b = 0,
    s34a = 0,
    s34b = 0,
    h1 = 0;
  for (let b = 0; b < nb; b++) {
    let eT = 0,
      eL = 0,
      eH = 0,
      eC = 0,
      eS = 0;
    for (let i = b * blk, end = i + blk; i < end; i++) {
      const j = i * down;
      const c = (L[j] + R[j]) / 2;
      const s = (L[j] - R[j]) / 2;
      eT += c * c + s * s;
      l1 += k150 * (c - l1);
      l2 += k150 * (l1 - l2);
      eL += l2 * l2;
      h1 += k5000 * (c - h1);
      const hp = c - h1;
      eH += hp * hp;
      // The middle: above 300 Hz (twice), below 3.4 kHz (twice); centre and sides.
      c3a += k300 * (c - c3a);
      c3b += k300 * (c - c3a - c3b);
      const cm = c - c3a - c3b;
      c34a += k3400 * (cm - c34a);
      c34b += k3400 * (c34a - c34b);
      eC += c34b * c34b;
      s3a += k300 * (s - s3a);
      s3b += k300 * (s - s3a - s3b);
      const sm = s - s3a - s3b;
      s34a += k3400 * (sm - s34a);
      s34b += k3400 * (s34a - s34b);
      eS += s34b * s34b;
    }
    total[b] = eT / blk;
    low[b] = eL / blk;
    high[b] = eH / blk;
    midC[b] = eC / blk;
    midS[b] = eS / blk;
  }

  const bar = (4 * 60) / bpm;
  const beat = bar / 4;
  const first = beat0 - Math.floor(beat0 / bar) * bar;
  const raw: {
    t: number;
    energy: number;
    low: number;
    high: number;
    beat: number;
    vocal: number;
  }[] = [];
  const at = (t: number) => Math.floor(t / BLOCK);
  for (let t = first; t + bar <= buffer.duration + 1e-6; t += bar) {
    const b0 = at(t);
    const b1 = Math.min(nb, at(t + bar));
    let eT = 0,
      eL = 0,
      eH = 0,
      eC = 0,
      eS = 0;
    for (let b = b0; b < b1; b++) {
      eT += total[b];
      eL += low[b];
      eH += high[b];
      eC += midC[b];
      eS += midS[b];
    }
    const n = Math.max(1, b1 - b0);
    // The beat: on each of its four beats, how far the low end and the top jump above
    // the rest of that beat.
    let punch = 0;
    for (let q = 0; q < 4; q++) {
      const s0 = at(t + q * beat);
      const s1 = Math.min(nb, at(t + (q + 1) * beat));
      let peak = 0;
      let sum = 0;
      for (let b = s0; b < s1; b++) {
        const v = low[b] + 4 * high[b];
        sum += v;
        if (b < s0 + 6 && v > peak) peak = v; // the first 60 ms of the beat
      }
      const mean = sum / Math.max(1, s1 - s0);
      punch += Math.log((1e-12 + peak) / (1e-12 + mean));
    }
    raw.push({
      t,
      energy: 10 * Math.log10(1e-12 + eT / n),
      low: eL / Math.max(1e-12, eT),
      high: eH / Math.max(1e-12, eT),
      beat: punch / 4,
      // How much of the whole is centred mid-range, and how centred the mid-range is.
      vocal: (eC / Math.max(1e-12, eT)) * (eC / Math.max(1e-12, eC + eS)),
    });
  }
  if (!raw.length) return [];
  const q = (xs: number[], p: number) => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))];
  };
  const loud = q(
    raw.map((r) => r.energy),
    0.9,
  );
  const scale = (xs: number[], lo: number, hi: number) => {
    const a = q(xs, lo);
    const b = q(xs, hi);
    return (x: number) => clamp01((x - a) / Math.max(1e-9, b - a));
  };
  const sLow = scale(
    raw.map((r) => r.low),
    0.1,
    0.95,
  );
  const sHigh = scale(
    raw.map((r) => r.high),
    0.1,
    0.95,
  );
  // Singing against the song's usual bar: 0.5 is typical, above is more than usual.
  const vs = raw.map((r) => r.vocal);
  const vMid = q(vs, 0.5);
  const vSpread = Math.max(1e-9, q(vs, 0.9) - q(vs, 0.1));
  const sVocal = (x: number) => clamp01(0.5 + (x - vMid) / (1.6 * vSpread));
  return raw.map((r) => ({
    t: r.t,
    energy: clamp01((r.energy - (loud - 24)) / 24),
    low: sLow(r.low),
    high: sHigh(r.high),
    // A beat jumping 2× (6 dB) above the rest of it is a clear hit.
    beat: clamp01((r.beat - 0.15) / 0.75),
    vocal: sVocal(r.vocal),
  }));
}

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}
