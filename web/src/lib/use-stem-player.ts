import { useCallback, useEffect, useRef, useState } from "react";
import { seamRatio } from "./seam";

/** One audio source in the mixer. `data` is a URL to fetch or a local File. */
export type PlayerSource = { key: string; data: string | File };

export type PlayerTrack = {
  key: string;
  /** Normalised against the loudest track, so quiet stems look quiet. */
  peaks: number[];
};

type Loaded = { key: string; buffer: AudioBuffer; gain: GainNode; meter: AnalyserNode };

const PEAK_COUNT = 160;

export type LoopRegion = { start: number; end: number };

/**
 * Metronome settings. `anchor` is a downbeat (seconds); without a loop, beats
 * count from it. `clicks` are exact click times within the loop (seconds from
 * its start, one per beat, from the analysis); without them, clicks fall on an
 * even grid at `bpm`.
 */
export type MetronomeSettings = {
  on: boolean;
  bpm: number;
  anchor: number;
  volume: number;
  clicks: number[] | null;
};

let noiseBuffer: AudioBuffer | null = null;

/** A WAV file's sample rate, from its fmt chunk (null if it isn't a WAV). */
export function wavRate(data: ArrayBuffer): number | null {
  const v = new DataView(data);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (data.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  for (let o = 12; o + 8 <= data.byteLength; ) {
    const size = v.getUint32(o + 4, true);
    if (tag(o) === "fmt " && o + 16 <= data.byteLength) return v.getUint32(o + 12, true);
    o += 8 + size + (size & 1);
  }
  return null;
}

/**
 * A soft woodblock-style tick: a short sine "tok" with a quick pitch drop,
 * plus a 4 ms band-passed noise transient so it cuts through a busy mix.
 * Beat 1 of the bar is higher and a little louder.
 */
function click(ac: AudioContext, out: AudioNode, when: number, accent: boolean) {
  const tone = ac.createOscillator();
  const toneEnv = ac.createGain();
  tone.type = "sine";
  const f = accent ? 1600 : 1050;
  tone.frequency.setValueAtTime(f * 1.25, when);
  tone.frequency.exponentialRampToValueAtTime(f, when + 0.012);
  const peak = accent ? 0.42 : 0.26;
  toneEnv.gain.setValueAtTime(0, when);
  toneEnv.gain.linearRampToValueAtTime(peak, when + 0.0015);
  toneEnv.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
  tone.connect(toneEnv).connect(out);
  tone.start(when);
  tone.stop(when + 0.07);

  if (!noiseBuffer || noiseBuffer.sampleRate !== ac.sampleRate) {
    noiseBuffer = ac.createBuffer(1, Math.round(ac.sampleRate * 0.01), ac.sampleRate);
    const d = noiseBuffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const noise = ac.createBufferSource();
  noise.buffer = noiseBuffer;
  const band = ac.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = accent ? 4200 : 3200;
  band.Q.value = 1.2;
  const noiseEnv = ac.createGain();
  noiseEnv.gain.setValueAtTime(peak * 0.5, when);
  noiseEnv.gain.exponentialRampToValueAtTime(0.0001, when + 0.004);
  noise.connect(band).connect(noiseEnv).connect(out);
  noise.start(when);
  noise.stop(when + 0.01);
}

/**
 * 16-bit PCM WAV from planar float channels. With `beats`, it also carries the loop
 * for samplers and DAWs: a `smpl` chunk (one forward loop over the whole file) and an
 * `acid` chunk (number of beats, 4/4, and the tempo that makes the file exactly that
 * many beats), so Ableton, FL Studio and friends import it as a loop in time. With
 * `root` (the key's tonic, C = 0), both name it too, so a DAW can match the key.
 */
export function encodeWav(channels: Float32Array[], sampleRate: number, beats?: number, root?: number | null): Blob {
  const hasRoot = root !== null && root !== undefined;
  const frames = channels[0]?.length ?? 0;
  const n = channels.length;
  const dataBytes = frames * n * 2;
  const loopChunks = beats && frames ? 8 + 60 + 8 + 24 : 0;
  const view = new DataView(new ArrayBuffer(44 + loopChunks + dataBytes));
  const text = (o: number, t: string) => [...t].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + loopChunks + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, n, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * n * 2, true);
  view.setUint16(32, n * 2, true);
  view.setUint16(34, 16, true);
  let o = 36;
  if (loopChunks) {
    text(o, "smpl");
    view.setUint32(o + 4, 60, true);
    view.setUint32(o + 16, Math.round(1e9 / sampleRate), true); // sample period, ns
    view.setUint32(o + 20, hasRoot ? 60 + root : 60, true); // MIDI unity note
    view.setUint32(o + 36, 1, true); // one loop
    view.setUint32(o + 52, 0, true); // forward, from the first sample
    view.setUint32(o + 56, frames - 1, true); // to the last (inclusive)
    o += 68;
    text(o, "acid");
    view.setUint32(o + 4, 24, true);
    view.setUint32(o + 8, 0x04 | (hasRoot ? 0x02 : 0), true); // a stretchable loop (not a one-shot), root set
    view.setUint16(o + 12, hasRoot ? 0x30 + root : 0x3c, true); // root note: 0x30 = C
    view.setUint16(o + 14, 0x8000, true);
    view.setUint32(o + 20, Math.round(beats!), true);
    view.setUint16(o + 24, 4, true);
    view.setUint16(o + 26, 4, true);
    view.setFloat32(o + 28, (beats! * 60 * sampleRate) / frames, true);
    o += 32;
  }
  text(o, "data");
  view.setUint32(o + 4, dataBytes, true);
  o += 8;
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < n; c++) {
      const v = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  return new Blob([view], { type: "audio/wav" });
}

const SEAM_FADE_S = 0.02;
const SEAM_SHORT_S = 0.005;
const QUIET_LEAD = 0.25;

/**
 * Samples [a, b) of every channel of one track, ready to loop without a click
 * or a dip. Same as `seamless()` in stems/analyze.py, so what you hear is what
 * you download:
 * - the last 20 ms are crossfaded into the audio just before `a`, so the wrap
 *   from the end back to the start continues the waveform as the song does;
 * - when that lead-in is much quieter than the loop's end (the song starts
 *   there, or a break precedes the loop), the fade is cut to 5 ms, so there's
 *   no 20 ms hole before every downbeat.
 * The fade length is decided once for all channels, so they stay in step.
 */
export function seamlessChannels(src: Float32Array[], a: number, b: number, sampleRate: number) {
  const outs = src.map((ch) => ch.slice(a, b));
  const len = outs[0]?.length ?? 0;
  const n = Math.min(Math.round(SEAM_FADE_S * sampleRate), Math.floor(len / 4));
  if (n <= 0) return outs;
  // Nothing before the song's start: the lead-in is silence there.
  const lead = (ch: Float32Array, i: number) => (a - n + i >= 0 ? ch[a - n + i] : 0);
  let leadSq = 0;
  let tailSq = 0;
  for (const ch of src)
    for (let i = 0; i < n; i++) {
      leadSq += lead(ch, i) ** 2;
      tailSq += ch[b - n + i] ** 2;
    }
  if (Math.sqrt(leadSq) < QUIET_LEAD * Math.sqrt(tailSq)) {
    const short = Math.max(1, Math.min(n, Math.round(SEAM_SHORT_S * sampleRate)));
    const lost = n - short;
    // Same lead-in positions as the full fade, shifted to the last `short` samples.
    for (let c = 0; c < src.length; c++) {
      const out = outs[c];
      for (let i = 0; i < short; i++) {
        const w = Math.sin((0.5 * Math.PI * i) / Math.max(1, short - 1)) ** 2;
        const j = len - short + i;
        out[j] = out[j] * (1 - w) + lead(src[c], lost + i) * w;
      }
    }
    return outs;
  }
  for (let c = 0; c < src.length; c++) {
    const out = outs[c];
    for (let i = 0; i < n; i++) {
      const w = Math.sin((0.5 * Math.PI * i) / Math.max(1, n - 1)) ** 2;
      const j = len - n + i;
      out[j] = out[j] * (1 - w) + lead(src[c], i) * w;
    }
  }
  return outs;
}

const channelsOf = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));

