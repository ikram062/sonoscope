import {
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent,
} from "react";
import { Link, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeftRight,
  Blend,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleAlert,
  FileAudio,
  Headphones,
  Lightbulb,
  LoaderCircle,
  Lock,
  LockOpen,
  MicVocal,
  Play,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import { BetaBadge, Footer } from "../../components/shell";
import { BeatBackdrop } from "../../components/beat-backdrop";
import { searchSongs, type SongHit } from "../../lib/lyrics-api";
import {
  GREAT_MIX,
  bestMix,
  findSong,
  randomCrated,
  suggestFor,
  type Audition,
  type Suggestion,
} from "../../lib/crate";
import {
  BIPOLAR,
  BlendEngine,
  ECHO_BEATS,
  LANES,
  RECIPES,
  TRANSITIONS,
  cutsOut,
  sameRecipe,
  swapAt,
  keyAfter,
  keyMatch,
  levelsAt,
  loadFile,
  loadTrack,
  semitones,
  type Band,
  type Curve,
  type DeckId,
  type Knobs,
  type Recipe,
  type Track,
  type TransitionStyle,
} from "../../lib/blend";
import { camelotCode, parseCamelot } from "../../lib/camelot";
import {
  OWN_TEMPO,
  SPOT_LENGTHS,
  blends,
  planMix,
  planTrack,
  rateMix,
  type MixPlan,
  type PairPlan,
  type Spot,
} from "../../lib/mixplan";
import { SpotRow } from "./spot-row";
import { quietSignal, type BeatSignal } from "../../lib/beat-signal";
import { approach, useFrame } from "../../lib/use-frame";
import { useNowPlaying } from "../../lib/now-playing";
import { fadeUp, press, stagger } from "../../lib/motion";
import { btn } from "../../lib/styles";
import { track as trackEvent } from "../../lib/analytics";
import { useAuth } from "../../lib/auth-context";
import { askUploadConsent } from "../../lib/upload-consent";
import { useBilling } from "../../lib/billing-api";
import {
  StemApiError,
  deleteSeparation,
  estimateSeconds,
  getSeparation,
  startSeparation,
} from "../../lib/stems-api";

type DeckUi =
  | { status: "empty" }
  | { status: "loading"; song: SongHit }
  | { status: "ready"; song: SongHit; track: Track }
  | { status: "error"; song: SongHit; error: string };

const TINT: Record<DeckId, { text: string; hex: string; label: string }> = {
  a: { text: "text-mint", hex: "#8ef0c9", label: "A" },
  b: { text: "text-orchid", hex: "#e6a8ff", label: "B" },
};

/** Two songs that mix beautifully: both in A major, a few beats per minute apart. */
const PAIR: [string, string] = [
  "Earth Wind Fire September",
  "Daft Punk Harder Better Faster Stronger",
];
const IDEAS = [
  "Daft Punk One More Time",
  "Doja Cat Say So",
  "Calvin Harris Feel So Close",
  "Avicii Levels",
];

const BARS = [8, 16, 32] as const;
/** Beats shown across the scrolling waveforms: both decks at the same scale, so synced grids line up. */
const SCOPE_BEATS = 16;

/** Splitting a deck's song into vocals and the rest, on the stem server. */
type SplitUi =
  | { status: "idle" }
  | { status: "running"; started: number; estimate: number }
  | { status: "done"; clip: number | null }
  | { status: "error"; error: string };

/** A file's song before the catalogue has been asked about it. */
const fileSong = (file: File): SongHit => ({
  title: file.name.replace(/\.[a-z0-9]{2,4}$/i, ""),
  artist: "Your file",
  album: null,
  released: null,
  genre: null,
  appGenre: null,
  artwork: null,
  preview: null,
  appleUrl: null,
  duration: null,
});

const fmtTime = (s: number) =>
  `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;

/** How the follower fits the lead: its speed change, pitch shift (none with key lock) and key match. */
function fitOf(lead: Track, follow: Track, tempo: number, keylock: boolean) {
  const own = [follow.bpm!, follow.bpm! * 2, follow.bpm! / 2].reduce((x, y) =>
    Math.abs(Math.log(tempo / y)) < Math.abs(Math.log(tempo / x)) ? y : x,
  );
  const rate = tempo / own;
  const semis = keylock ? 0 : semitones(rate);
  const shifted = keyAfter(follow.camelot, semis);
  return {
    rate,
    semis,
    shifted,
    match: keyMatch(parseCamelot(lead.camelot), shifted),
  };
}

/**
 * Blend: a DJ booth for two songs. A turntable each side, a full mixer in the middle
 * (trim, three-band EQ with kills, a filter, echo and reverb sends and a fader on each
 * channel; master tempo, echo time and volume), the two waveforms scrolling on top at
 * the same scale, and transitions that run on the beat and turn the same knobs.
 */
export default function BlendPage() {
  const location = useLocation();
  const { stop: stopPreview } = useNowPlaying();
  const [engine, setEngine] = useState<BlendEngine | null>(null);
  const [decks, setDecks] = useState<Record<DeckId, DeckUi>>({
    a: { status: "empty" },
    b: { status: "empty" },
  });
  const [playing, setPlaying] = useState<Record<DeckId, boolean>>({
    a: false,
    b: false,
  });
  const [lead, setLead] = useState<DeckId>("a");
  const [running, setRunning] = useState<TransitionStyle | null>(null);
  const [style, setStyle] = useState<TransitionStyle>("vocal");
  const [bars, setBars] = useState<(typeof BARS)[number]>(32);
  const [keylock, setKeylock] = useState(true);
  const [simple, setSimple] = useState(
    () =>
      (localStorage.getItem("blend.mixer") ??
        (window.matchMedia("(max-width: 640px)").matches
          ? "simple"
          : "full")) === "simple",
  );
  const [mixed, setMixed] = useState(
    () => localStorage.getItem("blend.mixed") === "1",
  );
  const [broken, setBroken] = useState(false);
  // Easy: two songs, a transition and one play button. Booth: the decks and the mixer.
  const [mode, setMode] = useState<"easy" | "booth">(() =>
    localStorage.getItem("blend.mode") === "booth" ? "booth" : "easy",
  );
  const [startAt, setStartAt] = useState<"near" | "top">("near");
  // Why the song on a deck was picked for it (or why none was): "Label: text".
  const [why, setWhy] = useState<{ id: DeckId; text: string } | null>(null);
  const chooseStyle = (id: TransitionStyle) => {
    setStyle(id);
    const n = TRANSITIONS.find((t) => t.id === id)!.bars;
    if (n && (BARS as readonly number[]).includes(n))
      setBars(n as (typeof BARS)[number]);
  };
  const [splits, setSplits] = useState<Record<DeckId, SplitUi>>({
    a: { status: "idle" },
    b: { status: "idle" },
  });
  // Tracks change in place (a cue moved, stems arrived): this re-renders what shows them.
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const signal = useRef<BeatSignal>(quietSignal());
  const loads = useRef<Record<DeckId, number>>({ a: 0, b: 0 });
  const started = useRef(false);

  useEffect(() => {
    // The page gets the engine once its decks' players are ready.
    const e = new BlendEngine();
    let alive = true;
    void e.ready.then(
      () => {
        if (!alive) return;
        setEngine(e);
      },
      () => alive && setBroken(true),
    );
    return () => {
      alive = false;
      e.close();
    };
  }, []);

  const sync = useCallback(
    (e: BlendEngine) =>
      setPlaying({ a: e.decks.a.playing, b: e.decks.b.playing }),
    [],
  );

  // A song playing to its end, or an auto-mix starting or finishing.
  useEffect(() => {
    if (!engine) return;
    engine.onChange = () => {
      sync(engine);
      setRunning(engine.transitioning);
    };
    return () => {
      engine.onChange = null;
    };
  }, [engine, sync]);

  const pick = useCallback(
    async (
      id: DeckId,
      song: SongHit,
      file?: File,
      /** Already loaded (a partner auditioned for the mix). */
      ready?: Track,
    ): Promise<Track | null> => {
      if (!engine) return null;
      const n = ++loads.current[id];
      engine.stop(id);
      sync(engine);
      setSplits((s) => ({ ...s, [id]: { status: "idle" } }));
      setDecks((d) => ({ ...d, [id]: { status: "loading", song } }));
      try {
        const t =
          ready ??
          (file
            ? await loadFile(engine.ctx, file)
            : await loadTrack(engine.ctx, song));
        if (n !== loads.current[id]) return null;
        engine.load(id, t);
        setDecks((d) => ({
          ...d,
          [id]: { status: "ready", song: t.song, track: t },
        }));
        void t.pending?.then((better) => {
          if (n !== loads.current[id]) return;
          // A loose beat grid gets a second try from the server's tempo reading.
          if (better) engine.regrid(id, better);
          bump();
        });
        return t;
      } catch (e) {
        if (n !== loads.current[id]) return null;
        setDecks((d) => ({
          ...d,
          [id]: { status: "error", song, error: (e as Error).message },
        }));
        return null;
      }
    },
    [engine, sync, bump],
  );

  const pickFile = useCallback(
    async (id: DeckId, file: File) =>
      (await askUploadConsent()) ? pick(id, fileSong(file), file) : null,
    [pick],
  );

  /**
   * Splits a deck's song into vocals and the rest on the stem server, then plays the
   * two in sync on that deck (in place, if it's playing). Counts as a separation on
   * the person's plan; a free plan splits the first minute.
   */
  const { status: authStatus } = useAuth();
  const { billing } = useBilling();
  const maxClip = billing?.limits.separationSeconds ?? null;
  const split = async (id: DeckId) => {
    const tr = engine?.decks[id].track;
    if (!engine || !tr) return;
    const n = loads.current[id];
    const dur = tr.buffer.duration;
    const clip = maxClip !== null && dur > maxClip ? maxClip : null;
    setSplits((s) => ({
      ...s,
      [id]: {
        status: "running",
        started: Date.now(),
        estimate: estimateSeconds(clip ?? dur),
      },
    }));
    try {
      const file =
        tr.source instanceof File
          ? tr.source
          : new File([tr.source], tr.fileName, { type: tr.source.type });
      let job = await startSeparation(file, {
        clipSeconds: clip,
        device: "auto",
      });
      while (job.status === "running") {
        await new Promise((r) => setTimeout(r, 1500));
        if (n !== loads.current[id])
          return void deleteSeparation(job.id).catch(() => {});
        job = await getSeparation(job.id);
      }
      if (job.status !== "done" || !job.stems)
        throw new Error(job.error?.message ?? "The split didn't finish.");
      const res = await fetch(job.stems.vocals);
      if (!res.ok) throw new Error("Couldn't fetch the vocals.");
      const vocals = await engine.ctx.decodeAudioData(await res.arrayBuffer());
      void deleteSeparation(job.id).catch(() => {});
      if (n !== loads.current[id]) return;
      engine.setStems(id, vocals);
      setSplits((s) => ({ ...s, [id]: { status: "done", clip } }));
      bump();
    } catch (e) {
      if (n !== loads.current[id]) return;
      const msg =
        e instanceof StemApiError || e instanceof Error
          ? e.message
          : "The split failed.";
      setSplits((s) => ({ ...s, [id]: { status: "error", error: msg } }));
    }
  };

  const pickQuery = useCallback(
    async (id: DeckId, q: string) => {
      const s = await findSong(q).catch(() => null);
      return s ? pick(id, s) : null;
    },
    [pick],
  );

  // From a song's page: that song on deck A.
  const fromSong = (location.state as { song?: SongHit } | null)?.song;
  const seeded = useRef(false);
  useEffect(() => {
    if (!engine || seeded.current || !fromSong?.preview) return;
    seeded.current = true;
    void pick("a", fromSong);
  }, [engine, fromSong, pick]);

  const toggle = (id: DeckId) => {
    if (!engine) return;
    if (engine.decks[id].playing) {
      engine.cancelTransition();
      engine.stop(id);
    } else {
      stopPreview();
      const alone = !engine.decks[engine.other(id)].playing;
      engine.play(id);
      if (alone) engine.moveX(id === "a" ? 0 : 1);
      if (!started.current) {
        started.current = true;
        trackEvent("blend_started", { auto: false });
      }
    }
    sync(engine);
  };

  const runTransition = (style: TransitionStyle, bars: number) => {
    if (!engine) return;
    if (engine.transitioning) {
      engine.cancelTransition();
      setRunning(null);
      return;
    }
    stopPreview();
    const ok = engine.transition(style, bars, () => {
      setRunning(null);
      sync(engine);
    });
    if (!ok) return;
    setRunning(style);
    if (!mixed) {
      setMixed(true);
      localStorage.setItem("blend.mixed", "1");
    }
    sync(engine);
    trackEvent("blend_started", { auto: true, style, bars });
    started.current = true;
  };

  const clear = (id: DeckId) => {
    loads.current[id]++;
    engine?.stop(id);
    if (engine) sync(engine);
    setDecks((d) => ({ ...d, [id]: { status: "empty" } }));
    setSplits((s) => ({ ...s, [id]: { status: "idle" } }));
  };

  // Suggestions: songs that mix with a deck's song, for the other deck.
  const [suggest, setSuggest] = useState<{
    from: DeckId;
    list: Suggestion[];
    i: number;
    loading: boolean;
    error?: string;
  } | null>(null);
  const [demo, setDemo] = useState<string | null>(null);
  const demoRun = useRef(0);

  const suggestFrom = async (from: DeckId) => {
    const t = engine?.decks[from].track;
    if (!t) return;
    const other = engine.decks[engine.other(from)].track;
    setSuggest({ from, list: [], i: 0, loading: true });
    const list = await suggestFor(
      t,
      other ? [other.song.title] : [],
      engine.keylock,
    ).catch(() => []);
    setSuggest({
      from,
      list,
      i: 0,
      loading: false,
      error: list.length
        ? undefined
        : `No near-perfect match in the crate: ${NO_MATCH}`,
    });
  };

  /** Plays a mix of deck A into deck B: A first, then a transition on the beat. */
  const playMix = async (style: TransitionStyle = "vocal", bars = 16) => {
    if (!engine) return;
    const n = demoRun.current;
    stopPreview();
    for (const id of ["a", "b"] as const) engine.stop(id);
    engine.moveX(0);
    engine.play("a");
    sync(engine);
    setDemo(
      `Playing deck A. The ${TRANSITIONS.find((t) => t.id === style)!.name.toLowerCase()} starts in two bars…`,
    );
    const bar = (4 * 60) / (engine.tempo ?? 120);
    await new Promise((r) => setTimeout(r, bar * 2000));
    if (n !== demoRun.current) return;
    setDemo(null);
    runTransition(style, bars);
  };

  /**
   * The mix, made for the person: the planner (lib/mixplan) picks where song 1 hands
   * over, where song 2 comes in and how; `st` and `alt` pick another transition or spot
   * than the one it recommends. Then deck A plays and the transition runs on that bar.
   */
  const playEasy = (
    st?: TransitionStyle,
    alt = 0,
    recipe?: Recipe | null,
    spot?: Spot,
  ) => {
    if (!engine) return;
    const ta = engine.decks.a.track;
    const tb = engine.decks.b.track;
    if (!ta || !tb) return;
    demoRun.current++;
    stopPreview();
    setDemo(null);
    engine.setAutoMix(null);
    engine.cancelTransition();
    for (const id of ["a", "b"] as const) engine.stop(id);
    engine.moveX(0);
    const pp = planMix(planTrack(ta), planTrack(tb), engine.keylock);
    const use = st ?? pp?.best ?? style;
    // A spot picked by hand, else the planner's.
    const p =
      (spot &&
        rateMix(planTrack(ta), planTrack(tb), engine.keylock, use, spot)) ||
      (pp?.styles[use][alt] ?? pp?.styles[use][0]);
    if (!p) return void playMix(use, 16);
    engine.playPlan(
      p,
      startAt,
      () => {
        setRunning(null);
        sync(engine);
      },
      recipe ?? RECIPES[use],
    );
    sync(engine);
    trackEvent("blend_started", { auto: true, style: use, bars: p.bars });
    started.current = true;
  };

  const stopAll = () => {
    if (!engine) return;
    demoRun.current++;
    setDemo(null);
    engine.setAutoMix(null);
    engine.cancelTransition();
    for (const id of ["a", "b"] as const) engine.stop(id);
    setRunning(null);
    sync(engine);
  };

  /**
   * The partner that mixes best with `lead`: the crate's likeliest songs (key, tempo,
   * style), each loaded and planned against it, the highest mix score kept (lib/crate's
   * bestMix). Says how far it's got as it listens. Null when a newer request took over
   * or nothing fits.
   */
  const findBest = async (
    lead: Track,
    skip: string[],
    n: number,
  ): Promise<Audition | null> => {
    if (!engine) return null;
    const title = lead.song.title.replace(/[.\s]+$/, "");
    setDemo(`Looking for songs that fit ${title}…`);
    const list = await suggestFor(lead, skip, engine.keylock).catch(() => []);
    if (n !== demoRun.current || !list.length) return null;
    setDemo(`Trying ${list.length} songs with ${title} to find the best mix…`);
    return bestMix(
      engine.ctx,
      lead,
      list,
      engine.keylock,
      () => n === demoRun.current,
      (tried, best) =>
        n === demoRun.current &&
        setDemo(
          `Tried ${tried} of ${list.length} songs with ${title}${best ? `, best mix so far ${best.match}/100` : ""}…`,
        ),
    );
  };

  /** The song in the crate that mixes best with the first song, on deck B. */
  const pickNext = async () => {
    const ta = engine?.decks.a.track;
    if (!engine || !ta || decks.a.status !== "ready") return;
    const n = ++demoRun.current;
    const skip = decks.b.status === "empty" ? [] : [decks.b.song.title];
    const best = await findBest(ta, skip, n);
    if (n !== demoRun.current) return;
    setDemo(null);
    if (!best)
      return setWhy({
        id: "b",
        text: `No other near-perfect match: ${NO_MATCH}`,
      });
    await pick("b", best.s.song, undefined, best.track);
    setWhy({ id: "b", text: whyOf(best.s, best.match) });
  };

  // What each deck holds, for the auto-match (it only ever fills an empty deck).
  const deckState = useRef<Record<DeckId, DeckUi["status"]>>({
    a: "empty",
    b: "empty",
  });
  useEffect(() => {
    deckState.current = { a: decks.a.status, b: decks.b.status };
  }, [decks]);

  /**
   * A song picked by hand on one deck while the other is empty: its best near-perfect
   * partner (key, tempo and style: lib/crate) goes on the other deck, with why.
   */
  const autoMatch = async (from: DeckId, t: Track) => {
    if (!engine) return;
    const to = engine.other(from);
    const n = ++demoRun.current;
    // A file's key comes in a few seconds after it loads.
    if (!t.camelot && t.pending) await t.pending.catch(() => null);
    if (n !== demoRun.current || deckState.current[to] !== "empty") return;
    const best = await findBest(t, [], n);
    if (n !== demoRun.current) return;
    setDemo(null);
    if (deckState.current[to] !== "empty") return;
    if (!best)
      return setWhy({
        id: to,
        text: t.camelot
          ? `No near-perfect match in the crate: ${NO_MATCH}`
          : "No match to promise: its key couldn't be read. Search for a song yourself.",
      });
    const got = await pick(to, best.s.song, undefined, best.track);
    if (n !== demoRun.current || !got) return;
    setWhy({ id: to, text: whyOf(best.s, best.match) });
  };

  /** A song picked by hand (a search, an idea, a file): then its match on the other deck. */
  const pickByHand = async (id: DeckId, load: () => Promise<Track | null>) => {
    setWhy(null);
    const t = await load();
    if (t && engine && deckState.current[engine.other(id)] === "empty")
      void autoMatch(id, t);
  };

  /** The two songs the other way round. */
  const swap = () => {
    if (!engine) return;
    stopAll();
    const [da, db] = [decks.a, decks.b];
    loads.current.a++;
    loads.current.b++;
    if (db.status === "ready") engine.load("a", db.track);
    if (da.status === "ready") engine.load("b", da.track);
    setDecks({ a: db, b: da });
    setSplits((s) => ({ a: s.b, b: s.a }));
    setWhy((w) => w && { ...w, id: w.id === "a" ? "b" : "a" });
  };

  const loadSuggestion = async (s: Suggestion, thenMix: boolean) => {
    if (!suggest) return;
    const to = suggest.from === "a" ? "b" : "a";
    const n = ++demoRun.current;
    setDemo(`Loading ${s.song.title}…`);
    const t = await pick(to, s.song);
    if (n !== demoRun.current) return;
    setDemo(null);
    setSuggest(null);
    if (t && thenMix) {
      if (suggest.from === "b") {
        // Mixes run from A to B: put the songs the right way round first.
        const bSong = decks.b.status === "ready" ? decks.b.song : null;
        if (bSong) {
          await Promise.all([pick("a", bSong), pick("b", s.song)]);
        }
      }
      playEasy();
    }
  };

  /** Hear a mix: two songs that fit, loaded and mixed on the beat, with nothing to set up. */
  const hearAMix = async () => {
    if (!engine) return;
    const n = ++demoRun.current;
    engine.cancelTransition();
    for (const id of ["a", "b"] as const) engine.stop(id);
    sync(engine);
    setSuggest(null);
    // The song on deck A if there is one; otherwise records from the crate until one
    // has a partner whose key doesn't clash (a few tries).
    // records from the crate until one makes a near-perfect mix (a few tries; the best
    // one heard otherwise).
    const chosen = decks.a.status === "ready" ? decks.a.track : null;
    let a = chosen;
    let best: (Audition & { a: Track }) | null = null;
    for (let tries = 0; tries < (chosen ? 1 : 3); tries++) {
      if (!chosen) {
        setDemo("Digging a record out of the crate…");
        a = await pickQuery("a", randomCrated().q);
      }
      if (n !== demoRun.current) return;
      if (!a) continue;
      const got = await findBest(a, [], n);
      if (n !== demoRun.current) return;
      if (got && (!best || got.match > best.match)) best = { ...got, a };
      if (best && best.match >= GREAT_MIX) break;
    }
    if (!best)
      return setDemo("Nothing in the crate fits this one. Try another song.");
    // A better pair found with an earlier record: that one back on deck A.
    if (best.a !== a) await pick("a", best.a.song, undefined, best.a);
    if (n !== demoRun.current) return;
    const b = await pick("b", best.s.song, undefined, best.track);
    if (n !== demoRun.current || !b) return setDemo(null);
    setDemo(null);
    setWhy({ id: "b", text: whyOf(best.s, best.match) });
    playEasy();
  };

  // Once a frame: the transition, the beat for the backdrop, and who leads.
  useFrame((dt) => {
    if (!engine) return;
    engine.tick();
    if (engine.transitioning !== running) setRunning(engine.transitioning);
    const l = engine.lead;
    if (l !== lead) setLead(l);
    const sig = signal.current;
    const d = engine.decks[l].playing
      ? engine.decks[l]
      : engine.decks[engine.other(l)];
    const on = d.playing;
    const raw = on
      ? Math.exp(-((d.barPhase(engine.ctx.currentTime) * 4) % 1) * 8)
      : 0;
    const [lo, mid, hi] = on ? engine.bands() : [0, 0, 0];
    sig.raw = raw * (0.5 + 0.5 * Math.min(1, lo * 1.6));
    sig.kick = approach(sig.kick, sig.raw, dt, sig.raw > sig.kick ? 40 : 220);
    sig.on = on;
    sig.low = lo;
    sig.mid = mid;
    sig.high = hi;
  });

  const a = decks.a.status === "ready" ? decks.a.track : null;
  const b = decks.b.status === "ready" ? decks.b.track : null;
  // The plan for the two songs (redone when a key or a better grid arrives: `version`).
  const plan = useMemo(
    () => (a && b ? planMix(planTrack(a), planTrack(b), keylock) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a, b, keylock, version],
  );
  // A transition or spot picked for this pair; otherwise the recommended one.
  const pair =
    a && b
      ? `${a.fileName}|${a.buffer.length}>${b.fileName}|${b.buffer.length}`
      : "";
  const [pinned, setPinned] = useState<{
    pair: string;
    style: TransitionStyle;
    alt: number;
    /** The transition's lanes, when they've been changed from its own. */
    recipe?: Recipe;
    /** Where the songs meet, when it's been picked by hand. */
    spot?: Spot;
  } | null>(null);
  const easyStyle =
    pinned?.pair === pair ? pinned.style : (plan?.best ?? style);
  const easyAlt = pinned?.pair === pair ? pinned.alt : 0;
  const easyRecipe =
    (pinned?.pair === pair ? pinned.recipe : undefined) ?? RECIPES[easyStyle];
  const easySpot = pinned?.pair === pair ? pinned.spot : undefined;
  // The spot picked by hand, scored the way the planner scores its own.
  const custom = useMemo(
    () =>
      a && b && easySpot
        ? rateMix(planTrack(a), planTrack(b), keylock, easyStyle, easySpot)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a, b, keylock, easyStyle, easySpot, version],
  );
  /** Picks where the songs meet (null: back to the planner's); on letting go, a mix playing restarts there. */
  const setSpot = (sp: Spot | null, commit: boolean) => {
    // A cut or a brake has no length: keep the one picked for the blends.
    const keep: Spot | undefined = sp
      ? SPOT_LENGTHS[easyStyle][1] === 0
        ? { ...sp, bars: easySpot?.bars ?? plan?.styles.vocal[0]?.bars ?? 16 }
        : sp
      : undefined;
    setPinned({
      pair,
      style: easyStyle,
      alt: easyAlt,
      recipe: pinned?.pair === pair ? pinned.recipe : undefined,
      spot: keep,
    });
    if (commit && (playing.a || playing.b))
      playEasy(easyStyle, easyAlt, easyRecipe, keep);
  };
  const songOf = (u: DeckUi) => (u.status === "empty" ? null : u.song);
  const empty = decks.a.status === "empty" && decks.b.status === "empty";

  return (
    <>
      {/* Both covers behind the booth: B's floods out from its turntable as the crossfader moves. */}
      <CoverBlend
        engine={engine}
        artA={songOf(decks.a)?.artwork ?? null}
        artB={songOf(decks.b)?.artwork ?? null}
        signal={signal}
      />

      <section className="container-wide relative pb-16 pt-6 sm:pt-8">
        <motion.div variants={stagger(0.06)}>
          {/* A slim title bar, like the top of a DJ app, not a page hero. */}
          <motion.div
            variants={fadeUp}
            className="flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-mint/25 to-orchid/25 ring-1 ring-white/10">
                <Blend size={18} className="text-paper" />
              </span>
              <div>
                <h1 className="text-xl font-medium tracking-[-.03em]">
                  Blend{" "}
                  <BetaBadge className="mr-1.5 inline-block -translate-y-0.5" />{" "}
                  <span className="font-serif text-2xl italic text-paper/60">
                    two songs, one groove
                  </span>
                </h1>
                <p className="text-xs text-paper/45">
                  Tempos matched to a hundredth of a BPM, beats lined up by ear,
                  key lock so no song changes key.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-[200px]">
                <Seg
                  label="View"
                  value={mode}
                  options={[
                    { id: "easy", name: "Easy mix" },
                    { id: "booth", name: "DJ booth" },
                  ]}
                  onChange={(m) => {
                    setMode(m);
                    localStorage.setItem("blend.mode", m);
                  }}
                />
              </div>
              <motion.button
                type="button"
                {...press}
                onClick={() => {
                  demoRun.current++;
                  setWhy(null);
                  void pickQuery("a", PAIR[0]);
                  void pickQuery("b", PAIR[1]);
                }}
                className={`${btn.secondary} h-10`}
              >
                <Sparkles size={15} className="text-orchid" />{" "}
                {empty ? "Try a perfect pair" : "Load the perfect pair"}
              </motion.button>
              <motion.button
                type="button"
                {...press}
                onClick={() => void hearAMix()}
                className={`${btn.primary} h-10`}
              >
                <Headphones size={16} /> Hear a mix
              </motion.button>
            </div>
          </motion.div>

          {broken && (
            <p className="mt-4 flex items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
              <CircleAlert size={15} /> This browser couldn't start the mixer's
              audio engine. Try a current Chrome, Edge, Firefox or Safari.
            </p>
          )}

          {mode === "easy" ? (
            <>
              <motion.div variants={fadeUp} className="mt-5">
                <EasyMix
                  engine={engine}
                  decks={decks}
                  playing={playing.a || playing.b}
                  running={running}
                  plan={plan}
                  style={easyStyle}
                  alt={easyAlt}
                  onStyle={(st) =>
                    setPinned({ pair, style: st, alt: 0, spot: easySpot })
                  }
                  onAlt={(i) =>
                    setPinned({
                      pair,
                      style: easyStyle,
                      alt: i,
                      recipe: easyRecipe ?? undefined,
                    })
                  }
                  recipe={easyRecipe}
                  onRecipe={(r) =>
                    setPinned({
                      pair,
                      style: easyStyle,
                      alt: easyAlt,
                      recipe: r ?? undefined,
                      spot: easySpot,
                    })
                  }
                  custom={custom}
                  onSpot={setSpot}
                  startAt={startAt}
                  onStartAt={setStartAt}
                  busy={demo}
                  why={why}
                  onPick={(id, s) => void pickByHand(id, () => pick(id, s))}
                  onFile={(id, f) => void pickByHand(id, () => pickFile(id, f))}
                  onIdea={(id, q) =>
                    void pickByHand(id, () => pickQuery(id, q))
                  }
                  onClear={(id) => {
                    stopAll();
                    setWhy(null);
                    clear(id);
                  }}
                  onPickNext={() => void pickNext()}
                  onSwap={swap}
                  onPlay={() =>
                    playEasy(easyStyle, easyAlt, easyRecipe, easySpot)
                  }
                  onStop={stopAll}
                />
              </motion.div>
              <motion.div variants={fadeUp} className="mt-4">
                <Scope engine={engine} a={a} b={b} />
              </motion.div>
            </>
          ) : (
            <>
              {!mixed && (
                <motion.div variants={fadeUp} className="mt-4">
                  <Guide
                    loaded={!!(a && b)}
                    played={playing.a || playing.b}
                    onDismiss={() => {
                      setMixed(true);
                      localStorage.setItem("blend.mixed", "1");
                    }}
                  />
                </motion.div>
              )}

              <motion.div variants={fadeUp} className="mt-5">
                <Scope engine={engine} a={a} b={b} />
              </motion.div>

              <AnimatePresence>
                {demo && (
                  <motion.p
                    key="demo"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="mt-3 flex items-center gap-2 text-sm text-paper/70"
                  >
                    <LoaderCircle
                      size={14}
                      className="animate-spin text-orchid"
                    />{" "}
                    {demo}
                  </motion.p>
                )}
                {why && !demo && (
                  <motion.p
                    key="why"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="mt-3 text-xs leading-snug text-paper/55"
                  >
                    <span className={TINT[why.id].text}>
                      Deck {TINT[why.id].label} · {why.text.split(": ")[0]}:
                    </span>{" "}
                    {why.text.slice(why.text.indexOf(": ") + 2)}
                  </motion.p>
                )}
                {suggest && (
                  <motion.div
                    key="suggest"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="mt-4"
                  >
                    <SuggestionCard
                      state={suggest}
                      onClose={() => setSuggest(null)}
                      onNext={() =>
                        setSuggest((s) =>
                          s
                            ? {
                                ...s,
                                i: (s.i + 1) % Math.max(1, s.list.length),
                              }
                            : s,
                        )
                      }
                      onLoad={(x) => void loadSuggestion(x, false)}
                      onMix={(x) => void loadSuggestion(x, true)}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              <motion.div
                variants={fadeUp}
                className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_470px_minmax(0,1fr)]"
              >
                <Deck
                  id="a"
                  ui={decks.a}
                  engine={engine}
                  playing={playing.a}
                  keylock={keylock}
                  split={splits.a}
                  canSplit={authStatus === "signed-in"}
                  onSplit={() => void split("a")}
                  onSeek={bump}
                  onSuggest={() => void suggestFrom("a")}
                  onPick={(s) => void pickByHand("a", () => pick("a", s))}
                  onFile={(f) => void pickByHand("a", () => pickFile("a", f))}
                  onIdea={(q) => void pickByHand("a", () => pickQuery("a", q))}
                  onToggle={() => toggle("a")}
                  onClear={() => clear("a")}
                />
                <Mixer
                  engine={engine}
                  a={a}
                  b={b}
                  keylock={keylock}
                  onKeylock={(on) => {
                    setKeylock(on);
                    engine?.setKeylock(on);
                  }}
                  simple={simple}
                  onSimple={(on) => {
                    setSimple(on);
                    localStorage.setItem("blend.mixer", on ? "simple" : "full");
                  }}
                />
                <Deck
                  id="b"
                  ui={decks.b}
                  engine={engine}
                  playing={playing.b}
                  keylock={keylock}
                  split={splits.b}
                  canSplit={authStatus === "signed-in"}
                  onSplit={() => void split("b")}
                  onSeek={bump}
                  onSuggest={() => void suggestFrom("b")}
                  onPick={(s) => void pickByHand("b", () => pick("b", s))}
                  onFile={(f) => void pickByHand("b", () => pickFile("b", f))}
                  onIdea={(q) => void pickByHand("b", () => pickQuery("b", q))}
                  onToggle={() => toggle("b")}
                  onClear={() => clear("b")}
                />
              </motion.div>

              <motion.div variants={fadeUp} className="mt-4">
                <TransitionBar
                  engine={engine}
                  a={a}
                  b={b}
                  playing={playing}
                  lead={lead}
                  running={running}
                  style={style}
                  bars={bars}
                  keylock={keylock}
                  onStyle={chooseStyle}
                  onBars={setBars}
                  onRun={runTransition}
                />
              </motion.div>
            </>
          )}
        </motion.div>
      </section>
      {mode === "booth" && (
        <MixDock
          engine={engine}
          a={a}
          b={b}
          lead={lead}
          running={running}
          style={style}
          bars={bars}
          onRun={runTransition}
        />
      )}
      <Footer />
    </>
  );
}

/* ---------- easy mix ---------- */

/** Each transition's name for someone who isn't a DJ. */
const EASY_NAME: Record<TransitionStyle, string> = {
  vocal: "Vocal blend",
  eq: "Bass swap",
  filter: "Fade through",
  echo: "Echo out",
  smooth: "Smooth fade",
  brake: "Record stop",
  cut: "Quick cut",
};

/** Each transition in a few plain words, for the easy mix. */
const EASY_WHAT: Record<TransitionStyle, string> = {
  vocal:
    "The new singer comes in over the old beat, then the new song takes over",
  eq: "Both play together, then the bass hands over and the old song fades",
  filter: "The old song fades away as the new one opens up",
  echo: "The old song echoes away and the new one lands on the beat",
  smooth: "A long, gentle crossfade",
  brake: "The old song slows to a stop, then the new one kicks in",
  cut: "A clean switch right on the beat",
};

/**
 * The easy mix: two songs, a transition and one play button. The app plays the first
 * song, finds where to mix (its last phrase where the transition fits), matches the
 * tempo with the key held, lines the beats up and hands over to the second song.
 */
function EasyMix({
  engine,
  decks,
  playing,
  running,
  plan,
  style,
  alt,
  onStyle,
  onAlt,
  recipe,
  onRecipe,
  custom,
  onSpot,
  startAt,
  onStartAt,
  busy,
  why,
  onPick,
  onFile,
  onIdea,
  onClear,
  onPickNext,
  onSwap,
  onPlay,
  onStop,
}: {
  engine: BlendEngine | null;
  decks: Record<DeckId, DeckUi>;
  playing: boolean;
  running: TransitionStyle | null;
  plan: PairPlan | null;
  style: TransitionStyle;
  alt: number;
  onStyle: (s: TransitionStyle) => void;
  onAlt: (i: number) => void;
  recipe: Recipe | null;
  onRecipe: (r: Recipe | null) => void;
  custom: MixPlan | null;
  onSpot: (s: Spot | null, commit: boolean) => void;
  startAt: "near" | "top";
  onStartAt: (s: "near" | "top") => void;
  busy: string | null;
  why: { id: DeckId; text: string } | null;
  onPick: (id: DeckId, s: SongHit) => void;
  onFile: (id: DeckId, f: File) => void;
  onIdea: (id: DeckId, q: string) => void;
  onClear: (id: DeckId) => void;
  onPickNext: () => void;
  onSwap: () => void;
  onPlay: () => void;
  onStop: () => void;
}) {
  const a = decks.a.status === "ready" ? decks.a.track : null;
  const b = decks.b.status === "ready" ? decks.b.track : null;
  const status = useRef<HTMLParagraphElement>(null);
  const fills = useRef<(HTMLSpanElement | null)[]>([]);
  const leadIn = useRef<number | null>(null);
  const loading = decks.a.status === "loading" || decks.b.status === "loading";
  const info = TRANSITIONS.find((t) => t.id === style)!;
  // The plan for each transition here: where, and for how long.
  const planOf = (id: TransitionStyle): MixPlan | undefined =>
    (id === style ? custom : null) ??
    plan?.styles[id][id === style ? alt : 0] ??
    plan?.styles[id][0];
  const chosen = planOf(style);
  const line =
    a && b && chosen && plan ? timeline(a, b, chosen, plan, startAt) : null;
  // The styles, best first for these songs; the best three shown, the rest on request
  // (and the chosen one always).
  const [allStyles, setAllStyles] = useState(false);
  const ranked = plan
    ? [...TRANSITIONS.map((t) => t.id)].sort(
        (x, y) =>
          (plan.styles[y][0]?.score ?? -1) - (plan.styles[x][0]?.score ?? -1),
      )
    : TRANSITIONS.map((t) => t.id);
  const shown = allStyles
    ? ranked
    : ranked
        .slice(0, 3)
        .concat(ranked.slice(0, 3).includes(style) ? [] : [style]);
  const [tune, setTune] = useState(
    () => localStorage.getItem("blend.tune") === "1",
  );

  useFrame(() => {
    const el = status.current;
    if (!el) return;
    const fill = (i: number, v: number) => {
      const f = fills.current[i];
      if (f) f.style.transform = `scaleX(${clamp01(v).toFixed(4)})`;
    };
    let text: string;
    let f = [0, 0, 0];
    const da = engine?.decks.a;
    const db = engine?.decks.b;
    const name = EASY_NAME[style].toLowerCase();
    const t1 = a?.song.title.replace(/[.\s]+$/, "") ?? "";
    const t2 = b?.song.title.replace(/[.\s]+$/, "") ?? "";
    if (!engine || !da || !db) text = "Starting the audio…";
    else if (busy) text = busy;
    else if (!a) text = "Pick the song to start with.";
    else if (!b) text = "Now pick the song to mix into, or let us pick one.";
    else if (engine.transitioning) {
      const left = engine.startsIn;
      if (left > 0.05) {
        leadIn.current ??= left;
        text = `Playing ${t1}. The ${name} starts in ${Math.ceil(left)} s.`;
        f = [1 - left / Math.max(leadIn.current, 0.01), 0, 0];
      } else {
        const total = Math.max(1, engine.bars);
        const p = engine.progress ?? 0;
        text =
          engine.bars >= 1
            ? `${EASY_NAME[style]} into ${t2}: bar ${Math.min(total, Math.floor(p * total) + 1)} of ${total}.`
            : `Into ${t2}, on the downbeat.`;
        f = [1, p, 0];
      }
    } else if (db.playing && !da.playing) {
      leadIn.current = null;
      const t = engine.ctx.currentTime;
      text = `Now playing ${t2}. Mixed on the beat, key held.`;
      const l = line;
      f = [
        1,
        1,
        l
          ? (db.pos(t) - l.bOver) / Math.max(0.1, l.bEnd - l.bOver)
          : db.pos(t) / Math.max(0.1, b.end),
      ];
    } else if (da.playing) {
      text = `Playing ${t1}.`;
    } else if (db.spent) {
      leadIn.current = null;
      f = [1, 1, 1];
      text = `That was the mix${line ? `, ${fmtTime(line.total)}` : ""}. Play it again, or try another transition or spot.`;
    } else {
      leadIn.current = null;
      const l = line;
      text = `${t1} into ${t2}, with ${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}${l ? `: ${fmtTime(l.total)} in all` : ""}. Press play.`;
    }
    if (el.textContent !== text) el.textContent = text;
    f.forEach((v, i) => fill(i, v));
  });

  return (
    <div className={`${panel} p-4 sm:p-6`}>
      <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <SongSlot
          id="a"
          step={1}
          label="Your first song"
          ui={decks.a}
          onPick={(s) => onPick("a", s)}
          onFile={(f) => onFile("a", f)}
          onIdea={(q) => onIdea("a", q)}
          onClear={() => onClear("a")}
          ideas={IDEAS.slice(0, 2)}
          note={why?.id === "a" ? why.text : null}
        />
        <div className="grid place-items-center">
          <button
            type="button"
            onClick={onSwap}
            disabled={loading || (!a && !b)}
            aria-label="Swap the two songs"
            title="Swap the two songs"
            className="grid size-10 rotate-90 place-items-center rounded-full border border-white/[.1] bg-white/[.03] text-paper/60 transition-colors hover:border-white/25 hover:text-paper disabled:opacity-30 lg:rotate-0"
          >
            <ArrowLeftRight size={15} />
          </button>
        </div>
        <SongSlot
          id="b"
          step={2}
          label="Mix it into"
          ui={decks.b}
          onPick={(s) => onPick("b", s)}
          onFile={(f) => onFile("b", f)}
          onIdea={(q) => onIdea("b", q)}
          onClear={() => onClear("b")}
          ideas={IDEAS.slice(2, 4)}
          note={why?.id === "b" ? why.text : null}
          extra={
            a && (
              <motion.button
                type="button"
                {...press}
                onClick={onPickNext}
                disabled={!!busy}
                className="mt-3 inline-flex h-9 items-center gap-2 self-start rounded-full bg-gradient-to-r from-peach/90 to-orchid/90 px-4 text-sm font-medium text-ink shadow-[0_6px_20px_-8px_rgba(230,168,255,.7)] transition-opacity disabled:opacity-50"
              >
                {busy ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <WandSparkles size={14} />
                )}
                {b ? "Find an even better match" : "Find the best match for me"}
              </motion.button>
            )
          }
        />
      </div>

      {/* The mix itself: how well they go, one button, and where it's at. */}
      <div className="mt-4 rounded-2xl border border-white/[.08] bg-gradient-to-br from-white/[.04] to-white/[.01] p-4 sm:p-5">
        <div className="flex flex-col gap-5 md:flex-row md:items-center">
          {a && b && (
            <MatchSummary plan={plan} chosen={chosen ?? null} a={a} b={b} />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <motion.button
              type="button"
              {...press}
              disabled={!engine || (!playing && (!a || !b))}
              onClick={playing ? onStop : onPlay}
              aria-label={playing ? "Stop the mix" : "Play the mix"}
              className={`${btn.primary} h-14 shrink-0 gap-2.5 px-8 text-base disabled:opacity-40`}
            >
              {playing ? (
                <Square size={16} fill="currentColor" />
              ) : (
                <Play size={18} fill="currentColor" />
              )}
              {playing ? "Stop" : "Play the mix"}
            </motion.button>
            <div className="min-w-0 flex-1">
              <p
                ref={status}
                aria-live="polite"
                className="min-h-[20px] text-sm text-paper/75"
              />
              <div
                className="mt-2 grid gap-1.5"
                style={{
                  // The mix as it'll play: each part as long as it lasts (a little at least).
                  gridTemplateColumns: line
                    ? [line.one, line.mid, line.two]
                        .map(
                          (v) =>
                            `${Math.max(v / line.total, 0.14).toFixed(3)}fr`,
                        )
                        .join(" ")
                    : "1fr 1.2fr 1fr",
                }}
              >
                {(line
                  ? [
                      `Song 1 · ${fmtTime(line.one)}`,
                      `${EASY_NAME[style]}${line.mid >= 1 ? ` · ${Math.round(line.mid)} s` : ""}`,
                      `Song 2 · ${fmtTime(line.two)}`,
                    ]
                  : ["Song 1", "The switch", "Song 2"]
                ).map((lab, i) => (
                  <div key={i}>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/[.07]">
                      <span
                        ref={(el) => {
                          fills.current[i] = el;
                        }}
                        className="block h-full origin-left rounded-full"
                        style={{
                          transform: "scaleX(0)",
                          background:
                            i === 0
                              ? TINT.a.hex
                              : i === 2
                                ? TINT.b.hex
                                : `linear-gradient(90deg, ${TINT.a.hex}, ${TINT.b.hex})`,
                        }}
                      />
                    </div>
                    <p className="mt-1 truncate text-[10px] text-paper/40">
                      {lab}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* How it switches: the best few for these two songs, the rest a click away. */}
      {a && b && (
        <div className="mt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm text-paper/85">How should it switch?</p>
            <p className="text-xs text-paper/40">
              {plan ? "Ranked for these two songs" : "Pick a style"}
            </p>
          </div>
          <div
            role="radiogroup"
            aria-label="How the songs switch"
            className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3"
          >
            {shown.map((id) => {
              const sc = plan?.styles[id][0]?.score ?? null;
              const on = style === id;
              return (
                <motion.button
                  key={id}
                  layout
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onStyle(id)}
                  className={`relative flex flex-col items-start gap-1.5 rounded-xl border p-3.5 text-left transition-colors ${on ? "border-white/40 bg-white/[.09]" : "border-white/[.07] bg-white/[.02] hover:border-white/20 hover:bg-white/[.04]"}`}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-medium text-paper">
                      {EASY_NAME[id]}
                    </span>
                    {plan?.best === id && (
                      <span className="rounded-full bg-peach px-2 py-px text-[10px] font-semibold text-ink">
                        Best
                      </span>
                    )}
                  </span>
                  <span className="text-xs leading-snug text-paper/55">
                    {EASY_WHAT[id]}
                  </span>
                  {sc !== null && (
                    <span className="mt-1 flex w-full items-center gap-2">
                      <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/[.07]">
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: `${sc}%`,
                            background:
                              sc >= 75
                                ? "#8ef0c9"
                                : sc >= 50
                                  ? "#ffc29a"
                                  : "#ff8a8a",
                          }}
                        />
                      </span>
                      <span className="w-14 text-right text-[11px] tabular-nums text-paper/55">
                        {sc}% fit
                      </span>
                    </span>
                  )}
                </motion.button>
              );
            })}
          </div>
          {ranked.length > 3 && (
            <button
              type="button"
              onClick={() => setAllStyles((v) => !v)}
              className="mt-2 inline-flex items-center gap-1 text-xs text-paper/50 transition-colors hover:text-paper"
            >
              <ChevronDown
                size={13}
                className={`transition-transform ${allStyles ? "rotate-180" : ""}`}
              />
              {allStyles
                ? "Fewer styles"
                : `${ranked.length - shown.length} more styles`}
            </button>
          )}
        </div>
      )}

      {/* For those who want to go further: where they meet, and how the switch is built. */}
      {a && b && (
        <div className="mt-6 border-t border-white/[.06] pt-4">
          <button
            type="button"
            aria-expanded={tune}
            onClick={() => {
              const next = !tune;
              setTune(next);
              localStorage.setItem("blend.tune", next ? "1" : "0");
            }}
            className="flex w-full items-center gap-3 rounded-xl px-1 py-1 text-left"
          >
            <span className="grid size-8 place-items-center rounded-lg bg-white/[.05] text-paper/70">
              <SlidersHorizontal size={15} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-paper/85">
                Fine-tune the mix
              </span>
              <span className="block text-xs text-paper/45">
                Choose exactly where the songs meet, and shape the switch
              </span>
            </span>
            <ChevronDown
              size={16}
              className={`text-paper/50 transition-transform duration-300 ${tune ? "rotate-180" : ""}`}
            />
          </button>
          <AnimatePresence initial={false}>
            {tune && (
              <motion.div
                key="tune"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="pt-4">
                  <WhereTheyMeet
                    engine={engine}
                    plan={plan}
                    a={a}
                    b={b}
                    chosen={chosen ?? null}
                    suggested={
                      plan?.styles[style][alt] ?? plan?.styles[style][0] ?? null
                    }
                    custom={!!custom}
                    onSpot={onSpot}
                    alt={alt}
                    spots={plan?.styles[style].length ?? 0}
                    onAlt={onAlt}
                  />
                  <div className="mt-6">
                    <p className="text-sm text-paper/85">
                      The switch, step by step
                    </p>
                    <p className="text-xs text-paper/45">{info.what}</p>
                    <div className="mt-3">
                      <PlanView
                        engine={engine}
                        style={style}
                        recipe={recipe}
                        bars={chosen?.bars || 1}
                        from="a"
                        split={{ from: !!a.split, to: !!b.split }}
                        live={running === style}
                      />
                    </div>
                    <Lanes
                      style={style}
                      recipe={recipe}
                      onChange={onRecipe}
                      disabled={running !== null}
                    />
                  </div>
                  {a.full && (
                    <div className="mt-5 w-full sm:w-[260px]">
                      <p className="mb-1 text-xs text-paper/55">
                        Song 1 plays from
                      </p>
                      <Seg
                        label="Where song 1 starts"
                        small
                        value={startAt}
                        options={[
                          { id: "near", name: "Near the switch" },
                          { id: "top", name: "The beginning" },
                        ]}
                        onChange={onStartAt}
                      />
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

/**
 * How a planned mix plays out, in real seconds: song 1 on its own, the transition,
 * song 2 on its own to its end (a preview's last bars echoing out); and where in song 2
 * (its own seconds) the transition is over and where it ends.
 */
function timeline(
  a: Track,
  b: Track,
  p: MixPlan,
  pair: PairPlan,
  startAt: "near" | "top",
) {
  const barA = (4 * 60) / (a.bpm ?? 120);
  const from =
    !a.full || startAt === "top" ? a.cue : Math.max(a.cue, p.outAt - 8 * barA);
  const quick = p.style === "cut" || p.style === "brake" || p.style === "echo";
  const rate = quick && Math.abs(pair.rate - 1) > OWN_TEMPO ? 1 : pair.rate;
  const mid =
    p.style === "cut" ? 0 : p.style === "brake" ? barA / 2 : p.bars * barA;
  const together = quick ? 0 : mid;
  const bOver = p.inAt + together * rate;
  const bEnd = b.full ? b.end : b.loopEnd;
  const one = Math.max(0, p.outAt - from);
  const two = Math.max(0, (bEnd - bOver) / rate);
  return { one, mid, two, total: one + mid + two, bOver, bEnd };
}

/** What a picked song has going for it (or, when nothing fits the key, that it's the closest). */
const FIT_NAME: Record<Suggestion["fit"], string> = {
  near: "Near-perfect match",
  likely: "Very close match",
  closest: "Closest match in the crate",
};

/** Why a song was picked: the mix score it was heard to make, when it was, and the fit. */
const whyOf = (s: Suggestion, mix?: number) =>
  mix !== undefined
    ? `${mix >= GREAT_MIX ? "Near-perfect mix" : mix >= 75 ? "Great mix" : FIT_NAME[s.fit]} (${mix}/100): ${s.reasons.join(" · ")}`
    : `${FIT_NAME[s.fit]}: ${s.reasons.join(" · ")}`;

/** What a near-perfect match has to be, for when there's none. */
const NO_MATCH =
  "the same or a neighbouring key, within 4% of the tempo, and a style that fits. Search for one yourself, or try another song.";

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Plain words for how two keys sit together. */
const KEY_WORDS: Record<PairPlan["key"]["level"], string> = {
  perfect: "Same key",
  good: "Keys in harmony",
  boost: "Key lift",
  unknown: "Key not known yet",
  clash: "Keys clash a little",
};

/** How well the two songs mix, at a glance: a score out of 100 and why, in plain words. */
function MatchSummary({
  plan,
  chosen,
  a,
  b,
}: {
  plan: PairPlan | null;
  chosen: MixPlan | null;
  a: Track;
  b: Track;
}) {
  if (!plan || !chosen)
    return (
      <p className="text-sm text-paper/55 md:max-w-[260px]">
        {a.bpm && b.bpm
          ? "Listening to both songs…"
          : "One song has no clear beat, so it can't be matched perfectly."}
      </p>
    );
  const m = plan.match;
  const verdict =
    m >= GREAT_MIX
      ? "Near-perfect match"
      : m >= 75
        ? "Great match"
        : m >= 55
          ? "Good match"
          : m >= 40
            ? "It can work"
            : "A tough pair";
  const ring = m >= 75 ? "#8ef0c9" : m >= 55 ? "#ffc29a" : "#ff8a8a";
  const pct = (plan.rate - 1) * 100;
  const chips = [
    KEY_WORDS[plan.key.level],
    Math.abs(pct) < 0.5
      ? "Same tempo"
      : `Tempo matched (${pct > 0 ? "+" : ""}${pct.toFixed(1)}%)`,
    ...chosen.why.slice(0, 1).map((w) => w[0].toUpperCase() + w.slice(1)),
  ];
  return (
    <div className="flex min-w-0 items-center gap-4 md:max-w-[380px]">
      <motion.div
        key={m}
        initial={{ scale: 0.9, opacity: 0.5 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 400, damping: 26 }}
        className="relative grid size-[72px] shrink-0 place-items-center rounded-full"
        style={{
          background: `conic-gradient(${ring} ${m * 3.6}deg, rgba(255,255,255,.08) 0)`,
        }}
        title="How well the two songs mix, out of 100"
      >
        <span className="grid size-[58px] place-items-center rounded-full bg-[#121217] text-xl font-medium tabular-nums text-paper">
          {m}
        </span>
      </motion.div>
      <div className="min-w-0">
        <p className="text-base font-medium text-paper">{verdict}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <span
              key={c}
              className="rounded-full bg-white/[.06] px-2 py-0.5 text-[11px] text-paper/70"
            >
              {c}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Where the two songs meet, on each one's waveform: dragged to choose exactly where song
 * 1 mixes out and song 2 comes in, scored as it moves.
 */
function WhereTheyMeet({
  engine,
  plan,
  a,
  b,
  chosen,
  suggested,
  custom,
  onSpot,
  alt,
  spots,
  onAlt,
}: {
  engine: BlendEngine | null;
  plan: PairPlan | null;
  a: Track;
  b: Track;
  chosen: MixPlan | null;
  /** The planner's own spot for this transition, to compare a hand-picked one with. */
  suggested: MixPlan | null;
  /** Whether `chosen` was picked by hand. */
  custom: boolean;
  onSpot: (s: Spot | null, commit: boolean) => void;
  alt: number;
  spots: number;
  onAlt: (i: number) => void;
}) {
  const heads = useRef<(HTMLSpanElement | null)[]>([]);
  useFrame(() => {
    if (!engine) return;
    const t = engine.ctx.currentTime;
    (["a", "b"] as const).forEach((id, i) => {
      const el = heads.current[i];
      const d = engine.decks[id];
      if (!el || !d.track) return;
      const on = d.playing;
      el.style.opacity = on ? "1" : "0";
      if (on)
        el.style.left = `${(100 * clamp01(d.pos(t) / d.track.buffer.duration)).toFixed(3)}%`;
    });
  });
  if (!plan || !chosen)
    return (
      <div className="rounded-xl border border-white/[.07] bg-white/[.02] p-4 text-sm text-paper/55">
        {a.bpm && b.bpm
          ? "Reading both songs…"
          : "One of the songs has no beat to measure, so there's no plan: it mixes on the bar."}
      </div>
    );
  // The windows on the two songs: song 1's whole part in the transition (an echo
  // out's too), song 2's while they play together (a line where it lands in one go).
  const quickIn = !blends(chosen.style);
  const aSpan =
    chosen.style === "cut" || chosen.style === "brake" ? 0 : chosen.bars;
  const bSpan = quickIn ? 0 : chosen.bars;
  const sized = SPOT_LENGTHS[chosen.style][1] > 0;
  const spotOf = (o: Partial<Spot>): Spot => ({
    outBar: chosen.outBar,
    inBar: chosen.inBar,
    bars: chosen.bars,
    ...o,
  });
  const sc = chosen.score;
  const scTint =
    sc >= 75 ? "text-mint" : sc >= 50 ? "text-peach" : "text-danger";
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-paper/85">Where they meet</p>
          <p className="text-xs text-paper/45">
            Drag the coloured windows to choose where song 1 starts to leave and
            where song 2 comes in
            {sized
              ? ", or pull an edge to make the switch longer or shorter"
              : ""}
            . They always land on the beat.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <motion.div
            key={custom ? "mine" : "planned"}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-baseline gap-1.5 rounded-full border border-white/[.08] bg-white/[.03] px-3 py-1.5"
            title="How well the songs meet at this spot, out of 100, scored on the keys, the beats, the energy, the phrases and the vocals"
          >
            <span className="text-[11px] text-paper/50">
              {custom ? "Your spot" : "Suggested spot"}
            </span>
            <span className={`font-mono text-sm tabular-nums ${scTint}`}>
              {sc}
            </span>
            {custom && suggested && (
              <span className="font-mono text-[10px] text-paper/35">
                · suggested {suggested.score}
              </span>
            )}
          </motion.div>
          {custom && (
            <button
              type="button"
              onClick={() => onSpot(null, true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[.1] px-3 text-xs text-paper/70 transition-colors hover:border-white/25 hover:text-paper"
            >
              <RotateCcw size={12} /> Suggested
            </button>
          )}
        </div>
      </div>

      <div className="mt-9 space-y-9">
        <SpotRow
          track={a}
          hex={TINT.a.hex}
          start={chosen.outBar}
          span={aSpan}
          resizable={sized}
          name="Where song 1 mixes out"
          label={`Song 1 starts mixing out at ${fmtTime(chosen.outAt)}, ${chosen.outLabel}`}
          onChange={(v, commit) =>
            onSpot(
              spotOf({ outBar: v.start, ...(sized ? { bars: v.span } : {}) }),
              commit,
            )
          }
          head={(el) => {
            heads.current[0] = el;
          }}
        />
        <SpotRow
          track={b}
          hex={TINT.b.hex}
          start={chosen.inBar}
          span={bSpan}
          resizable={sized && !quickIn}
          name="Where song 2 comes in"
          label={`Song 2 comes in at ${fmtTime(chosen.inAt)}, ${chosen.inLabel}`}
          onChange={(v, commit) =>
            onSpot(
              spotOf({
                inBar: v.start,
                ...(sized && !quickIn ? { bars: v.span } : {}),
              }),
              commit,
            )
          }
          head={(el) => {
            heads.current[1] = el;
          }}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <ul className="space-y-1 text-xs text-paper/65">
          {chosen.why.map((w) => (
            <li key={w} className="flex items-start gap-1.5">
              <span className="mt-[5px] size-1.5 shrink-0 rounded-full bg-mint" />
              {w[0].toUpperCase() + w.slice(1)}
            </li>
          ))}
        </ul>
        {spots > 1 && (
          <button
            type="button"
            onClick={() => onAlt((alt + 1) % spots)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-white/[.1] px-3 text-xs text-paper/70 transition-colors hover:border-white/25 hover:text-paper"
          >
            <Shuffle size={12} /> Another spot ({alt + 1} of {spots})
          </button>
        )}
      </div>
    </div>
  );
}

function StepNo({ n }: { n: number }) {
  return (
    <span className="grid size-6 place-items-center rounded-full bg-white/[.08] font-mono text-[11px] text-paper/80">
      {n}
    </span>
  );
}

/** One of the easy mix's two songs: a search, a file or an idea, then the song itself. */
function SongSlot({
  id,
  step,
  label,
  ui,
  onPick,
  onFile,
  onIdea,
  onClear,
  ideas,
  extra,
  note,
}: {
  id: DeckId;
  step: number;
  label: string;
  ui: DeckUi;
  onPick: (s: SongHit) => void;
  onFile: (f: File) => void;
  onIdea: (q: string) => void;
  onClear: () => void;
  ideas: string[];
  extra?: ReactNode;
  note?: string | null;
}) {
  const tint = TINT[id];
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const song = ui.status === "empty" ? null : ui.song;
  const tr = ui.status === "ready" ? ui.track : null;
  return (
    <div
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
      className={`relative flex min-w-0 flex-col rounded-2xl border p-4 transition-colors ${over ? "border-white/40 bg-white/[.06]" : "border-white/[.07] bg-white/[.02]"}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm text-paper/80">
          <StepNo n={step} /> {label}
        </p>
        {song && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs text-paper/50 transition-colors hover:bg-white/[.06] hover:text-paper"
          >
            <X size={12} /> Change
          </button>
        )}
      </div>
      {song ? (
        <div className="mt-3 flex items-center gap-4">
          {song.artwork ? (
            <img
              src={song.artwork}
              alt=""
              className="size-20 shrink-0 rounded-xl object-cover shadow-[0_8px_24px_rgba(0,0,0,.4)]"
            />
          ) : (
            <span
              className="grid size-20 shrink-0 place-items-center rounded-xl"
              style={{
                background: `linear-gradient(135deg, ${tint.hex}55, #16161b)`,
              }}
            >
              <FileAudio size={24} className="text-paper/70" />
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-lg font-medium tracking-[-.02em]">
              {song.title}
            </p>
            <p className="truncate text-sm text-paper/50">{song.artist}</p>
            {ui.status === "loading" && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-paper/55">
                <LoaderCircle size={12} className="animate-spin" /> Loading and
                finding the beat…
              </p>
            )}
            {ui.status === "error" && (
              <p className="mt-2 text-xs text-danger">{ui.error}</p>
            )}
            {tr && (
              <p className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-paper/65">
                {tr.bpm && (
                  <span
                    className="rounded-full bg-white/[.06] px-2 py-0.5"
                    title={`${tr.bpm.toFixed(1)} beats per minute`}
                  >
                    {Math.round(tr.bpm)} BPM
                  </span>
                )}
                <span
                  className="rounded-full bg-white/[.06] px-2 py-0.5"
                  title={tr.camelot ? `Camelot ${tr.camelot}` : undefined}
                >
                  {tr.key ?? (tr.pending ? "Finding the key…" : "Key unknown")}
                </span>
                <span className="rounded-full bg-white/[.06] px-2 py-0.5">
                  {tr.full
                    ? `Whole song · ${fmtTime(tr.buffer.duration)}`
                    : "30-second preview"}
                </span>
              </p>
            )}
          </div>
        </div>
      ) : (
        <>
          <DeckSearch
            id={id}
            placeholder={
              id === "a"
                ? "Search the first song"
                : "Search the song to mix into"
            }
            onPick={onPick}
          />
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => input.current?.click()}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-white/[.1] px-2.5 text-[11px] text-paper/70 transition-colors hover:border-white/25 hover:text-paper"
            >
              <Upload size={11} /> Your own file
            </button>
            {ideas.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => onIdea(q)}
                className="h-7 rounded-full bg-white/[.04] px-2.5 text-[11px] text-paper/55 transition-colors hover:bg-white/[.08] hover:text-paper"
              >
                {q}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-paper/35">
            Or drop an audio file here for the whole song.
          </p>
        </>
      )}
      {note && (
        <p className="mt-3 text-[11px] leading-snug text-paper/50">
          <span className="text-peach">{note.split(": ")[0]}:</span>{" "}
          {note.slice(note.indexOf(": ") + 2)}
        </p>
      )}
      {extra}
      <input
        ref={input}
        type="file"
        accept="audio/*,.mp3,.m4a,.wav,.flac,.aiff,.ogg"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFile(f);
        }}
      />
    </div>
  );
}

