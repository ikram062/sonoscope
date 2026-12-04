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
    [duration],
  );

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
  };
}
