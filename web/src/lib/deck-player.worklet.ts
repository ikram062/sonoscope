/**
 * A deck's player, on the audio thread: plays a track (or its vocals and instrumental
 * as two outputs, in lockstep) at any speed, with key lock: the tempo changes and the
 * pitch doesn't.
 *
 * Key lock is WSOLA built for drums: the output is the track copied straight through in
 * pieces of 15–60 ms, each taken from where the track should be at that moment (the
 * speed decides), joined to the one before by an 8 ms crossfade. The join moves to the
 * quiet just before a hit rather than across it, so kicks and snares come through whole,
 * never doubled; and of the spots that line the waveform up across the join, it takes
 * the one nearest where the track should be, so the beat holds to a millisecond or so.
 * The pieces are as long as the speed allows for that (60 ms near normal speed). At
 * normal speed every piece lands exactly where it was: the sound is untouched. Without
 * key lock, and through a brake, it reads the track at the speed instead (cubic
 * interpolation), so the pitch moves with it like a record.
 *
 * Its timing is exact: the main thread keeps the same position model (where it started,
 * how fast) and every change happens on the frame it's asked for, so both decks stay
 * locked to the sample. Starts, stops, jumps and switches crossfade over 3 ms: no clicks.
 */

// The AudioWorkletGlobalScope, which the DOM types don't describe.
declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

type Layers = Float32Array[][]; // [layer][channel]

export type PlayerMsg =
  | { type: "layers"; layers: Layers; env?: Float32Array }
  | { type: "start"; frame: number; pos: number; rate: number; gen: number }
  | { type: "stop"; frame: number }
  | { type: "rate"; frame: number; rate: number }
  | { type: "brake"; frame: number; frames: number; to: number }
  | { type: "loop"; loop: [number, number] | null }
  | { type: "keylock"; on: boolean }
  | { type: "clear" };

type Timed = Extract<PlayerMsg, { frame: number }>;

const XF = 128; // crossfade, in samples

class DeckPlayer extends AudioWorkletProcessor {
  private layers: Layers = [];
  private len = 0;
  private playing = false;
  private gen = 0;
  /** Where in the track (samples) the output is now, as the main thread counts it. */
  private pos = 0;
  private rate = 1;
  private ramp: { f0: number; f1: number; r0: number; r1: number } | null =
    null;
  private keylock = true;
  private braking = false;
  private loop: [number, number] | null = null;
  private events: Timed[] = [];
  /** The old sound, fading out under the new one after a jump or a switch. */
  private tail: Float32Array[][] | null = null;
  private tailAt = 0;
  private fadeIn = XF;
  // WSOLA
  /** The crossfade at each join, the shortest and longest piece, the search either way. */
  private readonly O: number;
  private readonly Hmin: number;
  private readonly Hmax: number;
  private readonly D: number;
  /** The crossfade's rising half (the falling one is its mirror): sin², so they sum to 1. */
  private readonly rise: Float32Array;
  private readonly R: number;
  private ring: Float32Array[][] = [];
  /** The frame the next piece starts rising on. */
  private nextGrain = 0;
  /** Where in the track the last piece would carry on at `nextGrain` (NaN: none yet). */
  private cont = NaN;
  private target: Float32Array;
  private window: Float32Array;
  private scores: Float32Array;
  /** The track's loudness, a millisecond a value (log energy): where the hits are. */
  private env: Float32Array | null = null;
  private readonly blk: number;
  /** Where the pick has landed lately against `nominal`, and where it aims to cancel that. */
  private picked = 0;
  private aim = 0;

  constructor() {
    super();
    this.O = Math.round(0.008 * sampleRate);
    this.Hmin = Math.round(0.015 * sampleRate);
    this.Hmax = Math.round(0.06 * sampleRate);
    this.D = Math.round(0.004 * sampleRate);
    this.blk = Math.round(sampleRate / 1000);
    this.R = 4 * (this.Hmax + this.O + 256);
    this.rise = new Float32Array(this.O);
    for (let j = 0; j < this.O; j++)
      this.rise[j] = Math.sin(((j + 0.5) / this.O) * (Math.PI / 2)) ** 2;
    this.target = new Float32Array(this.O);
    this.window = new Float32Array(this.O + 2 * this.D + 8);
    this.scores = new Float32Array(2 * this.D + 1);
    this.port.onmessage = (e: MessageEvent<PlayerMsg>) => this.receive(e.data);
  }

