import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  History,
  LoaderCircle,
  Lock,
  Pause,
  Play,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { Footer } from "../../components/shell";
import { Eyebrow, Serif } from "../../components/ui";
import { LyricsView } from "../../components/lyrics";
import { TempoKey } from "../../components/tempo-key";
import {
  clearRecent,
  forgetSearch,
  rememberSearch,
  rememberSong,
  useRecent,
} from "../../lib/recent";
import {
  getLyrics,
  previewSync,
  searchSongs,
  type Lyrics,
  type SongHit,
} from "../../lib/lyrics-api";
import { useCoverColor } from "../../lib/cover-color";
import { getSongInfo, type SongInfo } from "../../lib/song-api";
import { fadeUp, stagger } from "../../lib/motion";
import { spectrumGradient } from "../../lib/sonoscope";
import { track } from "../../lib/analytics";
import { approach, useFrame } from "../../lib/use-frame";

/**
 * Song Search: any song's cover, a 30 s preview, its story, credits, sample history
 * and lyrics, then one click to find its loop (with the person's own file).
 */

const SUGGESTIONS = [
  "Frank Ocean",
  "Daft Punk",
  "SZA",
  "Kanye West",
  "Daniel Caesar",
  "Billie Eilish",
  "Bruno Mars",
];
const BARS = 28;
const year = (iso: string | null) => (iso ? new Date(iso).getFullYear() : null);
const songKey = (s: SongHit) => `${s.artist}|${s.title}`;

// One curve for the whole page: a long, soft ease-out (fast start, no overshoot).
const EASE = [0.22, 1, 0.36, 1] as const;
/** The cover's flight between the grid and the song page, in seconds. */
const GLIDE = 0.55;

/**
 * Flies `el` from the box `from` (where the other cover was on screen) to where it
 * now sits: transform only, so it stays on the compositor and can't stutter.
 */
function fly(
  el: HTMLElement,
  from: DOMRect,
  fromRadius: number,
  toRadius: number,
) {
  const to = el.getBoundingClientRect();
  if (!to.width || !to.height) return;
  const sx = from.width / to.width;
  const sy = from.height / to.height;
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  const timing = {
    duration: GLIDE * 1000,
    easing: `cubic-bezier(${EASE.join(",")})`,
  };
  el.style.transformOrigin = "0 0";
  el.style.zIndex = "30";
  const move = el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
      { transform: "none" },
    ],
    timing,
  );
  // The corners keep the card's look while it scales (separate: radius isn't compositor work).
  el.animate(
    [
      { borderRadius: `${fromRadius / sx}px` },
      { borderRadius: `${toRadius}px` },
    ],
    timing,
  );
  void move.finished.then(() => (el.style.zIndex = ""));
}

/** Pins a leaving view where it is on screen, so scrolling the page can't move it while it fades. */
function freeze(el: HTMLElement | null, z: number) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  Object.assign(el.style, {
    position: "fixed",
    top: `${r.top}px`,
    left: `${r.left}px`,
    width: `${r.width}px`,
    margin: "0",
    pointerEvents: "none",
    zIndex: String(z),
  });
}
/**
 * Fades a block in around the flying cover, `delay` seconds after the click. A CSS
 * animation (@keyframes rise in index.css), so the browser runs it off the main
 * thread. Fill "backwards" only: once done it lets go, so tap feedback still works.
 */
const rise = (delay: number) => ({
  style: {
    animation: `rise .6s cubic-bezier(${EASE.join(",")}) ${delay}s backwards`,
  },
});

/** Moves a media element to `at` seconds, now or once it knows its length. */
function seekTo(el: HTMLMediaElement, at: number) {
  if (el.readyState >= 1) el.currentTime = at;
  else
    el.addEventListener("loadedmetadata", () => (el.currentTime = at), {
      once: true,
    });
}

/** The 30 s preview, with an analyser for the bars that move with it. */
function usePreview() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const loaded = useRef<string | null>(null); // the url in `audio`
  const ctx = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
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
  const play = useCallback((url: string, at?: number) => {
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
    (url: string) => (playing === url ? stop() : play(url)),
    [playing, play, stop],
  );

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

  return {
    playing,
    toggle,
    play,
    stop,
    levels,
    beat,
    fraction,
    timeOf,
    position,
  };
}

/**
 * Splits a catalogue title into what to show big and what to show small:
 * "Thinkin Bout You (feat. X) - 2012 Remaster" → main "Thinkin Bout You",
 * credit "X", tag "2012 Remaster".
 */
function splitTitle(title: string) {
  let main = title.trim();
  let credit: string | null = null;
  let tag: string | null = null;
  const feat = main.match(
    /\s*[([]\s*(feat\.?|ft\.?|featuring|with)\s+([^)\]]+)[)\]]/i,
  );
  if (feat) {
    credit = `${/^with$/i.test(feat[1]) ? "with" : "feat."} ${feat[2].trim()}`;
    main = main.replace(feat[0], " ").replace(/\s+/g, " ").trim();
  }
  const kinds =
    "remaster|remastered|version|edit|mix|remix|live|mono|stereo|demo|acoustic|instrumental|radio|extended|deluxe|bonus|session";
  const dash = main.match(
    new RegExp(`\\s+-\\s+([^-]*(?:${kinds})[^-]*)$`, "i"),
  );
  const paren = main.match(
    new RegExp(`\\s*[([]([^)\\]]*(?:${kinds})[^)\\]]*)[)\\]]\\s*$`, "i"),
  );
  const v = dash ?? paren;
  if (v && v.index! > 0) {
    tag = v[1].trim();
    main = main.slice(0, v.index).trim();
  }
  return { main: main || title, credit, tag };
}