/* ---------- getting started ---------- */

/** Three steps to a first mix, ticked off as they happen; gone after the first one. */
function Guide({
  loaded,
  played,
  onDismiss,
}: {
  loaded: boolean;
  played: boolean;
  onDismiss: () => void;
}) {
  const steps = [
    {
      done: loaded,
      title: "Load two songs",
      body: "Search on each deck, drop a whole song from your computer on it, or try a perfect pair.",
    },
    {
      done: played,
      title: "Play deck A",
      body: "It sets the tempo. Deck B will follow it, beat for beat, its key held.",
    },
    {
      done: false,
      title: "Press Mix into B",
      body: "Pick a transition (the vocal blend is the smoothest) and watch what each song does, bar by bar.",
    },
  ];
  const current = steps.findIndex((x) => !x.done);
  return (
    <div className={`${panel} relative grid gap-3 p-4 sm:grid-cols-3`}>
      {steps.map((st, i) => (
        <button
          key={st.title}
          type="button"
          onClick={() =>
            i === 2 &&
            document
              .getElementById("mix")
              ?.scrollIntoView({ behavior: "smooth", block: "center" })
          }
          className={`flex items-start gap-3 rounded-2xl p-2 text-left transition-colors ${i === current ? "bg-white/[.05] ring-1 ring-white/15" : ""} ${i === 2 ? "hover:bg-white/[.06]" : "cursor-default"}`}
        >
          <span
            className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${st.done ? "bg-mint text-ink" : i === current ? "bg-paper text-ink" : "bg-white/[.08] text-paper/50"}`}
          >
            {st.done ? "✓" : i + 1}
          </span>
          <span className="min-w-0">
            <span
              className={`block text-sm font-medium ${st.done ? "text-paper/50 line-through decoration-white/20" : "text-paper"}`}
            >
              {st.title}
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-paper/50">
              {st.body}
            </span>
          </span>
        </button>
      ))}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Hide the steps"
        className="absolute right-2 top-2 grid size-7 place-items-center rounded-full text-paper/35 hover:bg-white/[.06] hover:text-paper"
      >
        <X size={13} />
      </button>
    </div>
  );
}

/**
 * The Mix button, docked at the bottom of the screen while the transition panel is out
 * of sight: the main thing to do is always one press away.
 */
function MixDock({
  engine,
  a,
  b,
  lead,
  running,
  style,
  bars,
  onRun,
}: {
  engine: BlendEngine | null;
  a: Track | null;
  b: Track | null;
  lead: DeckId;
  running: TransitionStyle | null;
  style: TransitionStyle;
  bars: number;
  onRun: (style: TransitionStyle, bars: number) => void;
}) {
  const [hidden, setHidden] = useState(true);
  const fill = useRef<HTMLSpanElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = document.getElementById("mix");
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setHidden(e.isIntersecting), {
      threshold: 0.25,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useFrame(() => {
    if (!engine) return;
    if (fill.current)
      fill.current.style.transform = `scaleX(${(engine.progress ?? 0).toFixed(4)})`;
    if (status.current) {
      const text = engine.transitioning
        ? mixStatus(engine, !!(a?.full || b?.full)).replace(
            / Touch any control to take over\./,
            "",
          )
        : "";
      if (status.current.textContent !== text)
        status.current.textContent = text;
    }
  });
  const show = !!(a && b) && !hidden;
  const from: DeckId = (running && engine?.mixFrom) || lead;
  const to: DeckId = from === "a" ? "b" : "a";
  const tracks = { a, b };
  const info = TRANSITIONS.find((t) => t.id === style)!;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ type: "spring", stiffness: 380, damping: 32 }}
          className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4"
        >
          <div className="liquid flex w-full max-w-xl items-center gap-3 rounded-2xl p-2 pl-4 shadow-[0_20px_60px_-20px_rgba(0,0,0,.9)]">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs">
                <span className={TINT[from].text}>
                  {tracks[from]?.song.title}
                </span>
                <span className="text-paper/40"> → </span>
                <span className={TINT[to].text}>{tracks[to]?.song.title}</span>
              </p>
              <p className="truncate text-[11px] text-paper/45">
                <span ref={status} />
                {!running &&
                  `${info.name}${info.bars ? `, ${bars} bars` : ""} · `}
                {!running && (
                  <button
                    type="button"
                    className="underline decoration-white/20 underline-offset-2 hover:text-paper"
                    onClick={() =>
                      document.getElementById("mix")?.scrollIntoView({
                        behavior: "smooth",
                        block: "center",
                      })
                    }
                  >
                    change
                  </button>
                )}
              </p>
            </div>
            <motion.button
              type="button"
              {...press}
              onClick={() => onRun(style, bars)}
              className={`${btn.primary} relative h-11 shrink-0 overflow-hidden`}
            >
              <span
                ref={fill}
                aria-hidden
                className="absolute inset-0 origin-left bg-gradient-to-r from-mint to-orchid opacity-60"
                style={{ transform: "scaleX(0)" }}
              />
              <span className="relative flex items-center gap-2">
                {running ? (
                  <Square size={13} fill="currentColor" />
                ) : (
                  <WandSparkles size={15} />
                )}
                {running ? "Stop" : `Mix into ${TINT[to].label}`}
              </span>
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ---------- controls ---------- */

const panel =
  "rounded-3xl border border-white/[.08] bg-black/40 backdrop-blur-xl";

/**
 * A rotary knob: drag up or down (Shift for fine), scroll, arrow keys; double-click
 * resets. It reads its value every frame, so it turns when a transition moves it.
 */
function Knob({
  label,
  read,
  write,
  bipolar = false,
  reset = 0,
  color = "#f4f1ea",
  size = 40,
  format,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  read: () => number;
  write: (v: number) => void;
  bipolar?: boolean;
  reset?: number;
  color?: string;
  size?: number;
  format?: (v: number) => string;
  children?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const arc = useRef<SVGCircleElement>(null);
  const hand = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  const drag = useRef<{ y: number; v: number } | null>(null);
  const lo = bipolar ? -1 : 0;

  useFrame(() => {
    const v = read();
    if (shown.current !== null && Math.abs(v - shown.current) < 1e-4) return;
    shown.current = v;
    const norm = bipolar ? (v + 1) / 2 : v;
    if (hand.current) hand.current.style.rotate = `${-135 + 270 * norm}deg`;
    if (arc.current) {
      if (bipolar) {
        const len = 37.5 * Math.abs(v);
        arc.current.style.strokeDasharray = `${len} 100`;
        arc.current.style.strokeDashoffset = `${v >= 0 ? -37.5 : -(37.5 - len)}`;
      } else {
        arc.current.style.strokeDasharray = `${75 * v} 100`;
        arc.current.style.strokeDashoffset = "0";
      }
    }
    root.current?.setAttribute("aria-valuenow", v.toFixed(2));
    root.current?.setAttribute(
      "aria-valuetext",
      format ? format(v) : v.toFixed(2),
    );
  });

  const set = (v: number) => write(Math.min(1, Math.max(lo, v)));
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, v: read() };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const range = 1 - lo;
    set(d.v + ((d.y - e.clientY) / (e.shiftKey ? 600 : 160)) * range);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = (e.shiftKey ? 0.01 : 0.05) * (1 - lo);
    if (e.key === "ArrowUp" || e.key === "ArrowRight") set(read() + step);
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") set(read() - step);
    else if (e.key === "Home" || e.key === "0") set(reset);
    else return;
    e.preventDefault();
  };
  const wheel = (e: WheelEvent<HTMLDivElement>) =>
    set(read() - Math.sign(e.deltaY) * 0.04 * (1 - lo));

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="flex items-center gap-1">
        <div
          ref={root}
          role="slider"
          tabIndex={0}
          aria-label={label}
          title={hint ? `${hint} · double-click resets` : undefined}
          aria-valuemin={lo}
          aria-valuemax={1}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={() => (drag.current = null)}
          onDoubleClick={() => set(reset)}
          onKeyDown={key}
          onWheel={wheel}
          className="relative cursor-ns-resize touch-none select-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          style={{ width: size, height: size }}
        >
          <svg
            viewBox="0 0 40 40"
            className="absolute inset-0 size-full -rotate-[225deg]"
            aria-hidden
          >
            <circle
              cx="20"
              cy="20"
              r="17"
              fill="none"
              stroke="rgba(255,255,255,.1)"
              strokeWidth="2.5"
              pathLength={100}
              strokeDasharray="75 100"
              strokeLinecap="round"
            />
            <circle
              ref={arc}
              cx="20"
              cy="20"
              r="17"
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              pathLength={100}
              strokeDasharray="0 100"
              strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 3px ${color})` }}
            />
          </svg>
          <span className="absolute inset-[18%] rounded-full bg-gradient-to-b from-[#3a3a42] to-[#16161b] shadow-[0_3px_8px_rgba(0,0,0,.6),inset_0_1px_0_rgba(255,255,255,.12)]" />
          <span ref={hand} className="absolute inset-[18%]" aria-hidden>
            <span className="absolute left-1/2 top-[8%] h-[32%] w-[2px] -translate-x-1/2 rounded-full bg-paper" />
          </span>
        </div>
        {children}
      </div>
      <span className="label-mono text-[9px] text-paper/45">
        {label.replace(/^Deck [AB] /, "").replace("Instrumental", "Inst")}
      </span>
    </div>
  );
}

/** A vertical fader with the channel's level beside it. */
function VFader({
  label,
  read,
  write,
  level,
  color,
}: {
  label: string;
  read: () => number;
  write: (v: number) => void;
  level: () => number;
  color: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const cap = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const lv = useRef(0);
  useFrame((dt) => {
    const v = read();
    if (cap.current) cap.current.style.bottom = `${(v * 100).toFixed(2)}%`;
    track.current?.setAttribute("aria-valuenow", v.toFixed(2));
    const l = level();
    lv.current = approach(lv.current, l, dt, l > lv.current ? 25 : 220);
    if (meter.current)
      meter.current.style.transform = `scaleY(${lv.current.toFixed(3)})`;
  });
  const set = (clientY: number) => {
    const r = track.current!.getBoundingClientRect();
    write(
      Math.min(1, Math.max(0, 1 - (clientY - r.top - 10) / (r.height - 20))),
    );
  };
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="flex h-36 items-stretch gap-2">
        <span
          aria-hidden
          className="flex w-1.5 overflow-hidden rounded-full bg-white/[.06]"
        >
          <span
            ref={meter}
            className="mt-auto h-full w-full origin-bottom rounded-full"
            style={{
              background: `linear-gradient(to top, ${color}, #fff 85%, #ff8a8a)`,
              transform: "scaleY(0)",
            }}
          />
        </span>
        <div
          ref={track}
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={1}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            set(e.clientY);
          }}
          onPointerMove={(e) => e.buttons === 1 && set(e.clientY)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 0.02 : 0.08;
            if (e.key === "ArrowUp") write(Math.min(1, read() + step));
            else if (e.key === "ArrowDown") write(Math.max(0, read() - step));
            else return;
            e.preventDefault();
          }}
          className="relative w-8 cursor-ns-resize touch-none select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          <span
            aria-hidden
            className="absolute inset-y-2.5 left-1/2 w-1 -translate-x-1/2 rounded-full bg-black/50 ring-1 ring-white/10"
          />
          {[0, 0.25, 0.5, 0.75, 1].map((m) => (
            <span
              key={m}
              aria-hidden
              className="absolute left-0 h-px w-1.5 bg-white/20"
              style={{ bottom: `calc(10px + ${m} * (100% - 20px))` }}
            />
          ))}
          <div
            ref={cap}
            aria-hidden
            className="absolute left-1/2 h-5 w-8 -translate-x-1/2 translate-y-1/2 rounded-md border border-white/25 bg-gradient-to-b from-zinc-200 to-zinc-500 shadow-[0_4px_10px_rgba(0,0,0,.6)]"
            style={{ bottom: "100%" }}
          >
            <span
              className="absolute inset-x-1 top-1/2 h-0.5 -translate-y-1/2 rounded-full"
              style={{ background: color }}
            />
          </div>
        </div>
      </div>
      <span className="label-mono text-[9px] text-paper/45">Volume</span>
    </div>
  );
}

