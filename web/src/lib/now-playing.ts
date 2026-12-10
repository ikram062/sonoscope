import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { SongHit } from "./lyrics-api";
import { track } from "./analytics";
import { approach, useFrame } from "./use-frame";
import { quietSignal, type BeatSignal } from "./beat-signal";

/** A page's backdrop: its cover, and the element the light comes from. */
export type Stage = {
  id: symbol;
  artwork: string;
  focus: () => HTMLElement | null;
};

/** Moves a media element to `at` seconds, now or once it knows its length. */
function seekTo(el: HTMLMediaElement, at: number) {
  if (el.readyState >= 1) el.currentTime = at;
  else
    el.addEventListener("loadedmetadata", () => (el.currentTime = at), {
      once: true,
    });
}

/**
 * The 30 s preview player, for the whole app: a song keeps playing as you move
 * between pages. With an analyser for the bars and the backdrop that move with it,
 * the song that's playing (for the mini player), and the beat, worked out once a frame.
 */
export function usePreviewPlayer() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const loaded = useRef<string | null>(null); // the url in `audio`
  const ctx = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [song, setSong] = useState<SongHit | null>(null); // the last one played
  const [clock, setClock] = useState({ url: "", t: 0, d: 30 });

  useEffect(
    () => () => {
      audio.current?.pause();
      void ctx.current?.close();
    },
    [],
  );

  const stop = useCallback(() => {
    audio.current?.pause();
    setPlaying(null);
  }, []);

  /** Plays `url` from `at` seconds (or from where it was paused, when it's the one loaded). */
  const play = useCallback((url: string, at?: number, of?: SongHit) => {
    if (of) setSong(of);
    let a = audio.current;
    if (!a || loaded.current !== url) {
      a?.pause();
      a = new Audio();
      a.crossOrigin = "anonymous"; // Apple serves previews with CORS: the analyser can read them
      a.preload = "auto";
      a.src = url;
      const el = a;
      el.ontimeupdate = () =>
        setClock({ url, t: el.currentTime, d: el.duration || 30 });
      el.onended = () => setPlaying(null);
      try {
        ctx.current ??= new AudioContext();
        const node = ctx.current.createAnalyser();
        node.fftSize = 512;
        node.smoothingTimeConstant = 0.5; // bars and beat are eased in JS
        ctx.current.createMediaElementSource(el).connect(node);
        node.connect(ctx.current.destination);
        analyser.current = node;
      } catch {
        analyser.current = null; // plays without bars
      }
      audio.current = el;
      loaded.current = url;
      setClock({ url, t: at ?? 0, d: 30 });
    }
    const el = a;
    if (at !== undefined) seekTo(el, at);
    void ctx.current?.resume();
    setPlaying(url);
    void el.play().then(
      () => track("song_preview_played"),
      () => setPlaying(null),
    );
  }, []);

  const toggle = useCallback(
    (url: string, of?: SongHit) =>
      playing === url ? stop() : play(url, undefined, of),
    [playing, play, stop],
  );

  /** Stops, and forgets the song (the mini player's close). */
  const clear = useCallback(() => {
    audio.current?.pause();
    setPlaying(null);
    setSong(null);
  }, []);

  /** Where `url` is (seconds), live from the element; null when it isn't the one loaded. */
  const timeOf = useCallback(
    (url: string) =>
      audio.current && loaded.current === url
        ? audio.current.currentTime
        : null,
    [],
  );

  /** Levels 0–1 for `n` bars, low to high (each bar averages its band of the spectrum). */
  const levels = useCallback((n: number) => {
    const node = analyser.current;
    if (!node) return null;
    const bins = new Uint8Array(node.frequencyBinCount);
    node.getByteFrequencyData(bins);
    const top = bins.length * 0.7;
    return Array.from({ length: n }, (_, i) => {
      const lo = Math.floor((i / n) ** 1.6 * top) + 1;
      const hi = Math.max(lo + 1, Math.floor(((i + 1) / n) ** 1.6 * top) + 1);
      let sum = 0;
      for (let k = lo; k < hi; k++) sum += bins[k];
      return sum / (hi - lo) / 255;
    });
  }, []);

  /**
   * The beat, 0–1: how far the low end (≈90–350 Hz) is above its recent average, so
   * kicks stand out in quiet and loud songs alike. 0 when nothing plays. Raw: ease it.
   */
  const bassAvg = useRef(0.4);
  const beat = useCallback((dt: number) => {
    const node = analyser.current;
    const a = audio.current;
    if (!node || !a || a.paused) return 0;
    const bins = new Uint8Array(node.frequencyBinCount);
    node.getByteFrequencyData(bins);
    const bass = (bins[1] + bins[2] + bins[3] + bins[4]) / (4 * 255);
    const kick = Math.max(0, bass - bassAvg.current - 0.015) * 9; // the jump above the recent level
    bassAvg.current = approach(bassAvg.current, bass, dt, 700);
    return Math.max(0, Math.min(1, kick + bass ** 4 * 0.08));
  }, []);

  /** How far through `url` it is, 0–1, live from the element (0 when it isn't loaded). */
  const fraction = useCallback((url: string) => {
    const a = audio.current;
    return a && loaded.current === url && a.duration
      ? a.currentTime / a.duration
      : 0;
  }, []);

  /** Seconds played and length of `url`, for the player (0 when it isn't loaded). */
  const position = (url: string) =>
    clock.url === url ? { t: clock.t, d: clock.d } : { t: 0, d: 30 };

  // The music this frame, for everything that moves with it: worked out here once,
  // since the beat keeps a running average and must be read once a frame.
  const signal = useRef<BeatSignal>(quietSignal());
  useFrame((dt) => {
    const sig = signal.current;
    const on = !!audio.current && !audio.current.paused;
    const b = on ? beat(dt) : 0;
    sig.raw = b;
    sig.kick = approach(sig.kick, b, dt, b > sig.kick ? 40 : 220);
    sig.on = on;
    [sig.low, sig.mid, sig.high] = (on ? levels(3) : null) ?? [0, 0, 0];
  });

  // The page's own backdrop (the song page's cover), when it has one.
  const [stage, setStage] = useState<Stage | null>(null);

  return {
    playing,
    song,
    toggle,
    play,
    stop,
    clear,
    levels,
    fraction,
    timeOf,
    position,
    signal,
    stage,
    setStage,
  };
}

export type NowPlaying = ReturnType<typeof usePreviewPlayer>;

export const NowPlayingContext = createContext<NowPlaying | null>(null);

/** The app's preview player (see usePreviewPlayer). */
export function useNowPlaying(): NowPlaying {
  const v = useContext(NowPlayingContext);
  if (!v) throw new Error("useNowPlaying outside NowPlayingProvider");
  return v;
}

/**
 * Puts `artwork` behind the whole app while the calling page is open, its light
 * coming from `focus` (the page's cover). Without it, the backdrop shows only while
 * a song plays, with that song's cover.
 */
export function useBackdrop(
  artwork: string | null | undefined,
  focus: RefObject<HTMLElement | null>,
) {
  const { setStage } = useNowPlaying();
  useEffect(() => {
    if (!artwork) return;
    const id = Symbol(artwork);
    setStage({ id, artwork, focus: () => focus.current });
    return () => setStage((s) => (s?.id === id ? null : s));
  }, [artwork, focus, setStage]);
}