/** Big for short titles, smaller as they get longer, so a title never towers. */
function titleSize(t: string) {
  const n = t.length;
  if (n > 44) return "text-[26px] sm:text-[32px] lg:text-[36px]";
  if (n > 28) return "text-[30px] sm:text-[40px] lg:text-[46px]";
  if (n > 16) return "text-[34px] sm:text-[48px] lg:text-[58px]";
  return "text-[40px] sm:text-[58px] lg:text-[72px]";
}

const mmss = (t: number) =>
  `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

type Preview = ReturnType<typeof usePreview>;

/** Play and pause swapping with a little turn, rather than a hard cut. */
function PlayPause({ on, size }: { on: boolean; size: number }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={on ? "pause" : "play"}
        initial={{ scale: 0.7, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.7, opacity: 0 }}
        transition={{ duration: 0.18, ease: EASE }}
        className="grid place-items-center"
      >
        {on ? (
          <Pause size={size} fill="currentColor" />
        ) : (
          <Play size={size} fill="currentColor" className="ml-[2px]" />
        )}
      </motion.span>
    </AnimatePresence>
  );
}

/** Bars that move with the preview (and breathe gently when it's paused). */
function Bars({
  preview,
  active,
  className = "",
}: {
  preview: Preview;
  active: boolean;
  className?: string;
}) {
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const height = useRef<number[]>(Array(BARS).fill(0.1));
  const { levels } = preview;
  useFrame((dt, now) => {
    const lv = active ? levels(BARS) : null;
    refs.current.forEach((el, i) => {
      if (!el) return;
      const idle = 0.12 + 0.07 * Math.sin(now / 650 + i * 0.5);
      const target = lv ? 0.06 + lv[i] ** 1.3 * 0.94 : idle;
      const h = height.current[i];
      height.current[i] = approach(h, target, dt, target > h ? 28 : 140);
      el.style.transform = `scaleY(${height.current[i].toFixed(3)})`;
    });
  });
  return (
    <div aria-hidden className={`flex h-14 items-end gap-[3px] ${className}`}>
      {Array.from({ length: BARS }, (_, i) => (
        <span
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className="h-full w-[5px] origin-bottom rounded-full will-change-transform"
          style={{
            background: spectrumGradient,
            backgroundSize: `${BARS * 8}px 100%`,
            backgroundPosition: `${-i * 8}px 0`,
          }}
        />
      ))}
    </div>
  );
}

/** The search field: a thin spectrum edge and a soft glow, both brighter when focused. */
function SearchField({
  value,
  onChange,
  loading,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  loading: boolean;
  autoFocus: boolean;
}) {
  return (
    <div className="group/field relative">
      <div
        aria-hidden
        className="absolute -inset-4 rounded-[30px] opacity-[.12] blur-2xl transition-opacity duration-700 group-focus-within/field:opacity-25"
        style={{ background: spectrumGradient }}
      />
      <div className="relative rounded-[20px] p-px">
        <div
          aria-hidden
          className="absolute inset-0 rounded-[20px] opacity-30 transition-opacity duration-500 group-focus-within/field:opacity-70"
          style={{ background: spectrumGradient }}
        />
        <label className="relative flex items-center rounded-[19px] bg-ink">
          <span className="sr-only">Search any song</span>
          <Search size={19} className="ml-5 shrink-0 text-paper/45" />
          <input
            autoFocus={autoFocus}
            onFocus={(e) =>
              e.currentTarget.setSelectionRange(value.length, value.length)
            }
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Search any song or artist"
            className="h-[60px] w-full bg-transparent px-4 text-[17px] text-paper placeholder:text-paper/35 focus:outline-none"
          />
          {loading && (
            <LoaderCircle
              size={17}
              className="mr-5 shrink-0 animate-spin text-paper/40"
            />
          )}
        </label>
      </div>
    </div>
  );
}

function ResultCard({
  song,
  preview,
  onOpen,
  index,
  animateIn,
  coverRef,
}: {
  song: SongHit;
  preview: Preview;
  onOpen: () => void;
  index: number;
  coverRef: (el: HTMLDivElement | null) => void;
  /** Fade in (a new search); off when coming back from a song, so the cover can glide home. */
  animateIn: boolean;
}) {
  const on = !!song.preview && preview.playing === song.preview;
  const name = splitTitle(song.title);
  return (
    <motion.li
      initial={animateIn ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={{
        duration: 0.5,
        delay: Math.min(index, 8) * 0.03,
        ease: EASE,
      }}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => e.key === "Enter" && onOpen()}
        className="group block cursor-pointer rounded-2xl p-2 outline-none focus-visible:ring-1 focus-visible:ring-white/25"
      >
        <div
          ref={coverRef}
          style={{ borderRadius: 12 }}
          className="relative aspect-square overflow-hidden bg-white/[.05] shadow-[0_18px_40px_-22px_rgba(0,0,0,.9)]"
        >
          {song.artwork && (
            <img
              src={song.artwork}
              alt=""
              loading="lazy"
              className="size-full object-cover brightness-[.92] transition-[filter] duration-500 group-hover:brightness-105"
            />
          )}
          {song.preview && (
            <button
              type="button"
              aria-label={on ? "Pause preview" : "Play preview"}
              onClick={(e) => {
                e.stopPropagation();
                preview.toggle(song.preview!);
              }}
              className={`absolute bottom-2.5 right-2.5 grid size-10 place-items-center rounded-full bg-paper text-ink shadow-lg transition-opacity duration-300 ${on ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
            >
              <PlayPause on={on} size={15} />
            </button>
          )}
          {on && (
            <div className="absolute inset-x-3 bottom-3 right-16">
              <Bars preview={preview} active className="h-8 [&>span]:w-[3px]" />
            </div>
          )}
        </div>
        <p
          title={song.title}
          className="mt-3 line-clamp-2 px-1 text-[15px] font-medium leading-snug text-paper/85 transition-colors duration-300 group-hover:text-paper"
        >
          {name.main}
          {name.tag && (
            <span className="font-normal text-paper/40"> · {name.tag}</span>
          )}
        </p>
        <p className="truncate px-1 text-sm text-paper/45">
          {song.artist}
          {year(song.released) ? ` · ${year(song.released)}` : ""}
        </p>
      </div>
    </motion.li>
  );
}

