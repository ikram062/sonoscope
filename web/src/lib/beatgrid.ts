/**
 * A beat grid for a song (a preview or a whole one), precise enough to beatmatch with:
 * the tempo to a hundredth of a BPM, where the beats fall, which of them starts the
 * bar, and which bar starts the 8-bar phrases.
 *
 * 1. Onsets, by band: a short-time spectrum every 5 ms (10 ms on a whole song), and how
 *    sharply each of five bands rises: the kick (30–120 Hz), the body of the snare and
 *    the bass (120–350), the middle (350–2k), the snare and clap's crack (2–6k) and the
 *    hats (6k up). Each band is weighed against its own usual level.
 * 2. Tempo: every tempo from 80 to 180 BPM in 0.1 steps, each at its best phase, scored
 *    by the onsets on its beats (the middle minute of a whole song); a preference for
 *    the middle of that range, and for a hint (or its half or double).
 * 3. Refinement: each beat snapped to the strongest onset near it, then a weighted
 *    straight-line fit through them, growing out from the middle of a whole song.
 * 4. On the beat or off it: the bands vote on which of the two half-beat grids is the
 *    beat. Kicks, snares and claps land on it; hats often sit between, so they hardly
 *    count. This is where a grid goes wrong most (half a beat out sounds like a train
 *    wreck even at the right tempo).
 * 5. Downbeat: kicks land on 1 and 3, snares on 2 and 4; the strongest kick of the two
 *    is the 1. Phrases: the bar, of every eight, where the sound changes most.
 * 6. Confidence: how tightly the onsets pile up on the grid's beats (on a whole song,
 *    whether every 20 s of it agrees on where the beat is).
 */
export type BeatGrid = {
  bpm: number;
  /** A downbeat (beat 1 of a bar), in seconds. */
  downbeat: number;
  /** 0–1: how cleanly the onsets sit on the grid. */
  confidence: number;
  /** Where an 8-bar phrase starts (s): songs change section on these. */
  phrase: number;
};

const BANDS: [number, number][] = [
  [30, 120],
  [120, 350],
  [350, 2000],
  [2000, 6000],
  [6000, 11000],
];
/** How much each band counts toward the tempo, where the beat is, and on-or-off the beat. */
const W_TEMPO = [1, 1, 1, 1, 0.6];
const W_BEAT = [1.4, 1, 1, 1, 0.35];
const W_VOTE = [1.5, 1, 1, 1.1, 0.25];

type Onsets = {
  bands: Float32Array[];
  /** Log energy per frame, low end and highs (for the phrases). */
  low: Float32Array;
  high: Float32Array;
  fps: number;
  n: number;
};