function rawPeaks(buffer: AudioBuffer) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const step = Math.max(1, Math.floor(buffer.length / PEAK_COUNT));
  return Array.from({ length: PEAK_COUNT }, (_, i) => {
    let max = 0;
    for (const data of channels)
      for (let j = i * step; j < (i + 1) * step && j < data.length; j++) max = Math.max(max, Math.abs(data[j]));
    return max;
  });
}

/**
 * Plays several equally long tracks in lockstep with the Web Audio API.
 * Every source starts on the same AudioContext clock tick, so stems stay
 * sample-aligned, and each track has its own gain for mute/solo/volume.
 * Sources that fail to load are skipped and listed in `failed`.
 */
/**
 * Where the sources sit in the song, when they don't cover all of it: a saved
 * loop's stems are just the loop. Positions, loops and seeks stay in song
 * seconds; `start` is where the buffers begin, `duration` the song's length.
 * `preLooped`: the buffers are already seamless loops (saved samples), so
 * looping their whole length plays them as they are, without a second fade.
 */
export type PlayerWindow = { start: number; duration: number; preLooped?: boolean };

export function useStemPlayer(sources: PlayerSource[] | null, window?: PlayerWindow) {
  const win = useRef<PlayerWindow | undefined>(window);
  useEffect(() => {
    win.current = window;
  });
  const winStart = () => win.current?.start ?? 0;
  const ctx = useRef<AudioContext | null>(null);
  const tracks = useRef<Loaded[]>([]);
  const playing = useRef<AudioBufferSourceNode[]>([]);
  const playFrom = useRef(0); // song position playback started from
  const playCtx0 = useRef(0); // ctx time when it started
  const offset = useRef(0); // paused position, in seconds
  const loop = useRef<LoopRegion | null>(null);
  const metro = useRef<MetronomeSettings>({ on: false, bpm: 0, anchor: 0, volume: 0.6, clicks: null });
  const metroGain = useRef<GainNode | null>(null);
  // Where click k of the current playback falls; see clickTime().
  const metroGrid = useRef({ beat: 0, beatsPerLoop: 0, offset: 0, next: 0, clicks: null as number[] | null, loopLen: 0 });

  const [loaded, setLoaded] = useState(0);
  const [ready, setReady] = useState(false);
  const [duration, setDuration] = useState(0);
  const [info, setInfo] = useState<PlayerTrack[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);

  // Source identity: reload only when the actual sources change.
  const sig = sources?.map((s) => `${s.key}:${typeof s.data === "string" ? s.data : s.data.name}`).join("|") ?? "";

  useEffect(() => {
    if (!sources) return;
    let cancelled = false;
    let ac: AudioContext | null = null;

    const fetched = sources.map(async (s) =>
      typeof s.data === "string"
        ? fetch(s.data).then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.arrayBuffer();
          })
        : s.data.arrayBuffer(),
    );
    // Saved loops play at their own sample rate: resampled, a loop is no longer
    // a whole number of samples long and its length drifts from the region's.
    const rate = win.current?.preLooped
      ? fetched[0].then(wavRate, () => null)
      : Promise.resolve(null);
    void rate.then((sampleRate) => {
      if (cancelled) return;
      ac = sampleRate ? new AudioContext({ sampleRate }) : new AudioContext();
      ctx.current = ac;
      const mg = ac.createGain();
      mg.gain.value = metro.current.volume;
      mg.connect(ac.destination);
      metroGain.current = mg;
      return Promise.all(
        sources.map(async (s, i) => {
          try {
            const buffer = await ac!.decodeAudioData(await fetched[i]);
            if (!cancelled) setLoaded((n) => n + 1);
            return { key: s.key, buffer };
          } catch {
            if (!cancelled) setFailed((f) => [...f, s.key]);
            return null;
          }
        }),
      ).then((results) => [ac!, results] as const);
    }).then((done) => {
      if (cancelled || !done) return;
      const [ac, results] = done;
      const ok = results.filter((r): r is { key: string; buffer: AudioBuffer } => r !== null);
      tracks.current = ok.map(({ key, buffer }) => {
        const gain = ac.createGain();
        gain.connect(ac.destination);
        // A tap after the fader, for the mixer's level meters.
        const meter = ac.createAnalyser();
        meter.fftSize = 1024;
        gain.connect(meter);
        return { key, buffer, gain, meter };
      });
      const raw = ok.map((r) => rawPeaks(r.buffer));
      const top = Math.max(1e-6, ...raw.flat());
      // sqrt keeps quiet material visible without hiding loudness differences.
      setInfo(ok.map((r, i) => ({ key: r.key, peaks: raw[i].map((p) => Math.max(4, Math.sqrt(p / top) * 100)) })));
      // The first source defines the timeline (the stems; an untrimmed original is longer).
      setDuration(win.current?.duration ?? (ok[0] ? ok[0].buffer.duration + winStart() : 0));
      offset.current = 0;
      setReady(true);
    });

    return () => {
      cancelled = true;
      playing.current.forEach((n) => n.stop());
      playing.current = [];
      tracks.current = [];
      setIsPlaying(false);
      setLoaded(0);
      setReady(false);
      setFailed([]);
      setInfo([]);
      void ac?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  /** Context time of click k of the current playback. */
  const clickTime = useCallback((k: number) => {
    const g = metroGrid.current;
    if (g.clicks && g.loopLen > 0) {
      // Exact clicks from the analysis, repeated every lap of the loop.
      const n = g.clicks.length;
      const lap = Math.floor(k / n);
      return playCtx0.current + lap * g.loopLen + g.clicks[k - lap * n] - g.offset;
    }
    return playCtx0.current + k * g.beat - g.offset;
  }, []);

  /** Recompute where the clicks fall for the current playback (call after any restart). */
  const resetGrid = useCallback(() => {
    const ac = ctx.current;
    const m = metro.current;
    if (!ac || m.bpm <= 0) return;
    const l = loop.current && loop.current.end > loop.current.start ? loop.current : null;
    let beat = 60 / m.bpm;
    let beatsPerLoop = 0;
    let origin = m.anchor;
    let clicks: number[] | null = null;
    let loopLen = 0;
    if (l) {
      loopLen = l.end - l.start;
      // Fit a whole number of beats into the loop so the clicks never drift as it wraps.
      beatsPerLoop = Math.max(1, Math.round(loopLen / beat));
      beat = loopLen / beatsPerLoop;
      origin = l.start; // loops start on a downbeat
      const valid = m.clicks?.filter((t) => t >= 0 && t < loopLen) ?? [];
      if (valid.length && valid.length === m.clicks?.length) {
        clicks = valid;
        beatsPerLoop = valid.length;
      }
    }
    const offset = playFrom.current - origin; // song distance from the grid origin at playCtx0
    const now = Math.max(ac.currentTime, playCtx0.current);
    metroGrid.current = { beat, beatsPerLoop, offset, next: 0, clicks, loopLen };
    // First click at or after now.
    let next = clicks
      ? clicks.length * Math.floor((now - playCtx0.current + offset) / loopLen)
      : Math.ceil((now - playCtx0.current + offset) / beat - 1e-6);
    while (clickTime(next) < now - 1e-6) next += 1;
    metroGrid.current.next = next;
  }, [clickTime]);

  /** Queue the clicks due in the next ~120 ms on the audio clock. */
  const scheduleClicks = useCallback(() => {
    const ac = ctx.current;
    const out = metroGain.current;
    const g = metroGrid.current;
    if (!ac || !out || !metro.current.on || g.beat <= 0 || playing.current.length === 0) return;
    const horizon = ac.currentTime + 0.12;
    for (;;) {
      const when = clickTime(g.next);
      if (when > horizon) break;
      if (when >= ac.currentTime - 0.005) {
        const k = g.beatsPerLoop ? ((g.next % g.beatsPerLoop) + g.beatsPerLoop) % g.beatsPerLoop : g.next;
        click(ac, out, Math.max(when, ac.currentTime), ((k % 4) + 4) % 4 === 0);
      }
      g.next += 1;
    }
  }, [clickTime]);

  const stopSources = () => {
    playing.current.forEach((n) => {
      n.onended = null;
      n.stop();
    });
    playing.current = [];
  };

  const position = useCallback(() => {
    const ac = ctx.current;
    if (!ac || playing.current.length === 0) return offset.current;
    const elapsed = Math.max(0, ac.currentTime - playCtx0.current);
    const l = loop.current;
    if (l && l.end > l.start) {
      const len = l.end - l.start;
      return l.start + ((((playFrom.current - l.start + elapsed) % len) + len) % len);
    }
    return Math.min(duration, playFrom.current + elapsed);
  }, [duration]);

  // The loop region of each track as its own seamless buffer, rebuilt when the region (or the song) changes.
  const loopBuffers = useRef(new Map<string, { source: AudioBuffer; region: string; buffer: AudioBuffer }>());
  const loopBuffer = useCallback((ac: AudioContext, track: Loaded, l: LoopRegion) => {
    const region = `${l.start}:${l.end}`;
    const { buffer } = track;
    const cached = loopBuffers.current.get(track.key);
    if (cached?.source === buffer && cached.region === region) return cached.buffer;
    const sr = buffer.sampleRate;
    const a = Math.max(0, Math.round((l.start - winStart()) * sr));
    const b = Math.min(buffer.length, Math.max(a + 1, Math.round((l.end - winStart()) * sr)));
    // A saved sample looped whole is already seamless: play it untouched.
    if (win.current?.preLooped && a <= 2 && b >= buffer.length - 2) return buffer;
    const out = ac.createBuffer(buffer.numberOfChannels, b - a, sr);
    seamlessChannels(channelsOf(buffer), a, b, sr).forEach((ch, c) => out.copyToChannel(ch, c));
    loopBuffers.current.set(track.key, { source: buffer, region, buffer: out });
    return out;
  }, []);

  const startAt = useCallback(
    (from: number) => {
      const ac = ctx.current;
      if (!ac || tracks.current.length === 0) return;
      void ac.resume();
      stopSources();
      const l = loop.current && loop.current.end > loop.current.start ? loop.current : null;
      if (l && (from < l.start || from >= l.end)) from = l.start;
      const when = ac.currentTime + 0.05;
      playFrom.current = from;
      playCtx0.current = when;
      playing.current = tracks.current.map((track) => {
        const { buffer, gain } = track;
        const node = ac.createBufferSource();
        node.connect(gain);
        if (l) {
          // Native, sample-accurate looping of a seamless copy of the region:
          // every stem wraps on the same sample, without a click.
          node.buffer = loopBuffer(ac, track, l);
          node.loop = true;
          node.start(when, from - l.start);
        } else {
          node.buffer = buffer;
          const at = Math.max(0, from - winStart());
          node.start(when, at, Math.max(0, buffer.duration - at));
        }
        return node;
      });
      resetGrid();
      // Queue beat 1 now: the timer below only starts after React re-renders,
      // by which time the first click would already be in the past.
      scheduleClicks();
      // All sources end together; listen on one.
      const first = playing.current[0];
      if (first)
        first.onended = () => {
          stopSources();
          offset.current = 0;
          setIsPlaying(false);
        };
      setIsPlaying(true);
    },
    [resetGrid, scheduleClicks, loopBuffer],
  );

  // Click scheduler: every 25 ms, queue the clicks due in the next ~120 ms on
  // the audio clock, so they stay sample-tight with the stems.
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(scheduleClicks, 25);
    return () => clearInterval(timer);
  }, [isPlaying, scheduleClicks]);

  /** Turn the metronome on/off or change its tempo, downbeat or volume. */
  const setMetronome = useCallback((settings: Partial<MetronomeSettings>) => {
    metro.current = { ...metro.current, ...settings };
    const ac = ctx.current;
    if (ac && metroGain.current) metroGain.current.gain.setTargetAtTime(metro.current.volume, ac.currentTime, 0.02);
    resetGrid();
    scheduleClicks();
  }, [resetGrid, scheduleClicks]);

  const pause = useCallback(() => {
    offset.current = position();
    stopSources();
    setIsPlaying(false);
  }, [position]);

  const toggle = useCallback(() => {
    if (playing.current.length) pause();
    else startAt(offset.current >= duration ? 0 : offset.current);
  }, [pause, startAt, duration]);

  /** Loop playback between two song positions (seconds), or null for straight playback. */
  const setLoop = useCallback(
    (region: LoopRegion | null) => {
      const prev = loop.current;
      if (prev?.start === region?.start && prev?.end === region?.end) return;
      const at = position();
      loop.current = region;
      if (playing.current.length) startAt(region && (at < region.start || at >= region.end) ? region.start : at);
      else if (region) offset.current = region.start;
    },
    [position, startAt],
  );

  /** Mix the tracks between two positions with the given gains into a WAV, like what you hear. */
  /**
   * How smoothly a loop wraps at these gains (see seamRatio in seam.ts).
   * `downbeats`: the loop's bar lines in seconds, start to end inclusive.
   */
  const measureSeam = useCallback((downbeats: number[], beatSeconds: number, gains: Record<string, number>) => {
    const list = tracks.current.filter((t) => (gains[t.key] ?? 0) > 0);
    if (!list.length || !tracks.current.length) return null;
    const sr = tracks.current[0].buffer.sampleRate;
    const total = tracks.current[0].buffer.length;
    const shift = Math.round(winStart() * sr);
    const window = (at: number, n: number) => {
      const t0 = at - shift;
      if (t0 < 0 || t0 + n > total) return null;
      const out = new Float32Array(n);
      for (const t of list) {
        const g = (gains[t.key] ?? 0) / t.buffer.numberOfChannels;
        for (let c = 0; c < t.buffer.numberOfChannels; c++) {
          const ch = t.buffer.getChannelData(c);
          for (let i = 0; i < n; i++) out[i] += ch[t0 + i] * g;
        }
      }
      return out;
    };
    return seamRatio(window, downbeats.map((s) => Math.round(s * sr)), beatSeconds * sr, sr);
  }, []);

  /** The loop as a WAV, as it plays: seamless, at these gains. `beats` marks it as a loop for DAWs. */
  const exportWav = useCallback((region: LoopRegion, gains: Record<string, number>, beats?: number, root?: number | null) => {
    const list = tracks.current;
    if (!list.length) return null;
    const sr = list[0].buffer.sampleRate;
    const a = Math.max(0, Math.round((region.start - winStart()) * sr));
    const b = Math.min(list[0].buffer.length, Math.round((region.end - winStart()) * sr));
    const whole = !!win.current?.preLooped && a <= 2 && b >= list[0].buffer.length - 2;
    const channels = Math.max(...list.map((t) => t.buffer.numberOfChannels));
    const out = Array.from({ length: channels }, () => new Float32Array(Math.max(0, b - a)));
    for (const t of list) {
      const g = gains[t.key] ?? 0;
      if (!g) continue;
      const loop = whole ? channelsOf(t.buffer).map((ch) => ch.slice(a, b)) : seamlessChannels(channelsOf(t.buffer), a, b, sr);
      for (let c = 0; c < channels; c++) {
        const src = loop[Math.min(c, loop.length - 1)]; // a mono stem fills every channel
        const dst = out[c];
        for (let i = 0; i < dst.length; i++) dst[i] += src[i] * g;
      }
    }
    // The stems you kept can add up past full scale: bring a clipping mix down
    // to -1 dBFS rather than flatten its peaks (which would crackle every lap).
    let peak = 0;
    for (const ch of out) for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]));
    if (peak > 1) {
      const g = 10 ** (-1 / 20) / peak;
      for (const ch of out) for (let i = 0; i < ch.length; i++) ch[i] *= g;
    }
    return encodeWav(out, sr, beats, root);
  }, []);

  const seek = useCallback(
    (seconds: number) => {
      const t = Math.max(0, Math.min(duration, seconds));
      if (playing.current.length) startAt(t);
      else offset.current = t;
    },
    [startAt, duration],
  );

  /** What each track is playing right now, after its fader: RMS level 0–1 per key. Cheap; call every frame. */
  const meterData = useRef<Float32Array<ArrayBuffer> | null>(null);
  const levels = useCallback(() => {
    const out: Record<string, number> = {};
    for (const t of tracks.current) {
      if (!meterData.current || meterData.current.length !== t.meter.fftSize)
        meterData.current = new Float32Array(t.meter.fftSize);
      const d = meterData.current;
      t.meter.getFloatTimeDomainData(d);
      let sum = 0;
      for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
      out[t.key] = Math.sqrt(sum / d.length);
    }
    return out;
  }, []);

  /** Linear gain 0–1 per track key; changes ramp over ~20 ms to avoid clicks. */
  const setGains = useCallback((gains: Record<string, number>) => {
    const ac = ctx.current;
    if (!ac) return;
    for (const t of tracks.current) t.gain.gain.setTargetAtTime(gains[t.key] ?? 0, ac.currentTime, 0.02);
  }, []);

  /** A track's decoded audio (e.g. "vocals"), once loaded; null before. */
  const bufferOf = useCallback((key: string) => tracks.current.find((t) => t.key === key)?.buffer ?? null, []);

  return {
    total: sources?.length ?? 0,
    bufferOf,
    loaded,
    ready,
    failed,
    duration,
    tracks: info,
    isPlaying,
    position,
    toggle,
    pause,
    seek,
    setGains,
    levels,
    setLoop,
    exportWav,
    measureSeam,
    setMetronome,
  };
}