/** A small kill switch next to an EQ knob: the band all the way out while it's lit. */
function Kill({
  engine,
  id,
  band,
}: {
  engine: BlendEngine | null;
  id: DeckId;
  band: Band;
}) {
  const el = useRef<HTMLButtonElement>(null);
  useFrame(() => {
    const on = !!engine?.decks[id].kills[band];
    if (el.current && el.current.dataset.on !== String(on)) {
      el.current.dataset.on = String(on);
      el.current.setAttribute("aria-pressed", String(on));
    }
  });
  return (
    <button
      ref={el}
      type="button"
      data-on="false"
      aria-pressed="false"
      aria-label={`Kill deck ${TINT[id].label} ${band === "hi" ? "highs" : band === "mid" ? "mids" : "lows"}`}
      onClick={() =>
        engine && engine.setKill(id, band, !engine.decks[id].kills[band])
      }
      className="h-4 w-5 rounded-[4px] border border-white/15 text-[8px] font-semibold uppercase text-paper/40 transition-colors data-[on=true]:border-danger data-[on=true]:bg-danger/80 data-[on=true]:text-ink"
    >
      K
    </button>
  );
}

function Seg<T extends string | number>({
  label,
  value,
  options,
  onChange,
  small,
}: {
  label: string;
  value: T;
  options: { id: T; name: string }[];
  onChange: (v: T) => void;
  small?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex rounded-xl border border-white/[.08] bg-black/20 p-0.5"
    >
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex-1 whitespace-nowrap rounded-[10px] px-2 transition-colors ${small ? "h-7 text-[11px]" : "h-8 text-xs"} ${value === o.id ? "bg-white/[.12] text-paper" : "text-paper/50 hover:text-paper"}`}
        >
          {o.name}
        </button>
      ))}
    </div>
  );
}

/* ---------- the mixer ---------- */

const fmtDb = (v: number) =>
  v <= -0.99
    ? "−∞ dB"
    : `${v < 0 ? (v * 26).toFixed(1) : (v * 6).toFixed(1)} dB`;
const fmtFilter = (v: number) =>
  Math.abs(v) < 0.03
    ? "Off"
    : v < 0
      ? `Low-pass ${Math.round(20000 * (160 / 20000) ** -v)} Hz`
      : `High-pass ${Math.round(20 * (6000 / 20) ** v)} Hz`;
const fmtPct = (v: number) => `${Math.round(v * 100)}%`;

function ChannelStrip({
  engine,
  id,
  split,
  simple,
}: {
  engine: BlendEngine | null;
  id: DeckId;
  split: boolean;
  simple: boolean;
}) {
  const tint = TINT[id];
  const k = (key: keyof Knobs) => ({
    read: () => engine?.decks[id].knobs[key] ?? 0,
    write: (v: number) => engine?.setKnob(id, key, v),
    bipolar: BIPOLAR[key],
  });
  const label = (s: string) => `Deck ${tint.label} ${s}`;
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/[.06] bg-white/[.02] px-2 py-3">
      <span className={`label-mono ${tint.text}`}>Ch {tint.label}</span>
      {split && (
        <div
          className="flex gap-2 rounded-xl bg-white/[.03] px-1.5 py-1.5 ring-1 ring-white/[.06]"
          title="The song split into vocals and the rest"
        >
          <Knob
            label={label("Vocals")}
            hint="The singer's level"
            {...k("vox")}
            reset={1}
            color="#ffe28a"
            size={30}
            format={fmtPct}
          />
          <Knob
            label={label("Instrumental")}
            hint="Everything but the singer"
            {...k("inst")}
            reset={1}
            color={tint.hex}
            size={30}
            format={fmtPct}
          />
        </div>
      )}
      {!simple && (
        <>
          <Knob
            label={label("Trim")}
            hint="Input gain, set by auto-gain when the song loads"
            {...k("trim")}
            size={34}
            format={(v) => `${(v * 12).toFixed(1)} dB`}
          />
          <Knob
            label={label("High")}
            hint="Cymbals and air"
            {...k("hi")}
            color={tint.hex}
            format={fmtDb}
          >
            <Kill engine={engine} id={id} band="hi" />
          </Knob>
          <Knob
            label={label("Mid")}
            hint="Vocals, keys and guitars"
            {...k("mid")}
            color={tint.hex}
            format={fmtDb}
          >
            <Kill engine={engine} id={id} band="mid" />
          </Knob>
          <Knob
            label={label("Low")}
            hint="Bass and kick. Only one deck should have it at a time"
            {...k("lo")}
            color={tint.hex}
            format={fmtDb}
          >
            <Kill engine={engine} id={id} band="lo" />
          </Knob>
        </>
      )}
      <Knob
        label={label("Filter")}
        hint="Left thins it out from the top, right from the bottom"
        {...k("filter")}
        color="#ffc29a"
        size={46}
        format={fmtFilter}
      />
      {!simple && (
        <div className="flex gap-2">
          <Knob
            label={label("Echo")}
            hint="Sends the deck into the echo, timed to the beat"
            {...k("echo")}
            color="#9fb4ff"
            size={32}
            format={fmtPct}
          />
          <Knob
            label={label("Verb")}
            hint="Sends the deck into the reverb"
            {...k("verb")}
            color="#9fb4ff"
            size={32}
            format={fmtPct}
          />
        </div>
      )}
      <VFader
        label={label("Volume")}
        read={() => engine?.decks[id].knobs.fader ?? 1}
        write={(v) => engine?.setKnob(id, "fader", v)}
        level={() => engine?.level(id) ?? 0}
        color={tint.hex}
      />
    </div>
  );
}

function Mixer({
  engine,
  a,
  b,
  keylock,
  onKeylock,
  simple,
  onSimple,
}: {
  engine: BlendEngine | null;
  a: Track | null;
  b: Track | null;
  keylock: boolean;
  onKeylock: (on: boolean) => void;
  simple: boolean;
  onSimple: (on: boolean) => void;
}) {
  const tempoText = useRef<HTMLSpanElement>(null);
  const alignText = useRef<HTMLSpanElement>(null);
  const shiftText = useRef<HTMLSpanElement>(null);
  const steps = useRef<Record<DeckId, (HTMLSpanElement | null)[]>>({
    a: [],
    b: [],
  });
  const [echoBeats, setEchoBeats] = useState<(typeof ECHO_BEATS)[number]>(0.5);
  const base = useRef<number | null>(null); // the tempo before it was moved, for the reset

  useFrame(() => {
    if (!engine) return;
    const t = engine.ctx.currentTime;
    const tempo = engine.tempo ?? a?.bpm ?? b?.bpm ?? null;
    if (!engine.tempo) base.current = null;
    else base.current ??= engine.tempo;
    if (tempoText.current)
      tempoText.current.textContent = tempo ? tempo.toFixed(2) : "---.--";
    if (shiftText.current) {
      const pct =
        engine.tempo && base.current
          ? (engine.tempo / base.current - 1) * 100
          : 0;
      shiftText.current.textContent = `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`;
    }
    if (alignText.current) {
      const both = engine.decks.a.playing && engine.decks.b.playing;
      const al = engine.lastAlign;
      const text = !both
        ? "Play both decks to lock them"
        : al && al.ms !== null
          ? `Locked by ear · ${TINT[al.id].label} moved ${al.ms >= 0 ? "+" : "−"}${Math.abs(al.ms).toFixed(1)} ms`
          : "Locked to the beat grid";
      if (alignText.current.textContent !== text)
        alignText.current.textContent = text;
    }
    for (const id of ["a", "b"] as const) {
      const d = engine.decks[id];
      const ph = d.playing ? d.barPhase(t) : 0;
      const beat = Math.floor(ph * 4);
      const pulse = d.playing ? Math.exp(-((ph * 4) % 1) * 5) : 0;
      steps.current[id].forEach((el, i) => {
        if (!el) return;
        const lit = d.playing && i === beat;
        el.style.opacity = lit ? (0.5 + 0.5 * pulse).toFixed(3) : "0.12";
        el.style.boxShadow = lit
          ? `0 0 ${(14 * pulse).toFixed(1)}px ${TINT[id].hex}`
          : "none";
      });
    }
  });

  const nudgeTempo = (by: number) =>
    engine?.tempo && engine.setTempo(engine.tempo + by);

  return (
    <div className={`${panel} flex flex-col p-4`}>
      {/* Master tempo: both decks follow it, locked together. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="label-mono text-paper/40">Master tempo</p>
          <p className="font-mono text-4xl font-medium tabular-nums tracking-[-.04em]">
            <span ref={tempoText}>---.--</span>
            <span className="ml-1 text-xs text-paper/40">BPM</span>
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            ref={shiftText}
            className="mr-1 w-12 text-right font-mono text-xs tabular-nums text-paper/55"
          >
            +0.0%
          </span>
          {[-1, -0.1, 0.1, 1].map((by) => (
            <button
              key={by}
              type="button"
              disabled={!engine?.tempo}
              onClick={() => nudgeTempo(by)}
              aria-label={`Tempo ${by > 0 ? "up" : "down"} ${Math.abs(by)} BPM`}
              className="h-8 min-w-8 rounded-lg border border-white/[.08] bg-white/[.03] px-1.5 font-mono text-[11px] text-paper/70 transition-colors hover:bg-white/[.08] hover:text-paper disabled:opacity-30"
            >
              {by > 0 ? "+" : "−"}
              {Math.abs(by)}
            </button>
          ))}
          <button
            type="button"
            aria-label="Reset the tempo"
            disabled={!engine?.tempo}
            onClick={() =>
              engine && base.current && engine.setTempo(base.current)
            }
            className="grid size-8 place-items-center rounded-lg text-paper/50 transition-colors hover:bg-white/[.06] hover:text-paper disabled:opacity-30"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-pressed={keylock}
          onClick={() => onKeylock(!keylock)}
          title={
            keylock
              ? "Key lock is on: songs change speed without changing key"
              : "Key lock is off: a faster song also sounds higher, like a turntable"
          }
          className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs transition-colors ${keylock ? "bg-[#8fe3c0]/15 text-[#8fe3c0] ring-1 ring-[#8fe3c0]/35" : "border border-white/[.1] text-paper/60 hover:text-paper"}`}
        >
          {keylock ? <Lock size={12} /> : <LockOpen size={12} />}
          Key lock {keylock ? "on" : "off"}
        </button>
        <div className="w-[150px]">
          <Seg
            label="Mixer controls"
            small
            value={simple ? "simple" : "full"}
            options={[
              { id: "simple", name: "Simple" },
              { id: "full", name: "Full" },
            ]}
            onChange={(v) => onSimple(v === "simple")}
          />
        </div>
      </div>

      {/* The sync meter: each deck's beat in the bar. In time, the two rows light together. */}
      <div className="mt-4 space-y-1.5">
        {(["a", "b"] as const).map((id) => (
          <div key={id} className="flex items-center gap-2">
            <span className={`label-mono w-3 ${TINT[id].text}`}>
              {TINT[id].label}
            </span>
            <div className="grid flex-1 grid-cols-4 gap-1.5">
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  ref={(el) => {
                    steps.current[id][i] = el;
                  }}
                  className={`rounded-sm opacity-[.12] ${i === 0 ? "h-3" : "h-2"}`}
                  style={{ background: TINT[id].hex }}
                />
              ))}
            </div>
          </div>
        ))}
        <p className="label-mono pt-0.5 text-[9px] text-paper/40">
          <span ref={alignText}>Play both decks to lock them</span>
        </p>
      </div>

      <div className="mt-4 grid grid-cols-[1fr_auto_1fr] gap-2.5">
        <ChannelStrip
          engine={engine}
          id="a"
          split={!!a?.split}
          simple={simple}
        />
        {/* The effects and the master, between the channels. */}
        <div className="flex w-[104px] flex-col items-center gap-3 rounded-2xl border border-white/[.06] bg-white/[.02] px-2 py-3">
          <span className="label-mono text-paper/50">
            {simple ? "Out" : "FX"}
          </span>
          <div className={`w-full ${simple ? "hidden" : ""}`}>
            <p className="label-mono mb-1 text-center text-[9px] text-paper/40">
              Echo time
            </p>
            <div className="grid grid-cols-2 gap-1">
              {ECHO_BEATS.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={echoBeats === n}
                  onClick={() => {
                    setEchoBeats(n);
                    engine?.setEcho(n);
                  }}
                  className={`h-7 rounded-md text-[11px] transition-colors ${echoBeats === n ? "bg-iris/80 text-ink" : "border border-white/[.08] text-paper/55 hover:text-paper"}`}
                >
                  {n === 0.25
                    ? "1/4"
                    : n === 0.5
                      ? "1/2"
                      : n === 0.75
                        ? "3/4"
                        : "1"}
                </button>
              ))}
            </div>
          </div>
          {!simple && (
            <Knob
              label="Echo feedback"
              hint="How many times the echo repeats"
              read={() => (engine?.echoFeedback ?? 0.45) / 0.9}
              write={(v) => engine?.setEcho(null, v * 0.9)}
              color="#9fb4ff"
              format={fmtPct}
            />
          )}
          <div className="mt-auto" />
          <Knob
            label="Master"
            hint="The level of the whole mix"
            read={() => engine?.volume ?? 0.85}
            write={(v) => engine?.setVolume(v)}
            size={46}
            format={fmtPct}
          />
        </div>
        <ChannelStrip
          engine={engine}
          id="b"
          split={!!b?.split}
          simple={simple}
        />
      </div>
    </div>
  );
}