/** Reads the lyrics along at the song's own timing, from a line the person picks. */
function useLyricsClock() {
  const [running, setRunning] = useState(false);
  const base = useRef({ at: 0, t: 0 }); // song time t at wall time `at`
  const getTime = useCallback(
    () =>
      running
        ? base.current.t + (performance.now() - base.current.at) / 1000
        : base.current.t,
    [running],
  );
  const play = (from?: number) => {
    base.current = { at: performance.now(), t: from ?? base.current.t };
    setRunning(true);
  };
  const pause = () => {
    base.current = { at: performance.now(), t: getTime() };
    setRunning(false);
  };
  const seek = (t: number) => {
    base.current = { at: performance.now(), t };
    setRunning(true);
  };
  return { running, getTime, play, pause, seek };
}

function SongDetail({
  song,
  preview,
  onBack,
  coverRef,
  query,
  onSearch,
}: {
  song: SongHit;
  preview: Preview;
  onBack: () => void;
  coverRef: React.Ref<HTMLDivElement>;
  query: string;
  onSearch: (v: string) => void;
}) {
  const navigate = useNavigate();
  // The heavy parts (lyrics, story, the cover's colour) wait until the cover has
  // landed, so nothing big is drawn while it flies.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), GLIDE * 1000 + 40);
    return () => clearTimeout(t);
  }, []);
  const [lyrics, setLyrics] = useState<{
    key: string;
    value: Lyrics | null;
  } | null>(null);
  const [info, setInfo] = useState<{
    key: string;
    value: SongInfo | null;
  } | null>(null);
  const key = songKey(song);
  const name = splitTitle(song.title);
  const lyr = lyrics?.key === key ? lyrics.value : undefined;
  const about = info?.key === key ? info.value : undefined;
  const clock = useLyricsClock();
  const url = song.preview;
  const on = !!url && preview.playing === url;
  const color = useCoverColor(settled ? song.artwork : null);
  const [sync, setSync] = useState<{
    key: string;
    offset: number | null;
  } | null>(null);
  // What the lyrics follow: the preview (once we know where it sits in the song) or
  // the read-along clock, for lines outside the preview.
  const [driver, setDriver] = useState<"preview" | "clock">("preview");

  useEffect(() => {
    let alive = true;
    getLyrics(song.title, song.artist, song.duration)
      .then((v) => alive && setLyrics({ key, value: v }))
      .catch(() => alive && setLyrics({ key, value: null }));
    getSongInfo(`${song.artist} - ${song.title}`)
      .then((v) => alive && setInfo({ key, value: v }))
      .catch(() => alive && setInfo({ key, value: null }));
    return () => {
      alive = false;
    };
  }, [song, key]);

  const firstLine = lyr?.lines?.find((l) => l.text)?.start ?? 0;
  const timed = !!lyr?.lines && lyr.sync !== "none";

  // Where the preview sits in the song, so the lyrics can follow it like Spotify's.
  useEffect(() => {
    if (!timed || !url) return;
    let alive = true;
    previewSync(song)
      .then((offset) => alive && setSync({ key, offset }))
      .catch(() => alive && setSync({ key, offset: null }));
    return () => {
      alive = false;
    };
  }, [timed, url, song, key]);

  const syncing = timed && !!url && sync?.key !== key;
  const offset = sync?.key === key ? sync.offset : null;
  const synced = offset !== null && !!url;
  const pos = url ? preview.position(url) : { t: 0, d: 30 };
  const {
    running: clockRunning,
    getTime: clockTime,
    pause: pauseClock,
    seek: seekClock,
  } = clock;
  const {
    timeOf,
    play: playAt,
    stop: stopPreview,
    toggle: togglePreview,
  } = preview;

  // Song time for the lyrics: the preview's playhead plus where it starts in the song.
  // Before anything plays, the preview's first line, so the panel opens there.
  const lyricTime = useCallback(() => {
    if (driver === "clock" || !synced) return clockTime();
    return (timeOf(url!) ?? 0) + offset!;
  }, [driver, synced, offset, url, timeOf, clockTime]);

  const playPreview = () => {
    if (!url) return;
    setDriver("preview");
    if (clockRunning) pauseClock();
    togglePreview(url);
  };

  // A tapped line: inside the preview, the preview jumps there; outside, read along.
  const seekLine = (t: number) => {
    if (synced && t >= offset! && t < offset! + pos.d - 0.5) {
      setDriver("preview");
      if (clockRunning) pauseClock();
      playAt(url!, t - offset!);
    } else {
      setDriver("clock");
      stopPreview();
      seekClock(t);
    }
  };

  // Everything that moves with the music, written straight to styles each frame:
  // --beat (eased kick) for the glow, cover and play button; the record's spin speeds
  // up and winds down; the progress bar and time follow the playhead smoothly.
  const stage = useRef<HTMLDivElement>(null);
  const record = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const clockText = useRef<HTMLSpanElement>(null);
  const motionState = useRef({ beat: 0, angle: 0, speed: 0 });
  const { beat: beatNow, fraction } = preview;
  useFrame((dt) => {
    const m = motionState.current;
    const b = on ? beatNow(dt) : 0;
    m.beat = approach(m.beat, b, dt, b > m.beat ? 40 : 220);
    stage.current?.style.setProperty("--beat", m.beat.toFixed(3));
    m.speed = approach(m.speed, on ? 112.5 : 0, dt, on ? 500 : 900); // deg/s: 3.2 s a turn
    m.angle = (m.angle + (m.speed * dt) / 1000) % 360;
    if (record.current)
      record.current.style.rotate = `${m.angle.toFixed(2)}deg`;
    if (url) {
      const f = fraction(url);
      if (fill.current)
        fill.current.style.transform = `scaleX(${f.toFixed(4)})`;
      if (knob.current) knob.current.style.left = `${(f * 100).toFixed(2)}%`;
      if (clockText.current)
        clockText.current.textContent = `${mmss(f * pos.d)} / ${mmss(pos.d)}`;
    }
  });

  const following = synced && driver === "preview";
  const lyricsNote = syncing
    ? "Syncing to the preview…"
    : following
      ? on
        ? "Live with the preview"
        : `Preview plays ${mmss(offset!)}–${mmss(offset! + pos.d)}`
      : timed
        ? clockRunning
          ? "Reading along at the song's timing"
          : "Tap a line to start there"
        : null;

  return (
    <div ref={stage} className="relative [--beat:0]">
      {/* The cover's colours, drifting slowly behind everything, breathing a little with the beat. */}
      {song.artwork && (
        <motion.div
          aria-hidden
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.2, ease: EASE }}
          className="pointer-events-none absolute -inset-x-20 -top-40 h-[640px]"
        >
          <div
            className="size-full"
            style={{ opacity: "calc(.28 + var(--beat) * .12)" }}
          >
            <motion.div
              className="relative size-full"
              animate={{ scale: [1.05, 1.15, 1.05], rotate: [0, 4, 0] }}
              transition={{ duration: 24, repeat: Infinity, ease: "easeInOut" }}
            >
              {/* Blurred small and scaled up: the same look as a 90 px blur at a fraction of the cost. */}
              <div
                className="absolute left-1/2 top-1/2 h-[10%] w-[10%] -translate-x-1/2 -translate-y-1/2 scale-[10] bg-cover bg-center blur-[9px] saturate-150"
                style={{ backgroundImage: `url(${song.artwork})` }}
              />
            </motion.div>
          </div>
        </motion.div>
      )}

      <div className="relative">
        {/* Back to the results, and a search bar: typing in it goes straight back to them. */}
        <div {...rise(0.12)} className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-sm text-paper/60 transition-colors hover:bg-white/[.06] hover:text-paper"
          >
            <ArrowLeft size={15} />{" "}
            <span className="max-sm:hidden">All results</span>
          </button>
          <label className="liquid ml-auto flex h-11 w-full max-w-md items-center rounded-full pl-4 pr-2">
            <span className="sr-only">Search another song</span>
            <Search size={16} className="shrink-0 text-paper/45" />
            <input
              value={query}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="Search another song"
              className="h-full w-full bg-transparent px-3 text-[15px] text-paper placeholder:text-paper/35 focus:outline-none"
            />
          </label>
        </div>

        {/* The song, full width: the cover (its record slides out while it plays) and
            the title with room to breathe, sized to its length. */}
        <header className="mt-6 flex flex-col gap-6 sm:flex-row sm:items-end sm:gap-8">
          {/* The cover, with its record sliding out and spinning while the preview plays. */}
          <div className="relative mr-16 size-44 shrink-0 sm:mr-14 sm:size-52 lg:mr-16 lg:size-60">
            <motion.div
              aria-hidden
              className="absolute inset-[4%]"
              initial={{ opacity: 0 }}
              animate={{ x: on ? "38%" : "17%", opacity: 1 }}
              transition={{
                x: { duration: 0.9, ease: EASE },
                opacity: { duration: 0.4, delay: 0.55 },
              }}
            >
              <div
                ref={record}
                className="relative size-full rounded-full shadow-2xl will-change-transform"
                style={{
                  background:
                    "conic-gradient(from 40deg, transparent 0 8%, rgba(255,255,255,.07) 12%, transparent 18% 55%, rgba(255,255,255,.05) 60%, transparent 66%), repeating-radial-gradient(circle at center, #111 0 2px, #1b1b1f 2px 4px), #111",
                }}
              >
                {song.artwork && (
                  <span
                    className="absolute inset-[34%] rounded-full bg-cover bg-center ring-4 ring-black/60"
                    style={{ backgroundImage: `url(${song.artwork})` }}
                  />
                )}
              </div>
            </motion.div>
            <div
              ref={coverRef}
              style={{ borderRadius: 16 }}
              className="relative size-full overflow-hidden bg-white/[.05] shadow-[0_30px_80px_-30px_rgba(0,0,0,.95)]"
            >
              {song.artwork && (
                <img
                  src={song.artwork}
                  alt=""
                  className="size-full object-cover"
                />
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1 sm:pb-1">
            <div {...rise(0.16)} className="flex flex-wrap items-center gap-2">
              <span className="label-mono">{song.genre ?? "Song"}</span>
              {name.tag && (
                <span className="rounded-full border border-white/[.12] px-2 py-0.5 text-[10px] font-medium uppercase tracking-[.08em] text-paper/55">
                  {name.tag}
                </span>
              )}
            </div>
            <h1
              {...rise(0.2)}
              title={song.title}
              className={`mt-3 line-clamp-3 text-balance font-semibold leading-[1.02] tracking-[-.045em] [overflow-wrap:anywhere] ${titleSize(name.main)}`}
            >
              {name.main}
            </h1>
            {name.credit && (
              <p
                {...rise(0.23)}
                className="mt-2 line-clamp-2 text-base text-paper/55 sm:text-lg"
              >
                {name.credit}
              </p>
            )}
            <p
              {...rise(0.26)}
              className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-paper/50"
            >
              <span className="max-w-full truncate font-medium text-paper/85">
                {song.artist}
              </span>
              {[
                song.album !== song.title && song.album,
                year(song.released),
                song.duration && mmss(song.duration),
              ]
                .filter(Boolean)
                .map((v) => (
                  <span
                    key={String(v)}
                    className="inline-flex min-w-0 items-center gap-2"
                  >
                    <span aria-hidden className="text-paper/25">
                      ·
                    </span>
                    <span className="truncate">{v}</span>
                  </span>
                ))}
            </p>
          </div>
        </header>

        <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,.92fr)_minmax(0,1.08fr)] lg:gap-10">
          <div>
            {song.preview && (
              <motion.div {...rise(0.26)} className="glass rounded-2xl p-5">
                <div className="flex items-center gap-4">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    transition={{ duration: 0.12 }}
                    onClick={playPreview}
                    className="grid size-14 shrink-0 place-items-center rounded-full bg-paper text-ink transition-colors duration-300 hover:bg-white"
                    aria-label={on ? "Pause preview" : "Play preview"}
                  >
                    <PlayPause on={on} size={20} />
                  </motion.button>
                  <Bars
                    preview={preview}
                    active={on}
                    className="flex-1 justify-between"
                  />
                </div>
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Preview position"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(pos.d)}
                  aria-valuenow={Math.round(pos.t)}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setDriver("preview");
                    if (clockRunning) pauseClock();
                    playAt(url!, ((e.clientX - r.left) / r.width) * pos.d);
                  }}
                  onKeyDown={(e) => {
                    const step =
                      e.key === "ArrowRight"
                        ? 5
                        : e.key === "ArrowLeft"
                          ? -5
                          : 0;
                    if (step)
                      playAt(
                        url!,
                        Math.max(0, Math.min(pos.d - 0.5, pos.t + step)),
                      );
                  }}
                  className="group/bar mt-4 cursor-pointer py-1.5"
                >
                  <div className="relative h-1 rounded-full bg-white/[.1] transition-[height] duration-200 group-hover/bar:h-1.5">
                    <div
                      ref={fill}
                      className="h-full w-full origin-left rounded-full will-change-transform"
                      style={{
                        transform: "scaleX(0)",
                        background: spectrumGradient,
                      }}
                    />
                    <span
                      ref={knob}
                      aria-hidden
                      className="absolute left-0 top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-50 rounded-full bg-paper opacity-0 shadow transition-[opacity,scale] duration-200 group-hover/bar:scale-100 group-hover/bar:opacity-100"
                    />
                  </div>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums text-paper/40">
                  <span>
                    <span ref={clockText}>0:00 / {mmss(pos.d)}</span>
                    {synced && (
                      <span className="ml-2 text-paper/30">
                        · {mmss(offset!)} into the song
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-3">
                    {song.appleUrl && (
                      <a
                        href={song.appleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 transition-colors hover:text-paper"
                      >
                        Apple Music <ExternalLink size={11} />
                      </a>
                    )}
                    {/* No Spotify account or API needed: its search page finds the track. */}
                    <a
                      href={`https://open.spotify.com/search/${encodeURIComponent(`${name.main} ${song.artist}`)}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => track("open_in_spotify", { genre: song.appGenre })}
                      className="inline-flex items-center gap-1 transition-colors hover:text-[#1ed760]"
                    >
                      Open in Spotify <ExternalLink size={11} />
                    </a>
                  </span>
                </div>
              </motion.div>
            )}

            <TempoKey song={song} {...rise(0.29)} className="mt-5" />

            <motion.button
              type="button"
              {...rise(0.32)}
              whileTap={{ scale: 0.99 }}
              onClick={() => {
                preview.stop();
                track("song_picked", { genre: song.appGenre, from: "search" });
                navigate("/upload", { state: { song } });
              }}
              className="group relative mt-5 flex w-full items-center justify-between overflow-hidden rounded-2xl border border-white/[.1] bg-white/[.03] px-5 py-4 text-left"
            >
              <span
                aria-hidden
                className="absolute inset-0 opacity-0 transition-opacity duration-500 group-hover:opacity-[.08]"
                style={{ background: spectrumGradient }}
              />
              <span className="relative">
                <span className="flex items-center gap-2 font-medium text-paper">
                  <Sparkles size={16} className="text-orchid" /> Find a loop in
                  this song
                </span>
                <span className="mt-0.5 block text-sm text-paper/50">
                  Add your copy of the song, the AI finds the part worth
                  sampling.
                </span>
              </span>
              <ArrowRight
                size={18}
                className="relative text-paper/45 transition-colors duration-300 group-hover:text-paper"
              />
            </motion.button>

            <About info={settled ? about : undefined} />
          </div>

          <motion.div
            {...rise(0.22)}
            className="relative lg:sticky lg:top-24 lg:self-start"
          >
            {lyr === undefined || !settled ? (
              <div className="grid h-[600px] place-items-center rounded-2xl border border-white/[.08] bg-white/[.02]">
                <LoaderCircle
                  size={18}
                  className="animate-spin text-paper/40"
                />
              </div>
            ) : lyr ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.35, ease: EASE }}
              >
                <LyricsView
                  lyrics={lyr}
                  artwork={song.artwork}
                  color={color}
                  className="h-[600px]"
                  getTime={timed ? lyricTime : undefined}
                  playing={on || clockRunning}
                  onSeek={seekLine}
                  note={
                    lyricsNote && (
                      <span className="inline-flex items-center gap-1.5">
                        {syncing ? (
                          <LoaderCircle size={11} className="animate-spin" />
                        ) : following && on ? (
                          <span className="relative flex size-1.5">
                            <span className="absolute inset-0 animate-ping rounded-full bg-current opacity-70" />
                            <span className="relative size-1.5 rounded-full bg-current" />
                          </span>
                        ) : null}
                        {lyricsNote}
                      </span>
                    )
                  }
                  action={
                    timed ? (
                      synced ? (
                        <button
                          type="button"
                          onClick={() =>
                            driver === "clock" && clockRunning
                              ? pauseClock()
                              : playPreview()
                          }
                          className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-black transition-opacity hover:opacity-85"
                        >
                          {on || (driver === "clock" && clockRunning) ? (
                            <Pause size={11} fill="currentColor" />
                          ) : (
                            <Play size={11} fill="currentColor" />
                          )}
                          {on || (driver === "clock" && clockRunning)
                            ? "Pause"
                            : "Play"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={syncing}
                          onClick={() => {
                            setDriver("clock");
                            stopPreview();
                            if (clockRunning) pauseClock();
                            else
                              clock.play(
                                clockTime() || Math.max(0, firstLine - 1),
                              );
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-black transition-opacity hover:opacity-85 disabled:opacity-50"
                        >
                          {clockRunning ? (
                            <Pause size={11} fill="currentColor" />
                          ) : (
                            <Play size={11} fill="currentColor" />
                          )}
                          {clockRunning ? "Pause" : "Read along"}
                        </button>
                      )
                    ) : null
                  }
                />
              </motion.div>
            ) : (
              <div className="grid h-[600px] place-items-center rounded-2xl border border-white/[.08] bg-white/[.02] px-8 text-center text-sm text-paper/45">
                No lyrics found for this song yet.
              </div>
            )}
          </motion.div>
        </div>
      </div>
    </div>
  );
}

/** "The story behind it and 3 credits come with Music Lover." Only what the song has. */
function lockedText(l: NonNullable<SongInfo["locked"]>) {
  const parts = [
    l.story && "The story behind it",
    l.credits > 0 && `${l.credits} ${l.credits === 1 ? "credit" : "credits"}`,
    l.samples > 0 &&
      `${l.samples} sample ${l.samples === 1 ? "connection" : "connections"}`,
  ].filter(Boolean) as string[];
  const list =
    parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
      : parts[0];
  return `${list[0].toUpperCase()}${list.slice(1)} ${parts.length > 1 || l.credits > 1 || l.samples > 1 ? "come" : "comes"} with Music Lover.`;
}

/** The story, credits and sample history (a teaser of them on the Free plan). */
function About({ info }: { info: SongInfo | null | undefined }) {
  if (info === undefined)
    return (
      <div className="mt-6 h-40 animate-pulse rounded-2xl bg-white/[.03]" />
    );
  if (!info) return null;
  const credits = [...new Set([...info.producers, ...info.writers])];
  const links = [
    ...info.samples.map((s) => ({ ...s, kind: "Samples" })),
    ...info.sampledIn.map((s) => ({ ...s, kind: "Sampled in" })),
  ];
  const locked =
    info.locked &&
    (info.locked.story || info.locked.credits > 0 || info.locked.samples > 0);
  return (
    <motion.div
      variants={stagger(0.05, 0.36)}
      initial="hidden"
      animate="show"
      className="mt-6 space-y-5"
    >
      {info.about && (
        <motion.div variants={fadeUp} className="glass rounded-2xl p-5">
          <p className="label-mono">The story</p>
          <p className="mt-3 line-clamp-6 text-sm leading-6 text-paper/70">
            {info.about.text}
          </p>
          <a
            href={info.about.url}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-xs text-paper/40 hover:text-paper"
          >
            {info.about.source} <ExternalLink size={11} />
          </a>
        </motion.div>
      )}
      {credits.length > 0 && (
        <motion.div variants={fadeUp}>
          <p className="label-mono">Credits</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {credits.slice(0, 12).map((c) => (
              <span
                key={c}
                className="rounded-full border border-white/[.08] bg-white/[.03] px-3 py-1 text-xs text-paper/70"
              >
                {c}
              </span>
            ))}
          </div>
        </motion.div>
      )}
      {links.length > 0 && (
        <motion.div variants={fadeUp}>
          <p className="label-mono">Sample history</p>
          <ul className="mt-3 space-y-1.5">
            {links.slice(0, 8).map((l) => (
              <li
                key={`${l.kind}${l.url}`}
                className="flex items-baseline gap-2 text-sm"
              >
                <span className="w-20 shrink-0 text-xs text-paper/40">
                  {l.kind}
                </span>
                <a
                  href={l.url}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-paper/75 hover:text-paper"
                >
                  {l.title} <span className="text-paper/40">· {l.artist}</span>
                </a>
              </li>
            ))}
          </ul>
        </motion.div>
      )}
      {locked && (
        <motion.div variants={fadeUp}>
          <Link
            to="/pricing"
            className="flex items-center gap-3 rounded-2xl border border-orchid/25 bg-orchid/[.06] px-4 py-3 text-sm text-paper/70 transition-colors hover:border-orchid/40"
          >
            <Lock size={15} className="shrink-0 text-orchid" />
            <span>{lockedText(info.locked!)}</span>
            <ArrowRight size={15} className="ml-auto shrink-0 text-paper/50" />
          </Link>
        </motion.div>
      )}
    </motion.div>
  );
}

export default function SongSearchPage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [found, setFound] = useState<{ q: string; songs: SongHit[] } | null>(
    null,
  );
  const preview = usePreview();
  const recent = useRecent();
  const query = q.trim();
  const loading = query.length >= 2 && found?.q !== query;
  // While a new search runs, the last results stay (dimmed) rather than blinking out.
  const results = query.length >= 2 ? (found?.songs ?? null) : null;

  // The open song lives in the URL (?song=artist|title), with the song itself in the
  // history entry: the browser's back button, the header's Song Search tab and a
  // reload all do what they should.
  const openKey = params.get("song");
  const carried = (location.state as { song?: SongHit } | null)?.song;
  const [deep, setDeep] = useState<{
    key: string;
    song: SongHit | null;
  } | null>(null);
  const open = !openKey
    ? null
    : carried && songKey(carried) === openKey
      ? carried
      : (found?.songs.find((s) => songKey(s) === openKey) ??
        (deep?.key === openKey ? deep.song : null));

  // Every song opened (from the results, history or a link) goes to the top of the recent list.
  useEffect(() => {
    if (open) rememberSong(open);
  }, [open]);

  // A shared link, or history without the song in it: find the song again.
  useEffect(() => {
    if (!openKey || open || deep?.key === openKey) return;
    let alive = true;
    searchSongs(openKey.replace("|", " "))
      .then(
        (songs) =>
          alive &&
          setDeep({
            key: openKey,
            song: songs.find((s) => songKey(s) === openKey) ?? null,
          }),
      )
      .catch(() => alive && setDeep({ key: openKey, song: null }));
    return () => {
      alive = false;
    };
  }, [openKey, open, deep]);

  useEffect(() => {
    if (query.length < 2) return;
    let alive = true;
    const t = setTimeout(() => {
      searchSongs(query)
        .then((songs) => alive && setFound({ q: query, songs }))
        .catch(() => alive && setFound({ q: query, songs: [] }));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query]);

  // Keep the search in the URL (e.g. after the header's tab took it to plain /search).
  const urlQ = params.get("q") ?? "";
  useEffect(() => {
    if (openKey || urlQ === query) return;
    setParams(query ? { q: query } : {}, { replace: true });
  }, [query, urlQ, openKey, setParams]);

  // The page puts scroll back itself (see the flight below): the browser doing it too,
  // on back/forward, would move things before they are measured.
  useEffect(() => {
    const before = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => {
      history.scrollRestoration = before;
    };
  }, []);

  // Just came back from a song: the grid is shown as it was (no fade-in), so the cover
  // can glide home into its card. Derived from the previous render's song.
  const [shownKey, setShownKey] = useState(open ? openKey : null);
  const [back, setBack] = useState(false);
  const nowKey = open ? openKey : null;
  if (shownKey !== nowKey) {
    setShownKey(nowKey);
    setBack(shownKey !== null && nowKey === null);
  }
  const [focusSearch, setFocusSearch] = useState(false);

  // The cover's flight between its card and the song page, whichever way the URL
  // changed (a click, the back button, the header tab). Runs before paint: the leaving
  // view is pinned where it is, the page scrolled, the cover flown from where it was.
  const covers = useRef(new Map<string, HTMLDivElement>());
  const detailCover = useRef<HTMLDivElement>(null);
  const gridView = useRef<HTMLDivElement>(null);
  const detailView = useRef<HTMLDivElement>(null);
  const gridScroll = useRef(0);
  const onScreen = useRef<string | null>(nowKey);
  useLayoutEffect(() => {
    const was = onScreen.current;
    onScreen.current = nowKey;
    if (was === nowKey) return;
    if (nowKey && !was) {
      gridScroll.current = window.scrollY;
      const from = covers.current.get(nowKey)?.getBoundingClientRect();
      freeze(gridView.current, 0);
      window.scrollTo({ top: 0, behavior: "instant" });
      const radius = parseFloat(getComputedStyle(covers.current.get(nowKey) ?? document.body).borderRadius) || 12;
      if (from && detailCover.current) fly(detailCover.current, from, radius, 16);
    } else if (!nowKey && was) {
      const from = detailCover.current?.getBoundingClientRect();
      freeze(detailView.current, 10);
      window.scrollTo({ top: gridScroll.current, behavior: "instant" });
      const card = covers.current.get(was);
      if (from && card) fly(card, from, 16, parseFloat(getComputedStyle(card).borderRadius) || 12);
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [nowKey]);

  const openSong = (s: SongHit) => {
    // A search that led to a song is worth keeping; half-typed ones aren't.
    if (query) rememberSearch(query);
    navigate(
      {
        search: `?${new URLSearchParams({ ...(query ? { q: query } : {}), song: songKey(s) })}`,
      },
      { state: { song: s, fromGrid: true } },
    );
  };
  const closeSong = () => {
    if ((location.state as { fromGrid?: boolean } | null)?.fromGrid)
      navigate(-1);
    else
      navigate({
        search: query ? `?${new URLSearchParams({ q: query })}` : "",
      });
  };
  const search = (v: string) => {
    setFocusSearch(false);
    setQ(v);
    // Typing in the song page's search bar: back to the results, the field focused.
    if (openKey) {
      gridScroll.current = 0;
      setFocusSearch(true);
      navigate(
        { search: v.trim() ? `?${new URLSearchParams({ q: v.trim() })}` : "" },
        { replace: true },
      );
    }
  };

  return (
    <MotionConfig reducedMotion="never">
      <section className="container-page relative min-h-[80vh] pb-24 pt-10 sm:pt-14">
        {/* The leaving view is pinned (see freeze) and fades out while the next one arrives. */}
        <div className="grid [&>*]:[grid-area:1/1]">
          <AnimatePresence initial={false}>
            {open ? (
              <motion.div
                key={`detail-${openKey}`}
                ref={detailView}
                className="relative z-10"
                exit={{
                  opacity: 0,
                  transition: { duration: 0.22, ease: "easeOut" },
                }}
              >
                <SongDetail
                  song={open}
                  preview={preview}
                  onBack={closeSong}
                  coverRef={detailCover}
                  query={q}
                  onSearch={search}
                />
              </motion.div>
            ) : (
              <motion.div
                key="search"
                ref={gridView}
                initial={back ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.2, ease: "easeOut" },
                }}
              >
                <motion.div
                  variants={stagger(0.07)}
                  initial={back ? false : "hidden"}
                  animate="show"
                  className="mx-auto max-w-2xl text-center"
                >
                  <motion.div variants={fadeUp} className="flex justify-center">
                    <Eyebrow>Song search</Eyebrow>
                  </motion.div>
                  <motion.h1
                    variants={fadeUp}
                    className="mt-4 text-4xl font-medium leading-[1.04] tracking-[-.045em] sm:text-6xl"
                  >
                    Every song has a <Serif>story.</Serif>
                  </motion.h1>
                  <motion.p
                    variants={fadeUp}
                    className="mx-auto mt-4 max-w-lg text-paper/55"
                  >
                    Hear it, read its lyrics, see who made it and what it
                    samples. Then find the loop inside it.
                  </motion.p>
                  <motion.div variants={fadeUp} className="mt-9">
                    <SearchField
                      value={q}
                      onChange={search}
                      loading={loading}
                      autoFocus={!back || focusSearch}
                    />
                  </motion.div>
                  {!results && !loading && (
                    <motion.div
                      variants={fadeUp}
                      className="mt-6 flex flex-wrap justify-center gap-2"
                    >
                      {recent.searches.length
                        ? recent.searches.map((s, i) => (
                            <motion.span
                              key={s}
                              layout
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ delay: 0.3 + i * 0.05 }}
                              className="group inline-flex items-center rounded-full border border-white/[.09] bg-white/[.03] text-sm text-paper/65 transition-colors hover:border-white/20"
                            >
                              <button
                                type="button"
                                onClick={() => search(s)}
                                className="inline-flex items-center gap-2 py-1.5 pl-3 pr-1 transition-colors hover:text-paper"
                              >
                                <History size={13} className="text-paper/35" />
                                {s}
                              </button>
                              <button
                                type="button"
                                aria-label={`Remove “${s}” from recent searches`}
                                onClick={() => forgetSearch(s)}
                                className="mr-1 grid size-6 place-items-center rounded-full text-paper/30 transition-colors hover:bg-white/[.08] hover:text-paper"
                              >
                                <X size={12} />
                              </button>
                            </motion.span>
                          ))
                        : SUGGESTIONS.map((s, i) => (
                            <motion.button
                              key={s}
                              type="button"
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ delay: 0.3 + i * 0.05 }}
                              whileHover={{ y: -2 }}
                              onClick={() => search(s)}
                              className="rounded-full border border-white/[.09] bg-white/[.03] px-3.5 py-1.5 text-sm text-paper/65 transition-colors hover:border-white/20 hover:text-paper"
                            >
                              {s}
                            </motion.button>
                          ))}
                    </motion.div>
                  )}
                </motion.div>

                {!results && !loading && recent.songs.length > 0 && (
                  <section
                    {...rise(0.4)}
                    aria-label="Recently opened"
                    className="mx-auto mt-16 max-w-5xl"
                  >
                    <div className="flex items-center justify-between">
                      <p className="label-mono">Recently opened</p>
                      <button
                        type="button"
                        onClick={clearRecent}
                        className="text-xs text-paper/40 transition-colors hover:text-paper"
                      >
                        Clear history
                      </button>
                    </div>
                    <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {recent.songs.map((s) => {
                        const k = songKey(s);
                        return (
                          <li key={k}>
                            <button
                              type="button"
                              onClick={() => openSong(s)}
                              title={`${s.title} · ${s.artist}`}
                              className="group flex w-full items-center gap-3 rounded-xl border border-white/[.07] bg-white/[.02] p-2 pr-3 text-left transition-colors duration-300 hover:border-white/[.16] hover:bg-white/[.05]"
                            >
                              <div
                                ref={(el) => {
                                  if (el) covers.current.set(k, el);
                                  else covers.current.delete(k);
                                }}
                                style={{ borderRadius: 8 }}
                                className="size-12 shrink-0 overflow-hidden bg-white/[.05]"
                              >
                                {s.artwork && (
                                  <img
                                    src={s.artwork}
                                    alt=""
                                    loading="lazy"
                                    className="size-full object-cover"
                                  />
                                )}
                              </div>
                              <span className="min-w-0">
                                <span className="block truncate text-sm text-paper/90">
                                  {splitTitle(s.title).main}
                                </span>
                                <span className="block truncate text-xs text-paper/45">
                                  {s.artist}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                {loading && !results && (
                  <ul
                    aria-hidden
                    className="mt-14 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4"
                  >
                    {Array.from({ length: 8 }, (_, i) => (
                      <motion.li
                        key={i}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: i * 0.03 }}
                        className="p-2"
                      >
                        <div className="shimmer aspect-square rounded-xl bg-white/[.04]" />
                        <div className="shimmer mt-3 h-3.5 w-3/4 rounded bg-white/[.05]" />
                        <div className="shimmer mt-2 h-3 w-1/2 rounded bg-white/[.04]" />
                      </motion.li>
                    ))}
                  </ul>
                )}
                {results && (
                  <motion.div
                    className="mt-14"
                    animate={{
                      opacity: loading ? 0.45 : 1,
                      filter: loading ? "saturate(.6)" : "saturate(1)",
                    }}
                    transition={{ duration: 0.25 }}
                  >
                    {results.length === 0 && !loading ? (
                      <p className="text-center text-paper/45">
                        No songs found for “{query}”.
                      </p>
                    ) : (
                      <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
                        <AnimatePresence mode="popLayout">
                          {results.map((s, i) => (
                            <ResultCard
                              key={songKey(s)}
                              song={s}
                              preview={preview}
                              index={i}
                              animateIn={!back}
                              onOpen={() => openSong(s)}
                              coverRef={(el) => {
                                if (el) covers.current.set(songKey(s), el);
                                else covers.current.delete(songKey(s));
                              }}
                            />
                          ))}
                        </AnimatePresence>
                      </ul>
                    )}
                  </motion.div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </section>
      <Footer />
    </MotionConfig>
  );
}