export function beatGrid(
  buffer: AudioBuffer,
  hint: number | null,
): BeatGrid | null {
  const o = onsetsOf(buffer);
  if (!o) return null;
  const { bands, fps, n } = o;
  const env = mix(bands, W_TEMPO);
  const beatEnv = mix(bands, W_BEAT);

  // 2. The tempo, from the middle minute of a whole song (intros and outros often have
  // no beat), or all of a preview.
  const mid = n / 2;
  const half = Math.min(n / 2, fps * 30);
  const lo = Math.floor(mid - half);
  const hi = Math.floor(mid + half);
  let best = { bpm: 0, phase: 0, score: -1 };
  for (let bpm = 80; bpm <= 180.001; bpm += 0.1) {
    const period = (60 * fps) / bpm;
    const { mean, phase } = bestPhase(env, period, lo, hi);
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.55) ** 2);
    const agrees =
      hint &&
      [hint, hint * 2, hint / 2].some((h) => Math.abs(bpm / h - 1) < 0.03);
    const score = mean * (0.7 + 0.3 * prior) * (agrees ? 1.12 : 1);
    if (score > best.score) best = { bpm, phase, score };
  }
  if (best.score <= 0) return null;

  // 3. The beat's phase at that tempo (where the beat envelope gathers), on or off the
  // beat, then each beat snapped to its onset and a line fitted through them. On a
  // whole song the fit grows out from the middle (a minute, then more, then all of
  // it), so a tempo that's a hair out can't drift off its beats before it's corrected.
  let period = (60 * fps) / best.bpm;
  let phase = bestPhase(beatEnv, period, lo, hi).phase;
  phase = onTheBeat(bands, phase, period, n);
  const ref = percentile(beatEnv, 0.98) || 1;
  const spans = [fps * 60, fps * 150, Infinity, Infinity];
  for (let pass = 0; pass < spans.length; pass++) {
    const win = period * (pass === 0 ? 0.12 : 0.07);
    let sw = 0,
      sk = 0,
      st = 0,
      skk = 0,
      skt = 0;
    let hits = 0;
    for (let k = -Math.ceil(phase / period); ; k++) {
      const pred = phase + k * period;
      if (pred >= n - 2) break;
      if (pred < 1 || Math.abs(pred - mid) > spans[pass] / 2) continue;
      let peak = -1;
      let where = -1;
      for (
        let f = Math.max(1, Math.floor(pred - win));
        f <= Math.min(n - 2, Math.ceil(pred + win));
        f++
      ) {
        if (
          beatEnv[f] > peak &&
          beatEnv[f] >= beatEnv[f - 1] &&
          beatEnv[f] >= beatEnv[f + 1]
        )
          [peak, where] = [beatEnv[f], f];
      }
      if (where < 0 || peak < 0.15 * ref) continue;
      // Parabolic interpolation: the onset between frames.
      const a = beatEnv[where - 1],
        b = beatEnv[where],
        c = beatEnv[where + 1];
      const d = a - 2 * b + c;
      const t = where + (d !== 0 ? clamp((0.5 * (a - c)) / d, -0.5, 0.5) : 0);
      // A strong onset counts more, and one far from where the beat should be less.
      const w =
        Math.min(peak / ref, 2) * (1 - (0.5 * Math.abs(t - pred)) / win);
      sw += w;
      sk += w * k;
      st += w * t;
      skk += w * k * k;
      skt += w * k * t;
      hits++;
    }
    if (hits < 8) break;
    const den = sw * skk - sk * sk;
    if (Math.abs(den) < 1e-9) break;
    const slope = (sw * skt - sk * st) / den;
    const icpt = (st - slope * sk) / sw;
    // Keep the fit only if it stays close to the search (a bad fit would wander off).
    if (Math.abs(slope / period - 1) > 0.02) break;
    period = slope;
    phase = ((icpt % period) + period) % period;
  }
  phase = onTheBeat(bands, phase, period, n);
  const bpm = (60 * fps) / period;

  // 5. The downbeat: which of the four beats is the 1.
  const kick = [0, 0, 0, 0];
  const snare = [0, 0, 0, 0];
  for (let k = 0; ; k++) {
    const t = phase + k * period;
    if (t >= n - 3) break;
    kick[k % 4] += near(bands[0], t, 2) + 0.4 * near(bands[1], t, 2);
    snare[k % 4] += near(bands[3], t, 2) + 0.5 * near(bands[2], t, 2);
  }
  const pair = [0, 1].map(
    (d) => kick[d] + kick[d + 2] - 0.6 * (snare[d] + snare[d + 2]),
  );
  const d0 = pair[0] >= pair[1] ? 0 : 1;
  const down = kick[d0] >= kick[d0 + 2] ? d0 : d0 + 2;
  const downbeat = (phase + down * period) / fps;

  // 6. How clear the beat is: how tightly the onsets gather on the beat. On a whole
  // song, whether every 20 s of it puts them on the same spot of the beat.
  const w = (2 * Math.PI) / period;
  let confidence: number;
  if (n > fps * 75) {
    const seg = Math.round(fps * 20);
    let re = 0;
    let im = 0;
    let sum = 0;
    for (let a = 0; a + seg <= n; a += seg) {
      const f = fold(beatEnv.subarray(a, a + seg), w);
      const ang = f.ang + w * a; // back to the song's own phase
      re += f.mag * Math.cos(ang);
      im += f.mag * Math.sin(ang);
      sum += f.mag;
    }
    const folded = Math.hypot(re, im) / Math.max(1e-9, sum);
    const strength = fold(beatEnv, w).mag;
    confidence =
      clamp((folded - 0.25) / 0.4, 0, 1) * clamp(strength / 0.12, 0, 1);
  } else {
    const strength = fold(beatEnv, w).mag;
    confidence = clamp((strength - 0.06) / 0.2, 0, 1);
  }

  return {
    bpm: Math.round(bpm * 100) / 100,
    downbeat,
    confidence,
    phrase: phraseStart(o.low, o.high, phase + down * period, period * 4, fps),
  };
}