/* ---------- transitions ---------- */

const MATCH_TONE = {
  perfect: { text: "text-mint", dot: "#8ef0c9" },
  good: { text: "text-mint", dot: "#8ef0c9" },
  boost: { text: "text-peach", dot: "#ffc29a" },
  clash: { text: "text-danger", dot: "#ff8a8a" },
  unknown: { text: "text-paper/50", dot: "rgba(244,241,234,.35)" },
} as const;

function TransitionBar({
  engine,
  a,
  b,
  playing,
  lead,
  running,
  style,
  bars,
  keylock,
  onStyle,
  onBars,
  onRun,
}: {
  engine: BlendEngine | null;
  a: Track | null;
  b: Track | null;
  playing: Record<DeckId, boolean>;
  lead: DeckId;
  running: TransitionStyle | null;
  style: TransitionStyle;
  bars: (typeof BARS)[number];
  keylock: boolean;
  onStyle: (s: TransitionStyle) => void;
  onBars: (n: (typeof BARS)[number]) => void;
  onRun: (style: TransitionStyle, bars: number) => void;
}) {
  const [auto, setAuto] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  const whole = !!(a?.full || b?.full);
  // Previews too: a song playing to its end mixes into the other deck, not into silence.
  const both = !!(a && b);
  useEffect(() => {
    engine?.setAutoMix(auto && both ? { style, bars } : null);
  }, [engine, auto, both, style, bars]);
  const [curve, setCurve] = useState<Curve>("smooth");
  const [swap, setSwap] = useState(true);
  const fill = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    if (!fill.current || !engine) return;
    const p = engine.progress ?? 0;
    fill.current.style.transform = `scaleX(${p.toFixed(4)})`;
    const el = status.current;
    if (el) {
      const text = mixStatus(engine, whole);
      if (el.textContent !== text) el.textContent = text;
    }
  });

  const info = TRANSITIONS.find((t) => t.id === style)!;
  const from: DeckId = (running && engine?.mixFrom) || lead;
  const to: DeckId = from === "a" ? "b" : "a";
  const tracks = { a, b };
  const leadTrack = playing.b && !playing.a ? b : a;
  const followTrack = leadTrack === a ? b : a;
  const fit =
    leadTrack?.bpm && followTrack?.bpm
      ? fitOf(leadTrack, followTrack, engine?.tempo ?? leadTrack.bpm, keylock)
      : null;
  const tone = MATCH_TONE[fit?.match.level ?? "unknown"];

  return (
    <div
      id="mix"
      className={`${panel} grid gap-6 p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]`}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="label-mono text-paper/40">Transition</p>
          <p className="text-[11px] text-paper/40">
            {TINT[from].label} → {TINT[to].label}: what each song does, bar by
            bar
          </p>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-7">
          {TRANSITIONS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={style === t.id}
              onClick={() => onStyle(t.id)}
              title={t.what}
              className={`relative h-10 rounded-xl border px-1 text-xs leading-tight transition-colors ${style === t.id ? "border-white/30 bg-white/[.12] text-paper" : "border-white/[.08] text-paper/55 hover:text-paper"}`}
            >
              {t.name}
              {t.id === "vocal" && (
                <span className="absolute -top-1.5 right-1 rounded-full bg-peach px-1 text-[8px] font-semibold uppercase text-ink">
                  best
                </span>
              )}
            </button>
          ))}
        </div>
        <p className="mt-2 min-h-[36px] text-xs leading-[18px] text-paper/55">
          {info.what}
        </p>
        <PlanView
          engine={engine}
          style={style}
          bars={info.bars ? bars : 1}
          from={from}
          split={{ from: !!tracks[from]?.split, to: !!tracks[to]?.split }}
          live={running === style}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div
            className={`w-48 transition-opacity ${info.bars ? "" : "pointer-events-none opacity-30"}`}
          >
            <Seg
              label="Transition length"
              value={bars}
              small
              options={BARS.map((n) => ({ id: n, name: `${n} bars` }))}
              onChange={onBars}
            />
          </div>
          <motion.button
            type="button"
            {...press}
            disabled={!a || !b}
            onClick={() => onRun(style, bars)}
            className={`${btn.primary} relative h-12 flex-1 overflow-hidden text-[15px] disabled:opacity-40`}
          >
            <span
              ref={fill}
              aria-hidden
              className="absolute inset-0 origin-left bg-gradient-to-r from-mint to-orchid opacity-60"
              style={{ transform: "scaleX(0)" }}
            />
            <span className="relative flex items-center gap-2">
              {running ? (
                <Square size={14} fill="currentColor" />
              ) : (
                <WandSparkles size={16} />
              )}
              {running
                ? `Stop the ${TRANSITIONS.find((t) => t.id === running)!.name.toLowerCase()}`
                : `Mix into ${TINT[to].label}`}
            </span>
          </motion.button>
        </div>
        <p
          ref={status}
          className="mt-2 min-h-[16px] text-[11px] text-paper/45"
        />
        <button
          type="button"
          aria-pressed={auto && both}
          disabled={!both}
          onClick={() => setAuto(!auto)}
          title={
            both
              ? "When the song playing gets near its end, mix into the other deck by itself"
              : "Load a song on each deck first"
          }
          className={`mt-2 inline-flex h-8 items-center gap-2 rounded-xl border px-3 text-[11px] transition-colors disabled:opacity-35 ${auto && both ? "border-peach/50 bg-peach/10 text-peach" : "border-white/[.08] text-paper/55 hover:text-paper"}`}
        >
          <span
            className={`size-1.5 rounded-full ${auto && both ? "bg-peach shadow-[0_0_8px_#ffc29a]" : "bg-white/25"}`}
          />
          Auto-mix near the end {auto && both ? "on" : "off"}
          <span className="text-paper/40">
            ·{" "}
            {both
              ? `${info.name.toLowerCase()}, ${info.bars ? `${bars} bars` : "on the downbeat"}`
              : "needs two songs"}
          </span>
        </button>
      </div>

      <div className="min-w-0">
        <p className="label-mono text-paper/40">Crossfader</p>
        <div className="mt-2">
          <Crossfader engine={engine} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="w-56">
            <Seg
              label="Crossfader curve"
              value={curve}
              small
              options={[
                { id: "smooth", name: "Smooth" },
                { id: "linear", name: "Linear" },
                { id: "sharp", name: "Scratch" },
              ]}
              onChange={(c) => {
                setCurve(c);
                engine?.setCurve(c);
              }}
            />
          </div>
          <button
            type="button"
            aria-pressed={swap}
            title="Cuts the quieter side's bass as you cross the middle, so two basslines never stack"
            onClick={() => {
              setSwap(!swap);
              engine?.setBassSwap(!swap);
            }}
            className={`h-8 rounded-xl border px-3 text-[11px] transition-colors ${swap ? "border-mint/40 bg-mint/10 text-mint" : "border-white/[.08] text-paper/50"}`}
          >
            Bass swap {swap ? "on" : "off"}
          </button>
        </div>
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-white/[.06] bg-white/[.02] p-3">
          <span
            className="mt-1.5 size-2 shrink-0 rounded-full"
            style={{ background: tone.dot, boxShadow: `0 0 10px ${tone.dot}` }}
          />
          <div className="min-w-0">
            <p className={`text-sm font-medium ${tone.text}`}>
              {fit ? fit.match.label : "Load both decks to see how they fit"}
            </p>
            {fit && (
              <p className="mt-0.5 text-xs leading-5 text-paper/50">
                {leadTrack?.camelot ?? "?"} with{" "}
                {fit.shifted ? camelotCode(fit.shifted) : "?"} · deck{" "}
                {leadTrack === a ? "B" : "A"} plays at{" "}
                {(fit.rate * 100).toFixed(2)}%
                {keylock
                  ? Math.abs(fit.rate - 1) > 0.0005
                    ? ", its key held by key lock"
                    : ""
                  : Math.abs(fit.semis) >= 0.05
                    ? ` (${fit.semis > 0 ? "+" : ""}${fit.semis.toFixed(1)} semitones)`
                    : ""}
                {fit.match.level === "clash"
                  ? ". Keep the blend short, or lean on the EQ."
                  : "."}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** What a transition is doing, in a line: lining up, then how far through it is. */
function mixStatus(engine: BlendEngine, whole: boolean) {
  const barSec = (4 * 60) / (engine.tempo ?? 120);
  if (engine.transitioning && engine.startsIn > 0.05) {
    const n = Math.ceil(engine.startsIn / barSec - 0.02);
    return `Lining up with the ${whole ? "next phrase" : "downbeat"}: ${n} bar${n > 1 ? "s" : ""} to go. Touch any control to take over.`;
  }
  if (engine.transitioning) {
    const total = engine.bars;
    const n = Math.min(total, Math.floor((engine.progress ?? 0) * total) + 1);
    return total >= 1
      ? `Bar ${n} of ${total}, on the beat. Touch any control to take over.`
      : "On the downbeat…";
  }
  return whole
    ? "Starts on the next 8-bar phrase, the incoming song from its cue (the orange marker)."
    : "Starts on the next downbeat, the incoming song from its cue (the orange marker).";
}

/** What happens when through a transition, for the captions under its drawing. */
function captionsOf(r: Recipe): [number, string][] {
  const at: [number, string][] = [];
  const vol: Record<Recipe["volume"], string> = {
    blend: "new song rises in",
    overlap: "both at full",
    crossfade: "crossfade",
    fadein: "new song fades in",
    fadeout: "old song fades out",
    cut: "",
  };
  const filt: Record<Recipe["filter"], [number, string] | null> = {
    none: null,
    hpOut: [0.45, "high-pass out"],
    lpOut: [0.4, "low-pass out"],
    lpIn: [0, "new song opens up"],
    hpIn: [0, "new song fills in"],
    sweep: [0, "filter sweep"],
  };
  if (vol[r.volume]) at.push([0, vol[r.volume]]);
  if (r.eq === "vocals" && r.volume !== "cut") at.push([0, "new vocals in"]);
  const f = filt[r.filter];
  if (f) at.push(f);
  const sw = swapAt(r);
  if (sw !== null)
    at.push([sw, r.eq === "vocals" ? "drop: bass swap" : "bass swap"]);
  if (r.fx !== "none")
    at.push([
      r.volume === "cut" ? 0.5 : 0.78,
      r.fx === "reverb" ? "reverb out" : "echo out",
    ]);
  if (cutsOut(r)) at.push([1, "cut"]);
  // One label per spot, in order.
  const merged = new Map<number, string>();
  for (const [p, t] of at.sort((x, y) => x[0] - y[0]))
    merged.set(p, merged.has(p) ? `${merged.get(p)} · ${t}` : t);
  return [...merged];
}

/**
 * The transition's lanes, to fine-tune: how the volumes overlap, where the bass
 * changes hands, a filter, an effect on the way out, and beatmatching.
 */
function Lanes({
  style,
  recipe,
  onChange,
  disabled,
}: {
  style: TransitionStyle;
  recipe: Recipe | null;
  onChange: (r: Recipe | null) => void;
  disabled: boolean;
}) {
  const base = RECIPES[style];
  const name = TRANSITIONS.find((t) => t.id === style)!.name;
  if (!recipe || !base)
    return (
      <p className="mt-3 text-[11px] text-paper/40">
        A brake is one move, so it has no lanes to fine-tune.
      </p>
    );
  const custom = !sameRecipe(recipe, base);
  const set = (patch: Partial<Recipe>) => onChange({ ...recipe, ...patch });
  const lane = <K extends keyof typeof LANES>(k: K) => {
    const l = LANES[k];
    return (
      <div
        key={k}
        role="radiogroup"
        aria-label={l.name}
        className="grid grid-cols-[64px_minmax(0,1fr)] items-start gap-2"
      >
        <span className="label-mono pt-1.5 text-[10px] text-paper/45">
          {l.name}
        </span>
        <div className="flex flex-wrap gap-1">
          {l.options.map((o) => {
            const on = recipe[k] === o.id;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={disabled}
                title={o.what}
                onClick={() => set({ [k]: o.id } as Partial<Recipe>)}
                className={`h-7 rounded-md px-2.5 text-[11px] transition-colors disabled:opacity-40 ${on ? "bg-paper/90 text-ink" : "border border-white/[.08] text-paper/60 hover:border-white/20 hover:text-paper"}`}
              >
                {o.name}
              </button>
            );
          })}
        </div>
      </div>
    );
  };
  const what = (["volume", "eq", "filter", "fx"] as const)
    .map(
      (k) =>
        (LANES[k].options as { id: string; what: string }[]).find(
          (o) => o.id === recipe[k],
        )!.what,
    )
    .filter((w) => !/^(No |Both songs keep)/.test(w));
  return (
    <details className="group mt-3 rounded-xl border border-white/[.07] bg-white/[.02] px-3 py-2.5">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-paper/70">
        <ChevronDown
          size={14}
          className="-rotate-90 transition-transform group-open:rotate-0"
        />
        Fine-tune the transition
        <span
          className={`rounded-full px-1.5 py-px text-[9px] font-semibold uppercase ${custom ? "bg-peach text-ink" : "bg-white/[.08] text-paper/50"}`}
        >
          {custom ? "Custom" : name}
        </span>
        {custom && (
          <button
            type="button"
            disabled={disabled}
            onClick={(e) => {
              e.preventDefault();
              onChange(null);
            }}
            className="ml-auto text-[11px] text-paper/50 underline-offset-2 hover:text-paper hover:underline disabled:opacity-40"
          >
            Back to {name.toLowerCase()}
          </button>
        )}
      </summary>
      <div className="mt-3 grid gap-2">
        {lane("volume")}
        {lane("eq")}
        {lane("filter")}
        {lane("fx")}
        <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2">
          <span className="label-mono text-[10px] text-paper/45">Beats</span>
          <label className="flex items-center gap-2 text-[11px] text-paper/60">
            <input
              type="checkbox"
              checked={recipe.beatmatch}
              disabled={disabled}
              onChange={(e) => set({ beatmatch: e.target.checked })}
              className="accent-mint"
            />
            Beatmatch: the new song plays at the old one's tempo, its kicks on
            the old one's kicks
          </label>
        </div>
        {!recipe.beatmatch && recipe.volume !== "cut" && (
          <p className="text-[11px] text-peach/80">
            Without beatmatching, two songs playing together drift apart. It
            works best with a cut.
          </p>
        )}
        <p className="text-[11px] leading-snug text-paper/40">
          {what.join(" ")}
        </p>
      </div>
    </details>
  );
}

/**
 * A transition drawn before it runs: for each song, how much of its vocals, its low end
 * and its highs are heard, bar by bar (brighter is louder), and a playhead while it runs.
 */
function PlanView({
  engine,
  style,
  recipe = RECIPES[style],
  bars,
  from,
  split,
  live,
}: {
  engine: BlendEngine | null;
  style: TransitionStyle;
  recipe?: Recipe | null;
  bars: number;
  from: DeckId;
  split: { from: boolean; to: boolean };
  live: boolean;
}) {
  const key = recipe
    ? `${recipe.volume}|${recipe.eq}|${recipe.filter}|${recipe.fx}`
    : "";
  const captions: [number, string][] = recipe
    ? captionsOf(recipe)
    : [[0, "the record slows to a stop"]];
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const to: DeckId = from === "a" ? "b" : "a";
  const rows = [
    { deck: from, key: "vocals", name: split.from ? "Vocals" : "Vocals, mids" },
    { deck: from, key: "low", name: "Bass, kick" },
    { deck: from, key: "high", name: "Highs" },
    { deck: to, key: "vocals", name: split.to ? "Vocals" : "Vocals, mids" },
    { deck: to, key: "low", name: "Bass, kick" },
    { deck: to, key: "high", name: "Highs" },
  ] as const;

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const draw = () => {
      const dpr = devicePixelRatio;
      const w = Math.round(el.clientWidth * dpr);
      const h = Math.round(el.clientHeight * dpr);
      if (!w || !h) return;
      [el.width, el.height] = [w, h];
      const g = el.getContext("2d")!;
      g.clearRect(0, 0, w, h);
      const cols = 96;
      const rowH = h / rows.length;
      const gap = dpr * 3;
      for (let i = 0; i < cols; i++) {
        const p = (i + 0.5) / cols;
        const lv = levelsAt(style, p, split, bars, recipe);
        rows.forEach((r, k) => {
          const side = r.deck === from ? lv.out : lv.inn;
          const v = Math.min(1, side[r.key]);
          g.globalAlpha = 0.06 + 0.9 * v;
          g.fillStyle = TINT[r.deck].hex;
          const y = k * rowH + (k >= 3 ? gap : 0);
          g.fillRect(
            (i / cols) * w,
            y + 1.5 * dpr,
            w / cols - dpr * 0.6,
            rowH - 3 * dpr - (k >= 3 ? gap / 3 : 0),
          );
        });
      }
      g.globalAlpha = 1;
      // Bar lines (every bar up to 16, every 4 above), phrases brighter.
      const step = bars > 16 ? 4 : 1;
      for (let n = step; n < bars; n += step) {
        g.fillStyle =
          n % 8 === 0 ? "rgba(255,255,255,.35)" : "rgba(255,255,255,.1)";
        g.fillRect((n / bars) * w, 0, dpr, h);
      }
      // The moments that land on a downbeat: the bass swap, and the cut.
      const mark = (p: number, color: string) => {
        g.fillStyle = color;
        g.fillRect(Math.min(w - 2 * dpr, p * w), 0, 2 * dpr, h);
      };
      const sw = recipe ? swapAt(recipe) : null;
      if (sw !== null) mark(sw, "rgba(125,240,200,.85)");
      if (recipe && cutsOut(recipe)) mark(1, "rgba(255,170,130,.85)");
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, key, bars, from, split.from, split.to]);

  useFrame(() => {
    if (!head.current) return;
    const p = live && engine ? (engine.progress ?? 0) : null;
    head.current.style.opacity = p === null ? "0" : "1";
    if (p !== null) head.current.style.left = `${(p * 100).toFixed(2)}%`;
  });

  return (
    <div className="mt-2 grid grid-cols-[86px_minmax(0,1fr)] gap-x-2">
      <div
        className="grid grid-rows-6 text-right text-[10px] leading-none text-paper/45"
        style={{ height: 126 }}
      >
        {rows.map((r, k) => (
          <span
            key={k}
            className={`flex items-center justify-end gap-1 ${k === 3 ? "mt-[3px]" : ""}`}
          >
            {k % 3 === 0 && (
              <span className={`label-mono mr-auto ${TINT[r.deck].text}`}>
                {TINT[r.deck].label} {r.deck === from ? "out" : "in"}
              </span>
            )}
            {r.name}
          </span>
        ))}
      </div>
      <div className="relative" style={{ height: 126 }}>
        <canvas
          ref={canvas}
          className="absolute inset-0 size-full rounded-md"
          aria-label={`How ${TRANSITIONS.find((t) => t.id === style)!.name.toLowerCase()} hands deck ${TINT[from].label} over to deck ${TINT[to].label}`}
          role="img"
        />
        <span
          ref={head}
          aria-hidden
          className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-paper opacity-0 shadow-[0_0_10px_rgba(255,255,255,.9)]"
        />
      </div>
      <span />
      <div className="relative mt-1 h-8 text-[10px] text-paper/40">
        {captions.map(([at, text], i) => (
          <span
            key={text}
            className="absolute whitespace-nowrap"
            style={{
              left: `${at * 100}%`,
              top: i % 2 ? 14 : 0,
              transform: at > 0.85 ? "translateX(-100%)" : undefined,
            }}
          >
            {at > 0.85 ? `${text} ◂` : `▸ ${text}`}
          </span>
        ))}
        <span className="absolute right-0 top-8 text-paper/30">
          {bars > 1 ? `${bars} bars` : "on the downbeat"}
        </span>
      </div>
    </div>
  );
}