  private receive(m: PlayerMsg) {
    if (m.type === "layers") {
      // New layers mid-play (a song split into vocals and the rest) carry on from the same
      // slice: the overlap still holds the old mix on output 0, and the new slices (vocals
      // on 0, the rest on 1) add up to it, so nothing changes in what's heard.
      this.layers = m.layers;
      this.len = m.layers[0]?.[0]?.length ?? 0;
      if (m.env) this.env = m.env;
      this.ring = m.layers.map((l, li) =>
        l.map((_, c) => this.ring[li]?.[c] ?? new Float32Array(this.R)),
      );
    } else if (m.type === "loop") this.loop = m.loop;
    else if (m.type === "clear") this.events = [];
    else if (m.type === "keylock") {
      if (this.keylock !== m.on) {
        const was = this.wsola;
        this.keylock = m.on;
        if (this.playing && was !== this.wsola)
          this.switchAt(currentFrame, was);
      }
    } else {
      this.events.push(m);
      this.events.sort((a, b) => a.frame - b.frame);
    }
  }

  private get wsola() {
    return this.keylock && !this.braking;
  }

  /** A sample of layer `l`, channel `c` at whole position `i`, looped, silent outside the track. */
  private at(l: number, c: number, i: number) {
    const lp = this.loop;
    if (lp && i >= lp[1]) i = lp[0] + ((i - lp[1]) % (lp[1] - lp[0]));
    if (i < 0 || i >= this.len) return 0;
    return this.layers[l][c][i];
  }

  /** All layers and channels summed, for finding where slices line up. */
  private mono(i: number) {
    let s = 0;
    for (let l = 0; l < this.layers.length; l++)
      for (let c = 0; c < this.layers[l].length; c++) s += this.at(l, c, i);
    return s;
  }

  /** Cubic interpolation at a fractional position. */
  private cubic(l: number, c: number, p: number) {
    const i = Math.floor(p);
    const t = p - i;
    const y0 = this.at(l, c, i - 1);
    const y1 = this.at(l, c, i);
    const y2 = this.at(l, c, i + 1);
    const y3 = this.at(l, c, i + 2);
    const a = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
    const b = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const cc = -0.5 * y0 + 0.5 * y2;
    return ((a * t + b) * t + cc) * t + y1;
  }

  /** The next `XF` samples of what's playing now, to fade out under what comes next. */
  private captureTail(f: number) {
    if (!this.playing || !this.layers.length) {
      this.tail = null;
      return;
    }
    if (this.wsola) while (this.nextGrain < f + XF) this.addGrain(f);
    this.tail = this.layers.map((layer, l) =>
      layer.map((_, c) => {
        const out = new Float32Array(XF);
        if (this.wsola)
          for (let j = 0; j < XF; j++)
            out[j] = this.ring[l][c][(f + j) % this.R];
        else {
          let p = this.pos;
          for (let j = 0; j < XF; j++, p += this.rate)
            out[j] = this.cubic(l, c, p);
        }
        return out;
      }),
    );
    this.tailAt = f;
  }

  /** Switches between key lock and plain reading at frame `f`, crossfading. `was` is the old mode. */
  private switchAt(f: number, was: boolean) {
    // Capture in the old mode, then start the new one at the same place.
    const kl = this.keylock;
    const br = this.braking;
    if (was) {
      this.keylock = true;
      this.braking = false;
    } else {
      this.keylock = false;
    }
    this.captureTail(f);
    this.keylock = kl;
    this.braking = br;
    this.reset(f, this.pos);
  }