/** The phase (frames) where `env` gathers best on beats `period` apart, and its mean there. */
function bestPhase(env: Float32Array, period: number, lo: number, hi: number) {
  let mean = 0;
  let phase = 0;
  const step = Math.max(0.5, period / 160);
  for (let ph = 0; ph < period; ph += step) {
    let s = 0;
    let c = 0;
    for (let t = lo + ph; t < hi - 1; t += period) {
      s += at(env, t);
      c++;
    }
    const m = s / Math.max(1, c);
    if (m > mean) [mean, phase] = [m, ph];
  }
  return { mean, phase: lo + phase };
}

/**
 * The grid at `phase`, or the one half a beat later: whichever the bands say the beat
 * is. Each band says how much more of it lands on one than the other; kicks, snares and
 * claps count most, hats (often on the off-beat) hardly.
 */
function onTheBeat(
  bands: Float32Array[],
  phase: number,
  period: number,
  n: number,
) {
  const alt = phase + period / 2;
  let vote = 0;
  bands.forEach((b, i) => {
    let on = 0;
    let off = 0;
    for (let t = phase; t < n - 3; t += period) on += near(b, t, 2);
    for (let t = alt; t < n - 3; t += period) off += near(b, t, 2);
    vote += (W_VOTE[i] * (on - off)) / Math.max(1e-9, on + off);
  });
  return vote >= 0 ? phase : alt % period;
}

/**
 * Onsets in five bands from a short-time spectrum: for each band, how much its log
 * spectrum rises from 10 ms before, less its local average, over its usual level.
 */
