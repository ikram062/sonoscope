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
import {
  SpotifyPlayback,
  findSpotifyTrack,
  spotifyConfigured,
  useSpotifySignedIn,
} from "./spotify";
import { grooveOf, type Groove } from "./groove";

const FULL_PREF = "sonoscope.fullSongs";

/** A page's backdrop: its cover, and the element the light comes from. */
export type Stage = {
  id: symbol;
  artwork: string;
  /** The page's song (its preview URL): the backdrop moves only when it plays. */
  preview?: string | null;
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
 * The app's player: a song keeps playing as you move between pages. Plays the 30 s
 * catalogue preview, with an analyser for the bars and the backdrop that move with it;
 * or, with Spotify connected, the full song (lib/spotify), whose beat comes from its
 * tempo (lib/groove) since its audio can't be heard. Songs are known by their preview
 * URL either way. Also the song that's playing (for the mini player), and the beat,
 * worked out once a frame.
 */
export function usePreviewPlayer() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const loaded = useRef<string | null>(null); // the url in `audio`
  const ctx = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [song, setSong] = useState<SongHit | null>(null); // the last one played
  const songRef = useRef<SongHit | null>(null);
  // Where `url` is: seconds played, its length, and whether it's the full song.
  const [clock, setClock] = useState({ url: "", t: 0, d: 30, full: false });

  // Full songs: on when Spotify is connected, unless switched off.
  const signedIn = useSpotifySignedIn();
  const [fullPref, setFullPref] = useState(
    () => localStorage.getItem(FULL_PREF) !== "off",
  );
  const fullSongs = spotifyConfigured && signedIn && fullPref;
  const setFullSongs = useCallback((on: boolean) => {
    localStorage.setItem(FULL_PREF, on ? "on" : "off");
    setFullPref(on);
  }, []);
  /** Why the full song didn't play, when it didn't. */
  const [notice, setNotice] = useState<string | null>(null);
  /** Where the full song plays: in this page, or on your Spotify app. */
  const [where, setWhere] = useState<"page" | "app" | null>(null);

  const spotify = useRef<SpotifyPlayback | null>(null);
  const full = useRef<{ url: string; uri: string; started: number } | null>(
    null,
  ); // the full song loaded, if any
  const groove = useRef<{ url: string; g: Groove | null } | null>(null);
  const request = useRef(0); // the latest play: older ones that finish late give up
  const signal = useRef<BeatSignal>(quietSignal()); // see the frame loop below
  const bassAvg = useRef(0.4); // the low end's recent level, for the beat

  /** The Spotify player, made on first use. Follows pauses, ends and resumes made outside. */
  const sp = useCallback(
    () =>
      (spotify.current ??= new SpotifyPlayback(() => {
        const f = full.current;
        const c = spotify.current?.clock;
        if (!f || !c || performance.now() - f.started < 2000) return;
        const ours = c.uri === f.uri;
        if (ours && !c.paused) setPlaying(f.url);
        else setPlaying((p) => (p === f.url ? null : p));
        // Spotify carrying on to a song of its own choosing, in this page: stop it.
        if (!ours && !c.paused && spotify.current?.where === "page")
          void spotify.current.pause();
      })),
    [],
  );

  useEffect(
    () => () => {
      audio.current?.pause();
      void ctx.current?.close();
      spotify.current?.destroy();
    },
    [],
  );

  const stopFull = useCallback(() => {
    if (!full.current) return;
    void spotify.current?.pause().catch(() => {});
  }, []);

  const stop = useCallback(() => {
    request.current++;
    audio.current?.pause();
    stopFull();
    setPlaying(null);
  }, [stopFull]);

  /** Plays the preview `url` from `at` seconds (or from where it was paused). */
  const playPreview = useCallback((url: string, at?: number) => {
    let a = audio.current;
    if (!a || loaded.current !== url) {
      a?.pause();
      a = new Audio();
      a.crossOrigin = "anonymous"; // Apple serves previews with CORS: the analyser can read them
      a.preload = "auto";
      a.src = url;
      const el = a;
      el.ontimeupdate = () =>
        setClock({ url, t: el.currentTime, d: el.duration || 30, full: false });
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
      bassAvg.current = 0.4; // a new song: its beat is measured against its own level
    }
    setClock((c) =>
      c.url === url && !c.full ? c : { url, t: at ?? 0, d: 30, full: false },
    );
    const el = a;
    if (at !== undefined) seekTo(el, at);
    void ctx.current?.resume();
    setPlaying(url);
    void el.play().then(
      () => track("song_preview_played"),
      () => setPlaying(null),
    );
  }, []);

  /** Plays the full song on Spotify; the preview, saying why, when it can't. */
  const playFull = useCallback(
    async (url: string, at: number | undefined, hit: SongHit) => {
      const n = ++request.current;
      audio.current?.pause();
      setPlaying(url);
      const player = sp();
      try {
        const f = full.current;
        const midway = player.now() < player.clock.duration - 1;
        if (f?.url === url && at === undefined && player.clock.uri === f.uri && midway) {
          await player.resume();
        } else {
          const t = await findSpotifyTrack(hit);
          if (n !== request.current) return;
          if (!t) throw new Error("This song isn't on Spotify.");
          full.current = { url, uri: t.uri, started: performance.now() };
          setClock({ url, t: at ?? 0, d: t.duration, full: true });
          if (groove.current?.url !== url) {
            groove.current = { url, g: null };
            void grooveOf(hit).then((g) => {
              if (groove.current?.url === url) groove.current = { url, g };
            });
          }
          await player.play(t.uri, at ?? 0);
          full.current.started = performance.now();
        }
        if (n !== request.current) return;
        setWhere(player.where);
      } catch (e) {
        if (n !== request.current) return;
        full.current = null;
        setNotice(
          `${e instanceof Error ? e.message : "Spotify didn't play it."} Playing the preview.`,
        );
        playPreview(url);
      }
    },
    [sp, playPreview],
  );

  /**
   * Plays `url` (a song's preview URL) from `at` seconds, or from where it was paused:
   * the full song when Spotify is on (`at` in the song's time), else the preview.
   */
  const play = useCallback(
    (url: string, at?: number, of?: SongHit) => {
      if (of) {
        setSong(of);
        songRef.current = of;
      }
      setNotice(null);
      const hit = of ?? (songRef.current?.preview === url ? songRef.current : null);
      if (fullSongs && hit) {
        void playFull(url, at, hit);
        return;
      }
      request.current++;
      stopFull();
      full.current = null;
      playPreview(url, at);
    },
    [fullSongs, playFull, playPreview, stopFull],
  );

  const toggle = useCallback(
    (url: string, of?: SongHit) =>
      playing === url ? stop() : play(url, undefined, of),
    [playing, play, stop],
  );

  /** Stops, and forgets the song (the mini player's close). */
  const clear = useCallback(() => {
    stop();
    setSong(null);
    songRef.current = null;
  }, [stop]);

  /** Whether `url` plays (or would play) in full: the clock is then the song's own. */
  const isFull = (url: string) => (clock.url === url ? clock.full : fullSongs);

  /** Where `url` is (seconds), live from the element; null when it isn't the one loaded. */
  const timeOf = useCallback(
    (url: string) =>
      full.current?.url === url && spotify.current
        ? spotify.current.now()
        : audio.current && loaded.current === url
          ? audio.current.currentTime
          : null,
    [],
  );

  /** Levels 0–1 for `n` bars, low to high (each bar averages its band of the spectrum). */
  const levels = useCallback((n: number) => {
    if (full.current) {
      // A full song: a spectrum made up from the beat (its audio can't be read).
      const s = signal.current;
      const now = performance.now();
      return Array.from({ length: n }, (_, i) => {
        const f = i / Math.max(1, n - 1);
        const v =
          (1 - f) * s.low * 0.85 +
          (1 - Math.abs(f - 0.45) * 2) * s.mid * 0.55 +
          f * s.high * 0.6 +
          0.07 * Math.sin(now / 260 + i * 1.7) * (0.4 + s.kick);
        return Math.max(0, Math.min(1, v));
      });
    }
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
    const sp = spotify.current;
    if (full.current?.url === url && sp)
      return sp.clock.duration ? sp.now() / sp.clock.duration : 0;
    const a = audio.current;
    return a && loaded.current === url && a.duration
      ? a.currentTime / a.duration
      : 0;
  }, []);

  /** Seconds played and length of `url`, for the player (0 and `length` when it isn't loaded). */
  const position = (url: string, length = 30) =>
    clock.url === url ? { t: clock.t, d: clock.d } : { t: 0, d: length };

  // The music this frame, for everything that moves with it: worked out here once,
  // since the beat keeps a running average and must be read once a frame.
  const lastTick = useRef(0);
  useFrame((dt, now) => {
    const sig = signal.current;
    const f = full.current;
    const player = spotify.current;
    if (f && player) {
      // The full song: a hit on each beat of its tempo, hats on the eighths between.
      const on = !player.clock.paused && player.clock.uri === f.uri;
      const t = player.now();
      const g = groove.current?.url === f.url ? groove.current.g : null;
      let raw = 0;
      let [low, mid, high] = [0.25, 0.3, 0.2];
      if (on && g) {
        const ph = ((((t - (g.beat ?? 0)) * g.bpm) / 60) % 1 + 1) % 1;
        raw = Math.exp(-ph * 9) * (g.beat === null ? 0.55 : 1); // softer when unplaced
        low = 0.3 + 0.6 * raw;
        mid = 0.38 + 0.12 * Math.sin(t * 1.3) + 0.15 * raw;
        high = 0.25 + 0.3 * Math.exp(-((ph * 2) % 1) * 12);
      }
      sig.raw = raw;
      sig.kick = approach(sig.kick, raw, dt, raw > sig.kick ? 40 : 220);
      sig.on = on;
      [sig.low, sig.mid, sig.high] = on ? [low, mid, high] : [0, 0, 0];
      // The clock for the player's text, 4 times a second; the end of the song.
      if (on && now - lastTick.current > 250) {
        lastTick.current = now;
        setClock((c) => (c.url === f.url ? { ...c, t } : c));
        if (player.clock.duration && t >= player.clock.duration - 0.25) stop();
      }
      return;
    }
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
    fullSongs,
    setFullSongs,
    isFull,
    notice,
    where,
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
  preview?: string | null,
) {
  const { setStage } = useNowPlaying();
  useEffect(() => {
    if (!artwork) return;
    const id = Symbol(artwork);
    setStage({ id, artwork, preview, focus: () => focus.current });
    return () => setStage((s) => (s?.id === id ? null : s));
  }, [artwork, focus, preview, setStage]);
}