  /** Starts the sound afresh at frame `f`, track position `pos` (fading in). */
  private reset(f: number, pos: number) {
    this.pos = pos;
    this.fadeIn = 0;
    for (const layer of this.ring) for (const ch of layer) ch.fill(0);
    if (this.wsola) {
      // The first piece has risen by `f`, and is whole from there on.
      this.cont = NaN;
      this.nextGrain = f - this.O;
      this.addGrain(f);
    }
  }

  /** How sharply the track gets louder around sample `i` (a hit), from its loudness map. */
  private hitAt(i: number) {
    const env = this.env;
    if (!env) return 0;
    const lp = this.loop;
    if (lp && i >= lp[1]) i = lp[0] + ((i - lp[1]) % (lp[1] - lp[0]));
    const b = Math.floor(i / this.blk);
    if (b < 8 || b >= env.length) return 0;
    let before = -Infinity;
    for (let k = b - 8; k <= b - 3; k++) before = Math.max(before, env[k]);
    return env[b] - before;
  }

  /** Whether a hit lands between samples `a` and `b` of the track. */
  private hitBetween(a: number, b: number) {
    for (let i = a; i <= b; i += this.blk) if (this.hitAt(i) > 1.4) return true;
    return false;
  }

  /**
   * Adds the next piece: from where the track should be across it, as long as the speed
   * allows (and short of a hit, so the next join doesn't land on one), lined up with the
   * last piece across the join.
   */
  private addGrain(f: number) {
    const o = this.nextGrain;
    const { O, D } = this;
    const r = this.rate;
    // Where the track should be at output frame x.
    const ideal = (x: number) => this.pos + (x - f) * r;
    // Straight copying drifts from where the track should be by |1 − speed| a sample:
    // a piece is as long as keeps that within a millisecond either side.
    const drift = Math.abs(1 - r);
    const want =
      drift < 1e-6
        ? this.Hmax
        : Math.max(
            this.Hmin,
            Math.min(this.Hmax, Math.round((0.002 * sampleRate) / drift)),
          );
    // Its end, where the next join falls: the latest one that misses a hit, else `want`.
    let H = want;
    if (this.env)
      for (let h = want; h >= this.Hmin; h -= this.blk * 2) {
        const at = ideal(o + h);
        if (
          !this.hitBetween(
            Math.round(at - 3 * this.blk),
            Math.round(at + O + 3 * this.blk),
          )
        ) {
          H = h;
          break;
        }
      }
    // Centred, so it's as early at its start as it's late at its end.
    const nominal = Math.round(ideal(o + (H + O) / 2) - (H + O) / 2);
    let start = nominal;
    if (!Number.isNaN(this.cont)) {
      // Across the join the last piece would carry on from `cont`: of the spots within
      // ±D of `nominal`, the ones that line up with that (nearly) as well as the best,
      // and of those the nearest to `nominal`, so the timing holds. The best lean towards
      // `cont`, which is on one side of `nominal` (the side the speed drifts to): the
      // pick aims as far the other way as the last few picks averaged, so on average
      // the pieces sit right on time.
      const tg = this.target;
      const w = this.window;
      const sc = this.scores;
      for (let j = 0; j < O; j += 2) tg[j] = this.mono(this.cont + j);
      const w0 = nominal - D;
      for (let j = 0; j < w.length; j++) w[j] = this.mono(w0 + j);
      let top = -Infinity;
      let low = Infinity;
      for (let d = 0; d <= 2 * D; d++) {
        let xy = 0;
        let yy = 1e-9;
        for (let j = 0; j < O; j += 2) {
          const y = w[d + j];
          xy += tg[j] * y;
          yy += y * y;
        }
        sc[d] = xy / Math.sqrt(yy);
        top = Math.max(top, sc[d]);
        low = Math.min(low, sc[d]);
      }
      const good = top - 0.12 * (top - low);
      let bestD = 0;
      let bestDist = Infinity;
      for (let d = 1; d < 2 * D; d++) {
        if (sc[d] < good || sc[d] < sc[d - 1] || sc[d] < sc[d + 1]) continue;
        const dist = Math.abs(d - D - this.aim);
        if (dist < bestDist) [bestDist, bestD] = [dist, d - D];
      }
      start = nominal + bestD;
      this.picked += 0.15 * (bestD - this.picked);
      this.aim = Math.max(
        -D / 2,
        Math.min(D / 2, this.aim - 0.15 * this.picked),
      );
    }
    const L = H + O;
    for (let l = 0; l < this.layers.length; l++)
      for (let c = 0; c < this.layers[l].length; c++) {
        const ring = this.ring[l][c];
        for (let j = 0; j < L; j++) {
          const fr = o + j;
          if (fr < f) continue; // already played
          const g =
            j < O ? this.rise[j] : j >= H ? this.rise[O - 1 - (j - H)] : 1;
          ring[fr % this.R] += g * this.at(l, c, start + j);
        }
      }
    this.cont = start + H;
    this.nextGrain = o + H;
  }

