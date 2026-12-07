import { useCallback, useEffect, useRef, useState } from "react";

/** One audio source in the mixer. `data` is a URL to fetch or a local File. */
export type PlayerSource = { key: string; data: string | File };

export type PlayerTrack = {
  key: string;
  /** Normalised against the loudest track, so quiet stems look quiet. */
  peaks: number[];
};

type Loaded = { key: string; buffer: AudioBuffer; gain: GainNode };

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

/** 16-bit PCM WAV from planar float channels. */
function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const frames = channels[0]?.length ?? 0;
  const n = channels.length;
  const view = new DataView(new ArrayBuffer(44 + frames * n * 2));
  const text = (o: number, t: string) => [...t].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + frames * n * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, n, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * n * 2, true);
  view.setUint16(32, n * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, frames * n * 2, true);
  let o = 44;
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < n; c++) {
      const v = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  return new Blob([view], { type: "audio/wav" });
}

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
export function useStemPlayer(sources: PlayerSource[] | null) {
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
    const ac = new AudioContext();
    ctx.current = ac;
    const mg = ac.createGain();
    mg.gain.value = metro.current.volume;
    mg.connect(ac.destination);
    metroGain.current = mg;

    Promise.all(
      sources.map(async (s) => {
        try {
          const bytes =
            typeof s.data === "string"
              ? await fetch(s.data).then((r) => {
                  if (!r.ok) throw new Error(`HTTP ${r.status}`);
                  return r.arrayBuffer();
                })
              : await s.data.arrayBuffer();
          const buffer = await ac.decodeAudioData(bytes);
          if (!cancelled) setLoaded((n) => n + 1);
          return { key: s.key, buffer };
        } catch {
          if (!cancelled) setFailed((f) => [...f, s.key]);
          return null;
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const ok = results.filter((r): r is { key: string; buffer: AudioBuffer } => r !== null);
      tracks.current = ok.map(({ key, buffer }) => {
        const gain = ac.createGain();
        gain.connect(ac.destination);
        return { key, buffer, gain };
      });
      const raw = ok.map((r) => rawPeaks(r.buffer));
      const top = Math.max(1e-6, ...raw.flat());
      // sqrt keeps quiet material visible without hiding loudness differences.
      setInfo(ok.map((r, i) => ({ key: r.key, peaks: raw[i].map((p) => Math.max(4, Math.sqrt(p / top) * 100)) })));
      // The first source defines the timeline (the stems; an untrimmed original is longer).
      setDuration(ok[0]?.buffer.duration ?? 0);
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
      void ac.close();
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
      playing.current = tracks.current.map(({ buffer, gain }) => {
        const node = ac.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        if (l) {
          // Native, sample-accurate looping: every stem wraps on the same sample.
          node.loop = true;
          node.loopStart = l.start;
          node.loopEnd = l.end;
          node.start(when, from);
        } else {
          node.start(when, from, Math.max(0, duration - from));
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
    [duration, resetGrid, scheduleClicks],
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
  const exportWav = useCallback((region: LoopRegion, gains: Record<string, number>) => {
    const list = tracks.current;
    if (!list.length) return null;
    const sr = list[0].buffer.sampleRate;
    const a = Math.max(0, Math.round(region.start * sr));
    const b = Math.min(list[0].buffer.length, Math.round(region.end * sr));
    const channels = Math.max(...list.map((t) => t.buffer.numberOfChannels));
    const out = Array.from({ length: channels }, () => new Float32Array(Math.max(0, b - a)));
    for (const t of list) {
      const g = gains[t.key] ?? 0;
      if (!g) continue;
      for (let c = 0; c < channels; c++) {
        const src = t.buffer.getChannelData(Math.min(c, t.buffer.numberOfChannels - 1));
        const dst = out[c];
        for (let i = 0; i < dst.length; i++) dst[i] += src[a + i] * g;
      }
    }
    return encodeWav(out, sr);
  }, []);

  const seek = useCallback(
    (seconds: number) => {
      const t = Math.max(0, Math.min(duration, seconds));
      if (playing.current.length) startAt(t);
      else offset.current = t;
    },
    [startAt, duration],
  );

  /** Linear gain 0–1 per track key; changes ramp over ~20 ms to avoid clicks. */
  const setGains = useCallback((gains: Record<string, number>) => {
    const ac = ctx.current;
    if (!ac) return;
    for (const t of tracks.current) t.gain.gain.setTargetAtTime(gains[t.key] ?? 0, ac.currentTime, 0.02);
  }, []);

  return {
    total: sources?.length ?? 0,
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
    setLoop,
    exportWav,
    setMetronome,
  };
}