function onsetsOf(buffer: AudioBuffer): Onsets | null {
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) =>
    buffer.getChannelData(c),
  );
  // Mono, at half the rate (22–24 kHz is plenty for onsets).
  const down = buffer.sampleRate >= 32000 ? 2 : 1;
  const sr = buffer.sampleRate / down;
  const len = Math.floor(buffer.length / down);
  const x = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0;
    for (let j = 0; j < down; j++)
      for (const ch of chans) s += ch[i * down + j];
    x[i] = s / (down * chans.length);
  }
  // 5 ms frames on a preview, 10 ms on a whole song (precise enough with the line fit).
  const fpsWanted = buffer.duration > 75 ? 100 : 200;
  const hop = Math.round(sr / fpsWanted);
  const fps = sr / hop;
  const N = 512;
  const n = Math.floor((len - N) / hop) + 1;
  if (n < fps * 6) return null;
  const half = N / 2;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++)
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const binOf = (hz: number) =>
    Math.min(half, Math.max(1, Math.round((hz * N) / sr)));
  const edges = BANDS.map(([a, b]) => [
    binOf(a),
    Math.max(binOf(a) + 1, binOf(b)),
  ]);
  const lowTop = binOf(150);
  const highFrom = binOf(1800);

  const fft = makeFft(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const LAG = fps > 150 ? 2 : 1; // 10 ms back
  const hist = Array.from(
    { length: LAG + 1 },
    () => new Float32Array(half + 1),
  );
  const raw = BANDS.map(() => new Float32Array(n));
  const low = new Float32Array(n);
  const high = new Float32Array(n);
  const scale = 2 / N;
  for (let f = 0; f < n; f++) {
    const s0 = f * hop;
    for (let i = 0; i < N; i++) {
      re[i] = x[s0 + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    const cur = hist[f % (LAG + 1)];
    const prev = hist[(f + 1) % (LAG + 1)]; // LAG frames ago
    let eL = 0;
    let eH = 0;
    for (let k = 1; k <= half; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * scale * scale;
      if (k < lowTop) eL += p;
      else if (k >= highFrom) eH += p;
      cur[k] = Math.log1p(1000 * Math.sqrt(p));
    }
    low[f] = Math.log(1e-10 + eL);
    high[f] = Math.log(1e-10 + eH);
    if (f < LAG) continue;
    for (let b = 0; b < BANDS.length; b++) {
      const [k0, k1] = edges[b];
      let s = 0;
      for (let k = k0; k < k1; k++) {
        const d = cur[k] - prev[k];
        if (d > 0) s += d;
      }
      raw[b][f] = s / (k1 - k0);
    }
  }
  const bands = raw.map((r) => {
    const a = adaptive(r, fps);
    // Over its usual level, so each band counts by how it stands out, not how loud it is.
    let m = 0;
    for (let f = 0; f < n; f++) m += a[f];
    m = m / n || 1;
    for (let f = 0; f < n; f++) a[f] /= m;
    return a;
  });
  return { bands, low, high, fps, n };
}

/** `x` less its average over ±0.2 s, never below 0. */
function adaptive(x: Float32Array, fps: number) {
  const n = x.length;
  const w = Math.round(fps * 0.2);
  const cum = new Float64Array(n + 1);
  for (let f = 0; f < n; f++) cum[f + 1] = cum[f] + x[f];
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const lo = Math.max(0, f - w);
    const hi = Math.min(n, f + w + 1);
    out[f] = Math.max(0, x[f] - (cum[hi] - cum[lo]) / (hi - lo));
  }
  return out;
}

function mix(bands: Float32Array[], w: number[]) {
  const n = bands[0].length;
  const out = new Float32Array(n);
  bands.forEach((b, i) => {
    for (let f = 0; f < n; f++) out[f] += w[i] * b[f];
  });
  return out;
}

/** An in-place radix-2 FFT of size `n`. */
function makeFft(n: number) {
  const levels = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  return (re: Float32Array, im: Float32Array) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const h = size / 2;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < h; j++, k += step) {
          const a = i + j;
          const b = a + h;
          const tr = re[b] * cos[k] + im[b] * sin[k];
          const ti = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
}

/**
 * Which bar starts the 8-bar phrases: the one, of every eight, where the sound changes
 * most (a verse starting, the drums dropping in, a breakdown). Its time in seconds.
 */
function phraseStart(
  low: Float32Array,
  high: Float32Array,
  down: number,
  bar: number,
  fps: number,
) {
  const n = low.length;
  const energy: number[] = [];
  for (let b = down; b + bar <= n; b += bar) {
    let s = 0;
    const f0 = Math.round(b);
    const f1 = Math.round(b + bar);
    for (let f = f0; f < f1; f++) s += low[f] + high[f];
    energy.push(s / Math.max(1, f1 - f0));
  }
  if (energy.length < 16) return down / fps;
  const score = new Array(8).fill(0);
  const count = new Array(8).fill(0);
  for (let i = 2; i < energy.length - 1; i++) {
    const change = Math.abs(
      (energy[i] + energy[i + 1]) / 2 - (energy[i - 1] + energy[i - 2]) / 2,
    );
    score[i % 8] += change;
    count[i % 8]++;
  }
  let o = 0;
  for (let k = 1; k < 8; k++)
    if (score[k] / Math.max(1, count[k]) > score[o] / Math.max(1, count[o]))
      o = k;
  return (down + o * bar) / fps;
}

/**
 * `env` folded onto a beat of `w` radians a frame: how strongly (0–1) its onsets gather
 * on one phase, and which (radians).
 */
function fold(env: Float32Array, w: number) {
  let re = 0;
  let im = 0;
  let sum = 0;
  // Rotate a unit vector frame by frame (renormalised now and then) instead of calling sin and cos.
  let c = 1;
  let s = 0;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  for (let f = 0; f < env.length; f++) {
    const e = env[f];
    re += e * c;
    im += e * s;
    sum += e;
    const nc = c * cw - s * sw;
    s = c * sw + s * cw;
    c = nc;
    if ((f & 1023) === 0) {
      const r = Math.hypot(c, s);
      c /= r;
      s /= r;
    }
  }
  return {
    mag: Math.hypot(re, im) / Math.max(1e-9, sum),
    ang: Math.atan2(im, re),
  };
}

/** The most of `env` within `r` frames of `t`. */
function near(env: Float32Array, t: number, r: number) {
  let m = 0;
  for (
    let f = Math.max(0, Math.round(t) - r);
    f <= Math.min(env.length - 1, Math.round(t) + r);
    f++
  )
    if (env[f] > m) m = env[f];
  return m;
}

/** `env` at a fractional frame. */
function at(env: Float32Array, t: number) {
  const i = Math.floor(t);
  const f = t - i;
  return (env[i] ?? 0) * (1 - f) + (env[i + 1] ?? 0) * f;
}

function percentile(x: Float32Array, q: number) {
  const s = Float32Array.from(x).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