  private apply(e: Timed, f: number) {
    switch (e.type) {
      case "start": {
        // A jump while playing fades the old place out under the new one.
        if (this.playing) this.captureTail(f);
        else this.tail = null;
        this.gen = e.gen;
        this.rate = e.rate;
        this.ramp = null;
        this.braking = false;
        this.playing = true;
        // Applied a little late (a busy main thread): start that much further in, to stay in time.
        this.reset(f, e.pos + Math.max(0, f - e.frame) * e.rate);
        break;
      }
      case "stop":
        this.captureTail(f);
        this.playing = false;
        this.braking = false;
        this.ramp = null;
        break;
      case "rate": {
        const wasW = this.wsola;
        this.rate = e.rate;
        this.ramp = null;
        this.braking = false;
        if (this.playing && wasW !== this.wsola) this.switchAt(f, wasW);
        break;
      }
      case "brake": {
        const wasW = this.wsola;
        this.braking = true;
        this.ramp = {
          f0: f,
          f1: f + Math.max(1, e.frames),
          r0: this.rate,
          r1: e.to,
        };
        if (this.playing && wasW) this.switchAt(f, wasW);
        break;
      }
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const n = outputs[0]?.[0]?.length ?? 128;
    for (let i = 0; i < n; i++) {
      const f = currentFrame + i;
      while (this.events.length && this.events[0].frame <= f)
        this.apply(this.events.shift()!, f);
      if (this.ramp) {
        const r = this.ramp;
        this.rate =
          f >= r.f1
            ? r.r1
            : r.r0 + ((r.r1 - r.r0) * (f - r.f0)) / (r.f1 - r.f0);
      }
      const fadeIn = this.fadeIn < XF ? this.fadeIn++ / XF : 1;
      const tailI = this.tail ? f - this.tailAt : -1;
      if (this.playing && this.wsola)
        while (this.nextGrain <= f) this.addGrain(f);
      for (let l = 0; l < outputs.length; l++) {
        const out = outputs[l];
        const has = l < this.layers.length;
        for (let c = 0; c < out.length; c++) {
          let y = 0;
          if (has) {
            const lc = Math.min(c, this.layers[l].length - 1);
            if (this.playing)
              y =
                (this.wsola
                  ? this.ring[l][lc][f % this.R]
                  : this.cubic(l, lc, this.pos)) * fadeIn;
            const tl = this.tail?.[l];
            if (tl && tailI >= 0 && tailI < XF)
              y += tl[Math.min(lc, tl.length - 1)][tailI] * (1 - tailI / XF);
          }
          out[c][i] = y;
        }
      }
      // That frame of the overlap is played: clear it for the slices to come.
      if (this.playing && this.wsola)
        for (const layer of this.ring)
          for (const ch of layer) ch[f % this.R] = 0;
      if (this.tail && tailI >= XF - 1) this.tail = null;
      if (!this.playing) continue;
      this.pos += this.rate;
      const lp = this.loop;
      if (lp && this.pos >= lp[1])
        this.pos = lp[0] + ((this.pos - lp[1]) % (lp[1] - lp[0]));
      else if (!lp && this.pos >= this.len) {
        this.playing = false;
        this.port.postMessage({ type: "ended", gen: this.gen });
      }
    }
    return true;
  }
}

registerProcessor("deck-player", DeckPlayer);