/* ---------- a deck ---------- */

function Deck({
  id,
  ui,
  engine,
  playing,
  keylock,
  split,
  canSplit,
  onSplit,
  onSeek,
  onPick,
  onFile,
  onIdea,
  onToggle,
  onClear,
  onSuggest,
}: {
  id: DeckId;
  ui: DeckUi;
  engine: BlendEngine | null;
  playing: boolean;
  keylock: boolean;
  split: SplitUi;
  canSplit: boolean;
  onSplit: () => void;
  onSeek: () => void;
  onSuggest: () => void;
  onPick: (s: SongHit) => void;
  onFile: (f: File) => void;
  onIdea: (q: string) => void;
  onToggle: () => void;
  onClear: () => void;
}) {
  const tint = TINT[id];
  const platter = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const pitch = useRef<HTMLSpanElement>(null);
  const rolls = useRef<(HTMLButtonElement | null)[]>([]);
  const motionState = useRef({ angle: 0, speed: 0 });
  const clock = useRef<HTMLSpanElement>(null);
  const splitText = useRef<HTMLSpanElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const tr = ui.status === "ready" ? ui.track : null;
  const song = ui.status === "empty" ? null : ui.song;

  useFrame((dt) => {
    const d = engine?.decks[id];
    const m = motionState.current;
    const t = engine?.ctx.currentTime ?? 0;
    const on = !!d?.playing;
    // 33⅓ rpm at the song's own speed; spins up, down and through a brake like a real platter.
    m.speed = approach(m.speed, 200 * (d?.speedAt(t) ?? 0), dt, on ? 120 : 700);
    m.angle = (m.angle + (m.speed * dt) / 1000) % 360;
    if (platter.current)
      platter.current.style.rotate = `${m.angle.toFixed(2)}deg`;
    const phase = on && d ? (d.barPhase(t) * 4) % 1 : 1;
    const pulse = on ? Math.exp(-phase * 6) : 0;
    if (ring.current) {
      ring.current.style.opacity = (0.12 + 0.8 * pulse).toFixed(3);
      ring.current.style.transform = `scale(${(1 + 0.035 * pulse).toFixed(4)})`;
    }
    if (pitch.current) {
      const pct = on && d ? (d.rate - 1) * 100 : 0;
      pitch.current.textContent = `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(2)}%`;
    }
    // The clock: where it is, and how long until it ends (a preview, on its last bar).
    if (clock.current && tr) {
      const p = d?.playing ? d.pos(t) : tr.cue;
      const end = tr.full ? tr.end : tr.loopEnd;
      const text = `${fmtTime(p)} · −${fmtTime(Math.max(0, end - p) / (d?.playing ? d.rate : 1))}`;
      if (clock.current.textContent !== text) clock.current.textContent = text;
    }
    if (splitText.current && split.status === "running") {
      const left = Math.max(
        1,
        Math.round(split.estimate - (Date.now() - split.started) / 1000),
      );
      const text = `Splitting vocals… ~${left} s`;
      if (splitText.current.textContent !== text)
        splitText.current.textContent = text;
    }
    rolls.current.forEach((el, i) => {
      const on = d?.roll === [1, 2, 4][i];
      if (el && el.dataset.on !== String(on)) {
        el.dataset.on = String(on);
        el.setAttribute("aria-pressed", String(on));
      }
    });
  });

  const small =
    "h-8 rounded-lg border border-white/[.08] bg-white/[.03] px-2 text-[11px] text-paper/70 transition-colors hover:bg-white/[.08] hover:text-paper disabled:opacity-30";

  return (
    <div
      className={`${panel} relative p-5 transition-shadow ${over ? "shadow-[0_0_0_2px_var(--tint),0_0_40px_var(--tint)]" : ""}`}
      style={{ ["--tint" as string]: `${tint.hex}88` }}
      onDragOver={(e) => {
        if (![...e.dataTransfer.items].some((i) => i.kind === "file")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = [...e.dataTransfer.files].find(
          (x) =>
            x.type.startsWith("audio/") ||
            /\.(mp3|m4a|aac|wav|flac|ogg|opus|aiff?)$/i.test(x.name),
        );
        if (f) onFile(f);
      }}
    >
      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-3xl bg-black/70 backdrop-blur-sm">
          <p className="flex items-center gap-2 text-sm text-paper">
            <FileAudio size={18} className={tint.text} /> Drop to load the whole
            song on deck {tint.label}
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <span className="flex items-center gap-2">
          <span className={`label-mono ${tint.text}`}>Deck {tint.label}</span>
          {tr &&
            (playing ? (
              <span className="label-mono inline-flex items-center gap-1 rounded-full bg-[#ff5a5a]/15 px-2 py-0.5 text-[9px] text-[#ff8a8a]">
                <span className="size-1.5 animate-pulse rounded-full bg-[#ff5a5a]" />
                On air
              </span>
            ) : (
              <span className="label-mono rounded-full bg-white/[.06] px-2 py-0.5 text-[9px] text-paper/50">
                Cued
              </span>
            ))}
        </span>
        <span className="flex flex-wrap items-center justify-end gap-2">
          <span
            className="label-mono inline-flex items-center gap-1 text-paper/40"
            title={
              keylock
                ? "Speed change to match the other deck. Key lock holds the pitch."
                : "Speed change to match the other deck. Without key lock the pitch moves with it."
            }
          >
            Tempo
            {keylock && <Lock size={9} className="text-paper/40" />}
          </span>
          <span
            ref={pitch}
            className="font-mono text-xs tabular-nums text-paper/70"
          >
            +0.00%
          </span>
          {tr && (
            <button
              type="button"
              onClick={onSuggest}
              className="ml-1 inline-flex h-7 items-center gap-1 rounded-full border border-white/[.1] bg-white/[.04] px-2.5 text-[11px] text-paper/75 transition-colors hover:border-white/25 hover:text-paper"
            >
              <Lightbulb size={12} className="text-peach" /> Suggest a match
            </button>
          )}
          {song && (
            <button
              type="button"
              onClick={onClear}
              aria-label={`Clear deck ${tint.label}`}
              className="ml-1 grid size-7 place-items-center rounded-full text-paper/40 transition-colors hover:bg-white/[.06] hover:text-paper"
            >
              <X size={14} />
            </button>
          )}
        </span>
      </div>

      {/* The turntable: a platter with strobe dots, the cover as its label, and a tonearm that drops on play. */}
      <div className="relative mx-auto mt-4 aspect-square w-full max-w-[250px]">
        <div
          ref={ring}
          aria-hidden
          className="absolute -inset-1.5 rounded-full opacity-10"
          style={{
            boxShadow: `0 0 0 2px ${tint.hex}, 0 0 40px 6px ${tint.hex}55`,
          }}
        />
        <div className="absolute inset-0 rounded-full bg-gradient-to-b from-[#2a2a31] to-[#0d0d10] p-[3%] shadow-[0_25px_60px_-15px_rgba(0,0,0,.9),inset_0_1px_0_rgba(255,255,255,.08)]">
          <div
            ref={platter}
            data-deck-cover={id}
            className="relative size-full overflow-hidden rounded-full bg-[radial-gradient(circle,#1b1b20_0,#0a0a0c_60%,#050506_100%)]"
          >
            <div
              aria-hidden
              className="absolute inset-0 rounded-full bg-[repeating-radial-gradient(circle,rgba(255,255,255,.035)_0_1px,transparent_1px_3px)]"
            />
            <div
              aria-hidden
              className="absolute inset-0 rounded-full bg-[conic-gradient(from_200deg,transparent_0deg,rgba(255,255,255,.07)_30deg,transparent_70deg,transparent_180deg,rgba(255,255,255,.05)_210deg,transparent_250deg)]"
            />
            {Array.from({ length: 36 }, (_, i) => (
              <span
                key={i}
                aria-hidden
                className="absolute left-1/2 top-[2.5%] size-[1.6%] -translate-x-1/2 rounded-full bg-white/25"
                style={{
                  transform: `rotate(${i * 10}deg)`,
                  transformOrigin: "50% 2969%",
                }}
              />
            ))}
            <div className="absolute inset-[30%] overflow-hidden rounded-full ring-2 ring-black/60">
              {song?.artwork ? (
                <img
                  src={song.artwork}
                  alt=""
                  className="size-full object-cover"
                />
              ) : (
                <div
                  className="size-full"
                  style={{
                    background: `radial-gradient(circle, ${tint.hex}55, ${tint.hex}11)`,
                  }}
                />
              )}
            </div>
            <div
              aria-hidden
              className="absolute left-1/2 top-1/2 size-[4%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-b from-zinc-200 to-zinc-500"
            />
          </div>
        </div>
        <Tonearm on={playing} side={id} />
      </div>

      <div className="mt-4 min-h-[48px] text-center">
        {song ? (
          <>
            <p className="truncate text-lg font-medium tracking-[-.02em]">
              {song.title}
            </p>
            <p className="truncate text-sm text-paper/50">{song.artist}</p>
          </>
        ) : (
          <p className="pt-3 text-sm text-paper/35">
            No record on deck {tint.label}
          </p>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs">
        {ui.status === "loading" && (
          <span className="inline-flex items-center gap-1.5 text-paper/50">
            <LoaderCircle size={13} className="animate-spin" />{" "}
            {ui.song.preview
              ? "Mapping the beat grid…"
              : "Decoding the song, mapping its beat grid and phrases…"}
          </span>
        )}
        {ui.status === "error" && (
          <span className="inline-flex items-center gap-1.5 text-danger">
            <CircleAlert size={13} /> {ui.error}
          </span>
        )}
        {tr && (
          <>
            <span
              className="rounded-md border border-white/[.08] bg-white/[.04] px-2 py-1 font-mono tabular-nums"
              title={
                tr.grid >= 0.4
                  ? "Beat grid measured from the preview's kicks"
                  : "Loose beat: this preview has no clear kick, so the lock may wander"
              }
            >
              {tr.bpm ? `${tr.bpm.toFixed(2)} BPM` : "Tempo ?"}
              <span
                className={`ml-1 ${tr.grid >= 0.4 ? "text-mint" : "text-peach"}`}
              >
                ●
              </span>
            </span>
            {tr.grid < 0.4 && <span className="text-peach">Loose beat</span>}
            {tr.full && (
              <span className="rounded-md border border-white/[.08] bg-white/[.04] px-2 py-1 text-paper/60">
                Whole song
              </span>
            )}
            {tr.camelot && (
              <span
                className={`rounded-md border border-white/[.08] bg-white/[.04] px-2 py-1 font-mono ${tint.text}`}
              >
                {tr.camelot}{" "}
                <span className="font-sans text-paper/60">{tr.key}</span>
              </span>
            )}
            {split.status === "running" ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-200/20 bg-amber-200/[.06] px-2 py-1 text-amber-100/80">
                <LoaderCircle size={12} className="animate-spin" />
                <span ref={splitText}>Splitting vocals…</span>
              </span>
            ) : split.status === "done" ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-200/25 bg-amber-200/10 px-2 py-1 text-amber-100"
                title="Vocals and instrumental play as two channels: see the Vocals and Inst knobs on the mixer"
              >
                <MicVocal size={12} /> Vocals split
                {split.clip ? ` (first ${split.clip} s)` : ""}
              </span>
            ) : canSplit ? (
              <button
                type="button"
                onClick={onSplit}
                title="Separate the vocals from the rest, so a vocal blend can bring this singer in over the other song's beat. Uses one stem separation on your plan."
                className="inline-flex items-center gap-1.5 rounded-md border border-white/[.1] bg-white/[.04] px-2 py-1 text-paper/75 transition-colors hover:border-amber-200/40 hover:text-amber-100"
              >
                <MicVocal size={12} /> Split vocals
              </button>
            ) : (
              <Link
                to="/sign-in"
                className="inline-flex items-center gap-1.5 rounded-md border border-white/[.08] px-2 py-1 text-paper/50 hover:text-paper"
              >
                <MicVocal size={12} /> Sign in to split vocals
              </Link>
            )}
          </>
        )}
      </div>
      {split.status === "error" && (
        <p className="mt-2 flex items-start justify-center gap-1.5 text-center text-xs text-danger">
          <CircleAlert size={13} className="mt-px shrink-0" /> {split.error}
        </p>
      )}

      {tr && (
        <div className="mt-3">
          <Overview id={id} engine={engine} track={tr} onSeek={onSeek} />
          <div className="mt-1 flex items-center justify-between text-[10px] text-paper/40">
            <span ref={clock} className="font-mono tabular-nums">
              0:00
            </span>
            <span>
              {playing
                ? "Click to jump (stays in time)"
                : "Click to set where it comes in"}
            </span>
          </div>
        </div>
      )}

      {/* Transport: play, sync, nudge, beat jump, loop rolls. */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <motion.button
          type="button"
          {...press}
          disabled={!tr}
          onClick={onToggle}
          aria-label={`${playing ? "Stop" : "Play"} deck ${tint.label}`}
          className="grid size-12 shrink-0 place-items-center rounded-full text-ink transition-[opacity,box-shadow] disabled:opacity-30"
          style={{
            background: playing ? tint.hex : "#f4f1ea",
            boxShadow: playing ? `0 0 24px ${tint.hex}88` : undefined,
          }}
        >
          {playing ? (
            <Square size={15} fill="currentColor" />
          ) : (
            <Play size={17} fill="currentColor" className="translate-x-px" />
          )}
        </motion.button>
        <button
          type="button"
          disabled={!playing}
          onClick={() => engine?.resync(id)}
          className={small}
          aria-label={`Sync deck ${tint.label} to the other deck`}
        >
          Sync
        </button>
        <span className="flex">
          <button
            type="button"
            disabled={!playing}
            onClick={() => engine?.nudge(id, -10)}
            className={`${small} rounded-r-none px-1.5`}
            aria-label={`Nudge deck ${tint.label} back 10 ms`}
            title="Nudge back 10 ms (and keep it)"
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            disabled={!playing}
            onClick={() => engine?.nudge(id, 10)}
            className={`${small} -ml-px rounded-l-none px-1.5`}
            aria-label={`Nudge deck ${tint.label} ahead 10 ms`}
            title="Nudge ahead 10 ms (and keep it)"
          >
            <ChevronRight size={13} />
          </button>
        </span>
        <button
          type="button"
          disabled={!playing}
          onClick={() => engine?.beatJump(id, -1)}
          className={small}
          aria-label={`Deck ${tint.label} back one bar`}
        >
          <ChevronsLeft size={14} />
        </button>
        <button
          type="button"
          disabled={!playing}
          onClick={() => engine?.beatJump(id, 1)}
          className={small}
          aria-label={`Deck ${tint.label} forward one bar`}
        >
          <ChevronsRight size={14} />
        </button>
        <span className="ml-auto flex items-center gap-2">
          <span className="label-mono text-[9px] text-paper/40">Loop</span>
          {[1, 2, 4].map((n, i) => (
            <button
              key={n}
              ref={(el) => {
                rolls.current[i] = el;
              }}
              type="button"
              disabled={!playing}
              data-on="false"
              aria-pressed="false"
              aria-label={`Loop ${n} bar${n > 1 ? "s" : ""} on deck ${tint.label}`}
              onClick={() =>
                engine &&
                engine.loopRoll(id, engine.decks[id].roll === n ? null : n)
              }
              className={`${small} w-8 px-0 data-[on=true]:border-transparent data-[on=true]:bg-[var(--tint)] data-[on=true]:text-ink`}
              style={{ ["--tint" as string]: tint.hex }}
            >
              <span className="relative">{n}</span>
            </button>
          ))}
        </span>
      </div>
      <div className="mt-3 flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <DeckSearch id={id} onPick={onPick} />
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="audio/*,.mp3,.m4a,.wav,.flac,.aiff,.ogg"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          title="Load a whole song from your computer (or drop it on the deck)"
          aria-label={`Load a song file on deck ${tint.label}`}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-white/[.08] bg-black/20 px-3 text-xs text-paper/70 transition-colors hover:border-white/25 hover:text-paper"
        >
          <Upload size={14} /> File
        </button>
      </div>
      {!song && (
        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
          {IDEAS.slice(id === "a" ? 0 : 2, id === "a" ? 2 : 4).map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => onIdea(q)}
              className="rounded-lg border border-white/[.08] bg-white/[.02] px-2.5 py-1 text-xs text-paper/60 transition-colors hover:border-white/20 hover:text-paper"
            >
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- the scrolling waveforms ---------- */

/** Both decks' waveforms scrolling past one playhead, at the same scale in beats. */
function Scope({
  engine,
  a,
  b,
}: {
  engine: BlendEngine | null;
  a: Track | null;
  b: Track | null;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/[.08] bg-black/45 backdrop-blur-xl">
      <Strip id="a" engine={engine} track={a} />
      <div className="h-px bg-white/[.06]" />
      <Strip id="b" engine={engine} track={b} />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-paper shadow-[0_0_14px_rgba(255,255,255,.9)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-black/70 to-transparent"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-black/70 to-transparent"
      />
    </div>
  );
}

/** One deck's waveform around its playhead, drawn each frame from the track's peaks (any length). */
function Strip({
  id,
  engine,
  track,
}: {
  id: DeckId;
  engine: BlendEngine | null;
  track: Track | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tint = TINT[id];

  useFrame(() => {
    const el = canvas.current;
    if (!el || !track) return;
    const dpr = devicePixelRatio;
    const w = Math.round(el.clientWidth * dpr);
    const h = Math.round(el.clientHeight * dpr);
    if (!w || !h) return;
    if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
    const g = el.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    const d = engine?.decks[id];
    const t = engine?.ctx.currentTime ?? 0;
    const pos = d?.playing ? d.pos(t) : track.cue;
    const bpm = d?.playing ? d.bpm : (track.bpm ?? 120);
    const span = (SCOPE_BEATS * 60) / bpm; // seconds of this track across the strip
    const left = pos - span / 2;
    const X = (sec: number) => ((sec - left) / span) * w;
    const { mix, vocals, rate } = track.peaks;
    const colW = 3 * dpr;
    const cols = Math.ceil(w / colW);
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, tint.hex);
    grad.addColorStop(0.5, "#ffffff");
    grad.addColorStop(1, tint.hex);
    const peak = (arr: Float32Array, a: number, b: number) => {
      let m = 0;
      for (
        let k = Math.max(0, Math.floor(a * rate));
        k <= Math.min(arr.length - 1, Math.ceil(b * rate));
        k++
      )
        m = Math.max(m, arr[k]);
      return m;
    };
    for (let i = 0; i < cols; i++) {
      const a = left + (i / cols) * span;
      const b = left + ((i + 1) / cols) * span;
      if (b < 0 || a > track.buffer.duration) continue;
      const inLoop = track.full || (a >= track.loopStart && a < track.loopEnd);
      const v = Math.max(0.02, peak(mix, a, b) ** 0.8) * h * 0.44;
      g.globalAlpha = inLoop ? (a < pos ? 0.55 : 0.92) : 0.22;
      g.fillStyle = grad;
      g.fillRect(i * colW, h / 2 - v, colW - dpr, v * 2);
      if (vocals) {
        // The singer, in gold, over the rest.
        const vv = peak(vocals, a, b) ** 0.8 * h * 0.44;
        g.globalAlpha = inLoop ? 0.85 : 0.25;
        g.fillStyle = "#ffe28a";
        g.fillRect(i * colW + dpr * 0.5, h / 2 - vv, colW - 2 * dpr, vv * 2);
      }
    }
    g.globalAlpha = 1;
    if (track.bpm) {
      // Beats faint, bars bright, phrases (whole songs) in the deck's colour.
      const beat = 60 / track.bpm;
      const first = Math.ceil((left - track.beat0) / beat);
      for (let n = first; ; n++) {
        const tb = track.beat0 + n * beat;
        if (tb > left + span) break;
        const bar = ((n % 4) + 4) % 4 === 0;
        const k = (tb - track.phrase0) / (beat * 32);
        const phrase = track.full && bar && Math.abs(k - Math.round(k)) < 0.01;
        g.fillStyle = phrase
          ? tint.hex
          : bar
            ? "rgba(255,255,255,.5)"
            : "rgba(255,255,255,.13)";
        g.fillRect(X(tb), 0, (phrase ? 2 : bar ? 1.5 : 1) * dpr, h);
      }
    }
    // The cue: where the song comes in.
    const cx = X(track.cue);
    if (cx > -10 && cx < w + 10) {
      g.fillStyle = "#ffc29a";
      g.fillRect(cx - dpr, 0, 2 * dpr, h);
      g.beginPath();
      g.moveTo(cx - 5 * dpr, 0);
      g.lineTo(cx + 5 * dpr, 0);
      g.lineTo(cx, 7 * dpr);
      g.fill();
    }
  });

  return (
    <div className="relative h-16 sm:h-20">
      {track ? (
        <canvas ref={canvas} className="size-full" />
      ) : (
        <div className="grid size-full place-items-center text-xs text-paper/30">
          Deck {tint.label} is empty
        </div>
      )}
      <span className={`label-mono absolute left-3 top-2 ${tint.text}`}>
        {tint.label}
        {track?.bpm ? (
          <span className="ml-2 text-paper/50">{track.bpm.toFixed(2)}</span>
        ) : null}
        {track?.split ? (
          <span className="ml-2 text-[#ffe28a]/80">vocals</span>
        ) : null}
      </span>
    </div>
  );
}

/**
 * The whole track at a glance: its waveform (vocals in gold once split), where it is,
 * and its cue. Clicking sets the cue on a stopped deck, or jumps a playing one there.
 */
function Overview({
  id,
  engine,
  track,
  onSeek,
}: {
  id: DeckId;
  engine: BlendEngine | null;
  track: Track;
  onSeek: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const cue = useRef<HTMLSpanElement>(null);
  const played = useRef<HTMLSpanElement>(null);
  const drawn = useRef<string>("");
  const tint = TINT[id];
  const dur = track.buffer.duration;

  useFrame(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = devicePixelRatio;
    const w = Math.round(el.clientWidth * dpr);
    const h = Math.round(el.clientHeight * dpr);
    const key = `${w}x${h}|${track.peaks.vocals ? 1 : 0}|${track.beat0.toFixed(3)}`;
    if (w && h && drawn.current !== key) {
      drawn.current = key;
      [el.width, el.height] = [w, h];
      const g = el.getContext("2d")!;
      const { mix, vocals } = track.peaks;
      const n = mix.length;
      for (let x = 0; x < w; x += dpr * 2) {
        const a = Math.floor((x / w) * n);
        const b = Math.max(a + 1, Math.floor(((x + dpr * 2) / w) * n));
        let m = 0;
        let v = 0;
        for (let k = a; k < b && k < n; k++) {
          m = Math.max(m, mix[k]);
          if (vocals) v = Math.max(v, vocals[k]);
        }
        const hm = Math.max(0.03, m ** 0.8) * h * 0.46;
        g.fillStyle = tint.hex;
        g.globalAlpha = 0.65;
        g.fillRect(x, h / 2 - hm, dpr * 1.4, hm * 2);
        if (vocals && v > 0.04) {
          const hv = v ** 0.8 * h * 0.46;
          g.globalAlpha = 0.9;
          g.fillStyle = "#ffe28a";
          g.fillRect(x, h / 2 - hv, dpr * 1.4, hv * 2);
        }
      }
      g.globalAlpha = 1;
      if (track.full && track.bpm) {
        // Phrase lines: where sections change.
        const phrase = (32 * 60) / track.bpm;
        g.fillStyle = "rgba(255,255,255,.14)";
        for (
          let t = track.phrase0 - Math.floor(track.phrase0 / phrase) * phrase;
          t < dur;
          t += phrase
        )
          g.fillRect((t / dur) * w, 0, dpr, h);
      }
    }
    const d = engine?.decks[id];
    const p = d?.playing ? d.pos(engine!.ctx.currentTime) : track.cue;
    const pct = `${((p / dur) * 100).toFixed(3)}%`;
    if (head.current) head.current.style.left = pct;
    if (played.current) played.current.style.width = pct;
    if (cue.current)
      cue.current.style.left = `${((track.cue / dur) * 100).toFixed(3)}%`;
  });

  const click = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    engine?.seek(id, ((e.clientX - r.left) / r.width) * dur);
    onSeek();
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={`Deck ${tint.label} position and cue`}
      aria-valuemin={0}
      aria-valuemax={Math.round(dur)}
      aria-valuenow={Math.round(track.cue)}
      onPointerDown={click}
      onKeyDown={(e) => {
        if (!engine || !track.bpm) return;
        const bar = (4 * 60) / track.bpm;
        const by = (e.shiftKey ? 8 : 1) * bar;
        if (e.key === "ArrowRight") engine.seek(id, track.cue + by);
        else if (e.key === "ArrowLeft") engine.seek(id, track.cue - by);
        else return;
        e.preventDefault();
        onSeek();
      }}
      className="relative h-9 cursor-pointer overflow-hidden rounded-lg bg-black/30 ring-1 ring-white/[.06] outline-none focus-visible:ring-white/40"
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      <span
        ref={played}
        aria-hidden
        className="absolute inset-y-0 left-0 bg-black/45"
        style={{ width: 0 }}
      />
      <span
        ref={cue}
        aria-hidden
        className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-peach shadow-[0_0_8px_#ffc29a]"
        style={{ left: 0 }}
      >
        <span className="absolute -left-[3px] top-0 size-0 border-x-[4px] border-t-[5px] border-x-transparent border-t-peach" />
      </span>
      <span
        ref={head}
        aria-hidden
        className="absolute inset-y-0 w-px -translate-x-1/2 bg-paper shadow-[0_0_6px_rgba(255,255,255,.9)]"
        style={{ left: 0 }}
      />
    </div>
  );
}

/** The arm: parked off the record when stopped, swung onto it when the deck plays. */
function Tonearm({ on, side }: { on: boolean; side: DeckId }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute top-[2%] ${side === "a" ? "right-[-4%]" : "right-[-4%]"} h-[72%] w-[22%]`}
    >
      <div className="absolute right-[18%] top-0 size-[38%] rounded-full bg-gradient-to-b from-zinc-300 to-zinc-600 shadow-[0_4px_12px_rgba(0,0,0,.6)]" />
      <div
        className="absolute right-[34%] top-[8%] h-full w-[7%] origin-top rounded-full bg-gradient-to-b from-zinc-200 to-zinc-500 shadow-[2px_6px_10px_rgba(0,0,0,.5)] transition-transform duration-[900ms] ease-[cubic-bezier(.22,1,.36,1)]"
        style={{ transform: `rotate(${on ? 24 : 6}deg)` }}
      >
        <div className="absolute -bottom-[2%] left-1/2 h-[12%] w-[260%] -translate-x-1/2 rounded-sm bg-gradient-to-b from-zinc-300 to-zinc-700" />
      </div>
    </div>
  );
}

function DeckSearch({
  id,
  onPick,
  placeholder,
}: {
  id: DeckId;
  onPick: (s: SongHit) => void;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SongHit[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    let alive = true;
    const t = setTimeout(() => {
      searchSongs(term)
        .then((s) => alive && setHits(s.filter((x) => x.preview).slice(0, 6)))
        .catch(() => alive && setHits([]));
    }, 280);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);
  const shown = open && q.trim().length >= 2 && hits;
  return (
    <div className="relative mt-4">
      <Search
        size={15}
        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-paper/40"
      />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder ?? `Song for deck ${TINT[id].label}`}
        aria-label={`Search a song for deck ${TINT[id].label}`}
        className="h-11 w-full rounded-xl border border-white/[.08] bg-black/20 pl-10 pr-3 text-sm text-paper outline-none transition-colors placeholder:text-paper/35 focus:border-white/25"
      />
      <AnimatePresence>
        {shown && (
          <motion.ul
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="liquid absolute inset-x-0 top-12 z-30 max-h-80 overflow-auto rounded-xl p-1"
          >
            {hits.length === 0 && (
              <li className="px-3 py-2.5 text-sm text-paper/45">
                No songs with a preview.
              </li>
            )}
            {hits.map((s) => (
              <li key={`${s.artist}|${s.title}|${s.preview}`}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onPick(s);
                    setQ("");
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/[.07]"
                >
                  {s.artwork ? (
                    <img
                      src={s.artwork}
                      alt=""
                      className="size-9 rounded-md object-cover"
                    />
                  ) : (
                    <span className="size-9 rounded-md bg-white/[.06]" />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-paper">
                      {s.title}
                    </span>
                    <span className="block truncate text-xs text-paper/45">
                      {s.artist}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The crossfader: drag it, or use the arrow keys. Follows an automatic blend. */
function Crossfader({ engine }: { engine: BlendEngine | null }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const fillA = useRef<HTMLDivElement>(null);
  const fillB = useRef<HTMLDivElement>(null);
  const shown = useRef(0);
  useFrame((dt) => {
    const x = engine?.x ?? 0;
    shown.current = approach(shown.current, x, dt, 35);
    const v = shown.current;
    if (knob.current) knob.current.style.left = `${(v * 100).toFixed(3)}%`;
    if (fillA.current)
      fillA.current.style.opacity = Math.cos((v * Math.PI) / 2).toFixed(3);
    if (fillB.current)
      fillB.current.style.opacity = Math.sin((v * Math.PI) / 2).toFixed(3);
    trackRef.current?.setAttribute(
      "aria-valuenow",
      String(Math.round(x * 100)),
    );
  });
  const set = (clientX: number) => {
    const el = trackRef.current;
    if (!el || !engine) return;
    const r = el.getBoundingClientRect();
    engine.moveX((clientX - r.left) / r.width);
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    set(e.clientX);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!engine) return;
    const step = e.shiftKey ? 0.2 : 0.05;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown")
      engine.moveX(engine.x - step);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp")
      engine.moveX(engine.x + step);
    else if (e.key === "Home") engine.moveX(0);
    else if (e.key === "End") engine.moveX(1);
    else return;
    e.preventDefault();
  };
  return (
    <div className="flex items-center gap-4">
      <span className={`label-mono ${TINT.a.text}`}>A</span>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Crossfader"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={0}
        onPointerDown={down}
        onPointerMove={(e) => e.buttons === 1 && set(e.clientX)}
        onKeyDown={key}
        className="relative h-12 flex-1 cursor-pointer touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-white/30 rounded-xl"
      >
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/[.07]">
          <div
            ref={fillA}
            className="absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-mint/70 to-transparent"
          />
          <div
            ref={fillB}
            className="absolute inset-y-0 right-0 w-1/2 bg-gradient-to-l from-orchid/70 to-transparent opacity-0"
          />
        </div>
        <div
          aria-hidden
          className="absolute left-1/2 top-1/2 h-4 w-px -translate-y-1/2 bg-white/25"
        />
        <div
          ref={knob}
          aria-hidden
          className="absolute top-1/2 h-10 w-6 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-white/30 bg-gradient-to-b from-white/90 to-white/60 shadow-[0_6px_20px_rgba(0,0,0,.5)]"
          style={{ left: "0%" }}
        >
          <span className="absolute inset-x-1.5 top-1/2 h-px -translate-y-1/2 bg-ink/40" />
        </div>
      </div>
      <span className={`label-mono ${TINT.b.text}`}>B</span>
    </div>
  );
}

/* ---------- suggestions ---------- */

function SuggestionCard({
  state,
  onClose,
  onNext,
  onLoad,
  onMix,
}: {
  state: {
    from: DeckId;
    list: Suggestion[];
    i: number;
    loading: boolean;
    error?: string;
  };
  onClose: () => void;
  onNext: () => void;
  onLoad: (s: Suggestion) => void;
  onMix: (s: Suggestion) => void;
}) {
  const to = state.from === "a" ? "b" : "a";
  const s = state.list[state.i];
  const tone = MATCH_TONE[s?.match.level ?? "unknown"];
  return (
    <div
      className={`${panel} relative flex flex-wrap items-center gap-4 overflow-hidden p-4`}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-peach/[.07] via-transparent to-orchid/[.07]"
      />
      <span className="label-mono relative flex items-center gap-1.5 text-peach">
        <Lightbulb size={13} /> Mixes with deck {TINT[state.from].label}
      </span>
      {state.loading ? (
        <p className="relative flex items-center gap-2 text-sm text-paper/60">
          <LoaderCircle size={14} className="animate-spin" /> Digging the crate
          for a song in a close tempo and a key that fits…
        </p>
      ) : !s ? (
        <p className="relative text-sm text-paper/60">{state.error}</p>
      ) : (
        <>
          <div className="relative flex min-w-0 flex-1 items-center gap-3">
            {s.song.artwork ? (
              <img
                src={s.song.artwork}
                alt=""
                className="size-14 shrink-0 rounded-xl object-cover shadow-lg"
              />
            ) : (
              <span className="size-14 rounded-xl bg-white/[.06]" />
            )}
            <div className="min-w-0">
              <p className="truncate font-medium">{s.song.title}</p>
              <p className="truncate text-sm text-paper/50">{s.song.artist}</p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-paper/55">
                <span className="font-mono">{Math.round(s.bpm)} BPM</span>
                {s.camelot && <span className="font-mono">{s.camelot}</span>}
                <span className={`inline-flex items-center gap-1 ${tone.text}`}>
                  <span
                    className="size-1.5 rounded-full"
                    style={{ background: tone.dot }}
                  />
                  {s.match.label}
                </span>
                <span>plays at {(s.rate * 100).toFixed(1)}%</span>
              </p>
              <p className="mt-1.5 flex flex-wrap gap-1">
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${s.fit === "closest" ? "bg-peach/15 text-peach" : "bg-mint/15 text-mint"}`}
                >
                  {FIT_NAME[s.fit]}
                </span>
                {s.reasons.slice(1).map((r) => (
                  <span
                    key={r}
                    className="rounded-full border border-white/[.08] bg-white/[.04] px-2 py-0.5 text-[10px] text-paper/60"
                  >
                    {r}
                  </span>
                ))}
              </p>
            </div>
          </div>
          <div className="relative flex flex-wrap items-center gap-2">
            <motion.button
              type="button"
              {...press}
              onClick={() => onMix(s)}
              className={`${btn.primary} h-10`}
            >
              <Headphones size={15} /> Hear it mixed
            </motion.button>
            <motion.button
              type="button"
              {...press}
              onClick={() => onLoad(s)}
              className={`${btn.secondary} h-10`}
            >
              Load on deck {TINT[to].label}
            </motion.button>
            {state.list.length > 1 && (
              <button
                type="button"
                onClick={onNext}
                className={`${btn.ghost} h-10`}
                aria-label="Another suggestion"
              >
                <Shuffle size={15} /> Another
              </button>
            )}
          </div>
        </>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close the suggestion"
        className="relative ml-auto grid size-8 place-items-center rounded-full text-paper/40 transition-colors hover:bg-white/[.06] hover:text-paper"
      >
        <X size={15} />
      </button>
    </div>
  );
}

/* ---------- the covers behind the booth ---------- */

/**
 * Deck A's cover behind everything, and deck B's on top of it, revealed by a soft
 * circle that grows out of B's turntable as the crossfader moves over: the new song
 * floods the room from where it's playing, a bright ring riding its edge. Both move
 * with the beat.
 */
function CoverBlend({
  engine,
  artA,
  artB,
  signal,
}: {
  engine: BlendEngine | null;
  artA: string | null;
  artB: string | null;
  signal: React.RefObject<BeatSignal>;
}) {
  const bLayer = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const reveal = useRef(0);

  useFrame((dt) => {
    const target = artA && artB ? (engine?.x ?? 0) : artB ? 1 : 0;
    reveal.current = approach(reveal.current, target, dt, 90);
    const r = reveal.current;
    const el = document.querySelector<HTMLElement>('[data-deck-cover="b"]');
    const box = el?.getBoundingClientRect();
    const cx = box ? box.left + box.width / 2 : innerWidth * 0.8;
    const cy = box ? box.top + box.height / 2 : innerHeight * 0.6;
    // Far enough to cover the farthest corner from the turntable.
    const reach = Math.max(
      Math.hypot(cx, cy),
      Math.hypot(innerWidth - cx, cy),
      Math.hypot(cx, innerHeight - cy),
      Math.hypot(innerWidth - cx, innerHeight - cy),
    );
    const feather = reach * 0.32;
    const R = r * (reach + feather);
    const kick = signal.current?.kick ?? 0;
    const edge = R + kick * 24; // the edge breathes with the beat
    const mask = `radial-gradient(circle at ${cx.toFixed(0)}px ${cy.toFixed(0)}px, #000 ${Math.max(0, edge - feather).toFixed(0)}px, transparent ${edge.toFixed(0)}px)`;
    if (bLayer.current) {
      bLayer.current.style.maskImage = mask;
      bLayer.current.style.webkitMaskImage = mask;
    }
    if (ring.current) {
      const live = r > 0.01 && r < 0.99 && artA && artB ? 1 : 0;
      ring.current.style.opacity = String(live * (0.55 + 0.45 * kick));
      ring.current.style.background = `radial-gradient(circle at ${cx.toFixed(0)}px ${cy.toFixed(0)}px, transparent ${Math.max(0, edge - feather * 0.55).toFixed(0)}px, rgba(230,168,255,.16) ${Math.max(0, edge - feather * 0.25).toFixed(0)}px, rgba(255,255,255,.22) ${Math.max(0, edge - feather * 0.12).toFixed(0)}px, transparent ${edge.toFixed(0)}px)`;
    }
  });

  const layer = (art: string | null, id: DeckId) => (
    <AnimatePresence>
      {art && (
        <motion.div
          key={art}
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <BeatBackdrop
            artwork={art}
            signal={signal}
            focus={() =>
              document.querySelector<HTMLElement>(`[data-deck-cover="${id}"]`)
            }
            className="size-full"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0">
      {layer(artA, "a")}
      <div
        ref={bLayer}
        className="absolute inset-0"
        style={{
          maskImage: "radial-gradient(circle, transparent 0, transparent 0)",
        }}
      >
        {layer(artB, "b")}
      </div>
      <div ref={ring} className="absolute inset-0 opacity-0 mix-blend-screen" />
    </div>
  );
}
