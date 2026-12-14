import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, motionValue, useAnimationFrame, useMotionValue, type MotionValue } from "motion/react";
import Slider from "@mui/material/Slider";
import Tooltip from "@mui/material/Tooltip";
import {
  ArrowLeft,
  AudioWaveform,
  Bot,
  Check,
  LoaderCircle,
  ChevronDown,
  CircleAlert,
  Disc3,
  Download,
  ExternalLink,
  FolderDown,
  GripVertical,
  Library,
  Lock,
  Metronome,
  Minus,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Waveform } from "../../components/waveform";
import {
  ActionBar,
  Eyebrow,
  IconFor,
  KeyName,
  Meter,
  Num,
  PlayButton,
  Serif,
  Toast,
} from "../../components/ui";
import { btn } from "../../lib/styles";
import {
  alpha,
  demoWave,
  fakeLibrary,
  fallbackWave,
  formatTime,
  genreColor,
  genres,
  SPECTRUM,
  stemColor,
  stems,
} from "../../lib/sonoscope";
import { bouncy, easeOutExpo, fadeUp, press, spring, stagger } from "../../lib/motion";
import { usePreferences } from "../../lib/preferences";
import type { AnalysisState } from "../processing/processing";
import {
  GENRE_ENUM,
  GENRE_LABEL,
  aiName,
  downbeatsOf,
  getAnalysis,
  rescoreAnalysis,
  DEMO_ID,
  DEMO_SONG,
  scaleGrid,
  type AnalyzeJob,
  type Factor,
  type Feel,
  type LoopResult,
} from "../../lib/analyze-api";
import { STEM_KEYS, type StemKey } from "../../lib/stems-api";
import { useStemPlayer } from "../../lib/use-stem-player";
import { MidiButton } from "../../components/midi-button";
import { deleteLoop, getLoop, saveLoop, type LoopDetails, type SavedLoop } from "../../lib/library-api";
import { getSongInfo, type SongInfo } from "../../lib/song-api";
import { alignLyrics, getLyrics, type Lyrics } from "../../lib/lyrics-api";
import { LyricsView } from "../../components/lyrics";
import { SEAM_JUMP, SEAM_SMOOTH } from "../../lib/seam";
import { ApiError } from "../../lib/api";
import { refreshBilling, useBilling } from "../../lib/billing-api";
import { useAuth } from "../../lib/auth-context";
import { track as trackEvent } from "../../lib/analytics";
import {
  canDragOut,
  canUseFolder,
  downloadFile,
  dragOut,
  keyRoot,
  loopName,
  pickSampleFolder,
  sampleFolder,
  saveToFolder,
} from "../../lib/daw";

/** "Vocals" (UI label) → "vocals" (API/player key). */
const stemKey = (label: string) => label.toLowerCase() as StemKey;

type ResultState = AnalysisState & { start?: number; end?: number };

const reasons: Record<string, string> = {
  "Hip-Hop": "a clean, isolated drum pattern with a satisfying swing",
  "R&B": "lush chord voicings with space left for a vocal",
  "Lo-Fi": "warm keys and texture that loop without an obvious seam",
  Pop: "the catchiest melodic hook in the track",
  Electronic: "a driving synth riff that locks tightly to the grid",
  Other: "the most repeatable, self-contained pocket in the track",
};

const swap = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0 },
  transition: { duration: 0.22, ease: easeOutExpo },
};

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <motion.div
      variants={fadeUp}
      className="px-5 py-4 even:border-l [&:nth-child(n+3)]:border-t sm:border-l sm:first:border-l-0 sm:[&:nth-child(n+3)]:border-t-0"
    >
      <p className="label-mono">{label}</p>
      <div className="mt-2 text-xl font-medium tracking-[-.03em] text-paper/90">{children}</div>
    </motion.div>
  );
}

const ORIGINAL_COLOR = "#f4f1ea";

/**
 * Whether the loop wraps smoothly as it stands: measured on the audio (see
 * lib/seam.ts), so it follows every edit to the loop points and the mix.
 */
function SeamBadge({ ratio }: { ratio: number | null }) {
  const state = ratio === null ? "measuring" : ratio <= SEAM_SMOOTH ? "smooth" : ratio <= SEAM_JUMP ? "change" : "jump";
  const look = {
    measuring: { label: "Checking the loop point…", hint: "", color: "rgba(244,241,234,.45)" },
    smooth: {
      label: "Loops seamlessly",
      hint: "The end leads back into the start just like the song's own bar changes.",
      color: "#8ef0c9",
    },
    change: {
      label: "Slight change at the loop point",
      hint: "The end and the start differ a little more than the song's bars do. Fine for most uses; moving the start or end by a bar may smooth it.",
      color: "#ffc29a",
    },
    jump: {
      label: "Jumps at the loop point",
      hint: "The end doesn't lead back into the start the way the song does. Move the start or end by a bar, or mute the stem that changes.",
      color: "#ff8a8a",
    },
  }[state];
  return (
    <Tooltip title={look.hint} disableHoverListener={!look.hint}>
      <span className="relative flex items-center overflow-hidden rounded-md border px-2 py-0.5 text-xs" style={{ borderColor: `${look.color}40`, color: look.color }}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={state}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="flex items-center gap-1.5"
          >
            {state === "measuring" ? (
              <LoaderCircle size={12} className="animate-spin" />
            ) : state === "smooth" ? (
              <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={bouncy} className="inline-flex">
                <Check size={12} />
              </motion.span>
            ) : (
              <CircleAlert size={12} />
            )}
            {look.label}
          </motion.span>
        </AnimatePresence>
      </span>
    </Tooltip>
  );
}

/**
 * A/B: the sample (the stems at your mix) against the song as it was, on the
 * same loop. Switches instantly, mid-bar, so the difference is all you hear.
 */
function ABSwitch({
  value,
  onChange,
  disabled,
}: {
  value: "sample" | "original";
  onChange: (v: "sample" | "original") => void;
  disabled?: boolean;
}) {
  const opts = [
    { v: "sample" as const, label: "Sample", hint: "Your sample: the stems at your mix (A)" },
    { v: "original" as const, label: "Original", hint: "The song as it was, same loop (A)" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Compare with the original"
      aria-disabled={disabled}
      className={`flex rounded-full border border-white/[.1] bg-white/[.03] p-1 transition-opacity ${disabled ? "pointer-events-none opacity-40" : ""}`}
    >
      {opts.map(({ v, label, hint }) => {
        const on = value === v;
        return (
          <Tooltip key={v} title={hint} describeChild>
            <motion.button
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              whileTap={{ scale: 0.92 }}
              onClick={() => onChange(v)}
              className={`relative rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${on ? "text-on-accent" : "text-paper/55 hover:text-paper"}`}
            >
              {on && (
                <motion.span
                  layoutId="ab"
                  transition={spring}
                  className={`absolute inset-0 rounded-full ${v === "sample" ? "bg-spectrum" : "bg-paper"}`}
                />
              )}
              <span className="relative">{label}</span>
            </motion.button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/**
 * Half / double time. The analysis can hear a 73 BPM ballad as 146 (the hats
 * run in 8ths); one click halves it, and the bars and metronome follow.
 */
function FeelSwitch({ feel, onChange }: { feel: Feel; onChange: (f: Feel) => void }) {
  const opts: { f: Feel; label: string; hint: string }[] = [
    { f: 0.5, label: "½×", hint: "Half time: if the beat feels twice as slow" },
    { f: 2, label: "2×", hint: "Double time: if the beat feels twice as fast" },
  ];
  return (
    <span className="inline-flex rounded-full border border-white/[.08] bg-white/[.02] p-0.5">
      {opts.map(({ f, label, hint }) => {
        const on = feel === f;
        return (
          <Tooltip key={f} title={on ? "Back to the detected tempo" : hint}>
            <motion.button
              type="button"
              whileTap={{ scale: 0.85 }}
              aria-pressed={on}
              aria-label={hint}
              onClick={() => onChange(on ? 1 : f)}
              className={`relative rounded-full px-2 py-0.5 font-mono text-[11px] font-normal tracking-normal transition-colors ${on ? "text-ink" : "text-paper/45 hover:text-paper"}`}
            >
              {on && <motion.span layoutId="feel" transition={spring} className="absolute inset-0 rounded-full bg-mint" />}
              <span className="relative">{label}</span>
            </motion.button>
          </Tooltip>
        );
      })}
    </span>
  );
}

/** DAW-style position readout: bar.beat, with each digit rolling over as it changes. */
function Transport({ beat, bars }: { beat: number; bars: number }) {
  const bar = String(Math.floor(beat / 4) + 1).padStart(2, "0");
  const b = String((beat % 4) + 1);
  return (
    <span className="text-right" aria-live="off">
      <span className="flex items-baseline justify-end font-mono text-2xl leading-none tabular-nums text-paper">
        <Roll value={bar} />
        <span className="text-paper/30">.</span>
        <Roll value={b} accent={b === "1"} />
      </span>
      <span className="mt-1.5 block font-mono text-[10px] uppercase tracking-[.2em] text-paper/35">
        bar · beat of {bars}
      </span>
    </span>
  );
}

function Roll({ value, accent }: { value: string; accent?: boolean }) {
  return (
    <span className="relative inline-flex h-[1.1em] overflow-hidden">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={value}
          initial={{ y: "-70%", opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: "70%", opacity: 0 }}
          transition={{ duration: 0.16, ease: easeOutExpo }}
          className={accent ? "text-mint" : undefined}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/**
 * The metronome toggle, with its volume in a small popover underneath: it
 * floats over the page, so turning the metronome on never moves the layout.
 * The popover shows for a moment after turning it on, and on hover or focus.
 */
function MetronomeControl({
  on,
  disabled,
  volume,
  onToggle,
  onVolume,
}: {
  on: boolean;
  disabled: boolean;
  volume: number;
  onToggle: () => void;
  onVolume: (v: number) => void;
}) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [peek, setPeek] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const toggle = () => {
    onToggle();
    window.clearTimeout(timer.current);
    setPeek(!on);
    if (!on) timer.current = window.setTimeout(() => setPeek(false), 2200);
  };
  const open = on && (hover || focus || peek);
  return (
    <div
      className="relative"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false);
      }}
    >
      <Tooltip title={on ? "Metronome on (M)" : "Metronome off (M)"} placement="top">
        <motion.button
          type="button"
          whileTap={{ scale: 0.9 }}
          onClick={toggle}
          disabled={disabled}
          aria-label="Metronome"
          aria-pressed={on}
          className={`grid size-10 place-items-center rounded-full border transition-colors disabled:opacity-40 ${on ? "border-white/25 bg-white/[.1] text-paper" : "border-white/[.1] text-paper/55 hover:border-white/20 hover:text-paper"}`}
        >
          <Metronome size={17} />
        </motion.button>
      </Tooltip>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: easeOutExpo }}
            className="absolute left-1/2 top-full z-30 -translate-x-1/2 pt-2"
          >
            <div className="w-44 rounded-xl border border-white/[.1] bg-ink-2/95 px-3.5 pb-1 pt-2.5 shadow-[0_12px_40px_-12px_rgba(0,0,0,.8)] backdrop-blur-md">
              <p className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[.16em] text-paper/45">
                Click volume <span className="tabular-nums text-paper/70">{volume}</span>
              </p>
              <Slider size="small" aria-label="Metronome volume" value={volume} onChange={(_, v) => onVolume(v as number)} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Each factor as a strength, to finish "this one stood out for …". */
const STRENGTH: Record<string, string> = {
  seam: "a seamless wrap",
  unity: "staying one idea, with no fills",
  phrase: "starting right at the top of a phrase",
  harmony: "chords to build on",
  bass: "its bass line",
  guitar: "its guitar riff",
  piano: "its keys",
  low_vocals: "leaving room for a vocal",
  repetition: "how often it comes back",
  steadiness: "its steady energy",
  energy: "its energy",
  calm: "its laid-back feel",
  tight: "its tight, on-grid groove",
};

/** "top 4%" for a factor that beats 96% of the song's other windows. */
function rankWords(beats: number | undefined) {
  if (beats === undefined || beats < 0.6) return null;
  if (beats >= 0.995) return "best in the song";
  return `top ${Math.max(1, Math.round((1 - beats) * 100))}%`;
}

/**
 * Why the loop was picked, measured: each factor the genre weighs, how this
 * loop scores on it, and how it ranks against every other window of the song.
 */
function WhyFactors({ factors, considered, genre }: { factors: Factor[]; considered: number; genre: string }) {
  const strengths = [...factors]
    .filter((f) => (f.beats ?? 0) >= 0.6 && f.value >= 0.5)
    .sort((a, b) => b.weight * b.value - a.weight * a.value)
    .slice(0, 3);
  const words = strengths.map((f) => {
    const r = rankWords(f.beats);
    return `${STRENGTH[f.key] ?? f.label.toLowerCase()}${r ? ` (${r})` : ""}`;
  });
  const list = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0];
  const top = Math.max(...factors.map((f) => f.weight));
  return (
    <div className="relative mt-6 border-t border-white/[.07] pt-5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="label-mono">What Sonoscope AI weighed</p>
        {considered > 1 && <span className="text-[11px] text-paper/40">{considered} windows compared</span>}
      </div>
      {list && considered > 1 && (
        <p className="mt-3 text-sm leading-6 text-paper/65">
          Of the {considered} four- and eight-bar windows in this song, this one stood out for {list}.
        </p>
      )}
      <ul className="mt-4 space-y-3">
        {factors.slice(0, 6).map((f, i) => {
          const r = rankWords(f.beats);
          const pips = f.weight >= top * 0.8 ? 3 : f.weight >= top * 0.45 ? 2 : 1;
          return (
            <li key={f.key}>
              <div className="flex items-center justify-between gap-3 text-xs">
                <Tooltip title={`How much ${genre} weighs this`} placement="top-start">
                  <span className="flex items-center gap-2 text-paper/75">
                    <span aria-hidden className="flex gap-[3px]">
                      {[0, 1, 2].map((k) => (
                        <span key={k} className={`size-1 rounded-full ${k < pips ? "bg-paper/70" : "bg-paper/15"}`} />
                      ))}
                    </span>
                    {f.label}
                  </span>
                </Tooltip>
                {r && <span className={f.beats! >= 0.9 ? "text-mint" : "text-paper/45"}>{r}</span>}
              </div>
              <div className="mt-1.5 flex items-center gap-2.5">
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[.07]">
                  <motion.div
                    className="h-full rounded-full bg-spectrum"
                    initial={{ width: "0%" }}
                    animate={{ width: `${Math.round(f.value * 100)}%` }}
                    transition={{ duration: 1, ease: easeOutExpo, delay: 0.35 + i * 0.07 }}
                  />
                </div>
                <span className="w-7 text-right font-mono text-[11px] tabular-nums text-paper/50">{Math.round(f.value * 100)}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const year = (iso: string | null) => (iso ? new Date(iso).getFullYear() : null);

/** Credits as "A, B and C". */
const names = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0]);

/** On the free plan: what the paid plans would show about the song, behind a soft blur. */
function LockedStory({ locked }: { locked: NonNullable<SongInfo["locked"]> }) {
  const parts = [
    locked.story && "the story behind it",
    locked.credits > 0 && `${locked.credits} ${locked.credits === 1 ? "credit" : "credits"}`,
    locked.samples > 0 && `${locked.samples} sample ${locked.samples === 1 ? "connection" : "connections"}`,
  ].filter((x): x is string => !!x);
  return (
    <div className="relative mt-5 overflow-hidden rounded-xl border border-white/[.07]">
      <div aria-hidden className="space-y-2 px-4 py-4 blur-[5px]">
        {[92, 100, 84, 64].map((w, i) => (
          <div key={i} className="h-2.5 rounded bg-white/[.09]" style={{ width: `${w}%` }} />
        ))}
      </div>
      <div className="absolute inset-0 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 bg-ink/40 px-4 text-center">
        <p className="flex items-center gap-2 text-sm text-paper/75">
          <Lock size={13} className="shrink-0 text-orchid" />
          There's more: {names(parts)}.
        </p>
        <Link to="/pricing" className="text-xs font-medium text-orchid hover:underline">
          Unlock with Music Lover
        </Link>
      </div>
    </div>
  );
}

/**
 * About the song being sampled: who made it, when, its story (Genius or
 * Wikipedia) and its sample history, found from the file name. "Not this
 * song?" searches again.
 */
function SongCard({
  song,
  loading,
  onSearch,
  readOnly,
}: {
  song: SongInfo | null;
  loading: boolean;
  onSearch: (q: string) => void;
  readOnly?: boolean;
}) {
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const [more, setMore] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const unsure = song?.match === "likely" && !confirmed;
  const search = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) {
          onSearch(q.trim());
          setSearching(false);
          setConfirmed(true);
        }
      }}
      className="mt-4 flex gap-2"
    >
      <label className="relative flex-1">
        <span className="sr-only">Artist and title</span>
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-paper/35" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Artist - Title"
          className="h-9 w-full rounded-lg border border-white/[.1] bg-white/[.03] pl-9 pr-3 text-sm text-paper placeholder:text-paper/30 focus:border-white/25 focus:outline-none"
        />
      </label>
      <button type="submit" className="h-9 rounded-lg border border-white/[.12] px-3.5 text-xs text-paper/80 transition-colors hover:border-white/25 hover:text-paper">
        Look up
      </button>
    </form>
  );

  return (
    <motion.div variants={fadeUp} className="glass relative mt-4 overflow-hidden rounded-2xl p-6 sm:p-7">
      {song?.artwork && (
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full opacity-25 blur-3xl"
          style={{ backgroundImage: `url(${song.artwork})`, backgroundSize: "cover" }}
        />
      )}
      <div className="relative flex items-center justify-between gap-3">
        <Eyebrow icon={<Disc3 size={13} />}>About the song</Eyebrow>
        {!readOnly && !loading && !searching && (
          <button
            type="button"
            onClick={() => setSearching(true)}
            className="text-xs text-paper/40 transition-colors hover:text-paper/80"
          >
            {song ? "Not this song?" : "Search"}
          </button>
        )}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {loading ? (
          <motion.div key="loading" {...swap} className="relative mt-5 flex gap-5">
            <div className="size-20 shrink-0 animate-pulse rounded-xl bg-white/[.05]" />
            <div className="flex-1 space-y-2.5 pt-1">
              <div className="h-4 w-1/3 animate-pulse rounded bg-white/[.06]" />
              <div className="h-3 w-1/4 animate-pulse rounded bg-white/[.04]" />
              <div className="h-3 w-2/3 animate-pulse rounded bg-white/[.04]" />
            </div>
          </motion.div>
        ) : song && !searching ? (
          <motion.div key={`${song.artist}-${song.title}`} {...swap} className="relative mt-5">
            <div className="flex gap-5">
              {song.artwork ? (
                <motion.img
                  src={song.artwork}
                  alt=""
                  initial={{ opacity: 0, scale: 0.94, rotate: -2 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  transition={spring}
                  className="size-20 shrink-0 rounded-xl object-cover shadow-[0_12px_30px_-10px_rgba(0,0,0,.8)] sm:size-24"
                />
              ) : (
                <span className="grid size-20 shrink-0 place-items-center rounded-xl bg-white/[.05] text-paper/35 sm:size-24">
                  <Disc3 size={26} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <h2 className="text-2xl font-medium leading-tight tracking-[-.03em]">{song.title}</h2>
                <p className="mt-1 text-sm text-paper/65">{song.artist}</p>
                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-paper/40">
                  {[song.album, year(song.released), song.genre].filter(Boolean).map((x, i) => (
                    <span key={i} className="flex items-center gap-2">
                      {i > 0 && <span className="size-0.5 rounded-full bg-paper/30" />}
                      {x}
                    </span>
                  ))}
                </p>
              </div>
            </div>

            {unsure && (
              <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-white/[.08] bg-white/[.02] px-4 py-3 text-xs text-paper/60">
                Matched on the title only. Is this the song you sampled?
                <span className="ml-auto flex gap-2">
                  <button type="button" onClick={() => setConfirmed(true)} className="rounded-md bg-white/[.08] px-2.5 py-1 text-paper/85 hover:bg-white/[.14]">
                    Yes
                  </button>
                  <button type="button" onClick={() => setSearching(true)} className="rounded-md px-2.5 py-1 text-paper/55 hover:text-paper">
                    No, search
                  </button>
                </span>
              </div>
            )}

            {!unsure && song.locked && (song.locked.story || song.locked.credits > 0 || song.locked.samples > 0) && (
              <LockedStory locked={song.locked} />
            )}

            {!unsure && (song.producers.length > 0 || song.writers.length > 0) && (
              <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
                {song.producers.length > 0 && (
                  <div>
                    <dt className="label-mono">Produced by</dt>
                    <dd className="mt-1.5 text-paper/80">{names(song.producers)}</dd>
                  </div>
                )}
                {song.writers.length > 0 && (
                  <div>
                    <dt className="label-mono">Written by</dt>
                    <dd className="mt-1.5 text-paper/80">{names(song.writers)}</dd>
                  </div>
                )}
              </dl>
            )}

            {!unsure && song.about && (
              <div className="mt-5">
                <motion.p
                  layout
                  className={`max-w-3xl whitespace-pre-line text-sm leading-6 text-paper/65 ${more ? "" : "line-clamp-4"}`}
                >
                  {song.about.text}
                </motion.p>
                <div className="mt-2 flex items-center gap-3 text-xs">
                  {song.about.text.length > 320 && (
                    <button type="button" onClick={() => setMore((m) => !m)} className="text-paper/55 hover:text-paper">
                      {more ? "Show less" : "Read more"}
                    </button>
                  )}
                  <a href={song.about.url} target="_blank" rel="noreferrer" className="text-paper/35 hover:text-paper/70">
                    via {song.about.source}
                  </a>
                </div>
              </div>
            )}

            {!unsure && (song.samples.length > 0 || song.sampledIn.length > 0) && (
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                {(
                  [
                    ["It samples", song.samples],
                    ["Sampled in", song.sampledIn],
                  ] as const
                ).map(([label, list]) =>
                  list.length ? (
                    <div key={label}>
                      <p className="label-mono">{label}</p>
                      <ul className="mt-2 space-y-1.5">
                        {list.slice(0, 5).map((x) => (
                          <li key={x.url}>
                            <a href={x.url} target="_blank" rel="noreferrer" className="group flex items-baseline gap-2 text-sm">
                              <span className="truncate text-paper/80 group-hover:text-paper">{x.title}</span>
                              <span className="truncate text-xs text-paper/40">{x.artist}</span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null,
                )}
              </div>
            )}

            {!unsure && (song.geniusUrl || song.appleUrl) && (
              <div className="mt-5 flex flex-wrap gap-2">
                {song.geniusUrl && (
                  <a href={song.geniusUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-white/[.1] px-3 py-1.5 text-xs text-paper/70 transition-colors hover:border-white/25 hover:text-paper">
                    Genius <ExternalLink size={12} />
                  </a>
                )}
                {song.appleUrl && (
                  <a href={song.appleUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-white/[.1] px-3 py-1.5 text-xs text-paper/70 transition-colors hover:border-white/25 hover:text-paper">
                    Apple Music <ExternalLink size={12} />
                  </a>
                )}
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div key="none" {...swap} className="relative mt-4">
            {!searching && (
              <p className="text-sm leading-6 text-paper/55">
                We couldn't tell which song this is from its file name.
                {!readOnly && " Search for it to see its story, credits and sample history."}
              </p>
            )}
            {!readOnly && (searching || !song) && search}
            {searching && song && (
              <button type="button" onClick={() => setSearching(false)} className="mt-2 text-xs text-paper/40 hover:text-paper/70">
                Cancel
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/** A saved loop as the page reads an analysis: the loop is the pick. */
function loopAsJob(l: SavedLoop): AnalyzeJob {
  const d: LoopDetails = l.details ?? {};
  const result: LoopResult = {
    bpm: l.bpm,
    key: l.key,
    genre: l.genre,
    duration: l.duration,
    best: {
      start: l.start,
      end: l.end,
      bars: l.bars,
      score: d.score ?? 0,
      repeats: 0,
      reason: l.reason,
      reasons: d.reasons ?? [],
      loop_stems: l.loopStems,
      beats: d.clicks ?? [],
      mix: d.mix,
      mix_notes: d.mixNotes,
      factors: d.factors,
      considered: d.considered,
    },
    candidates: [],
    decided_by: d.decidedBy,
    grid: d.grid,
  };
  return {
    id: l.id,
    status: "done",
    stage: "done",
    stageLabel: "",
    fileName: l.title,
    genre: l.genre,
    clipSeconds: null,
    elapsedSeconds: 0,
    runtimeSeconds: null,
    result,
    files: null,
    rescoring: false,
    error: null,
  };
}

/** "3 days ago" */
function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  const units: [number, string][] = [[86400 * 365, "year"], [86400 * 30, "month"], [86400 * 7, "week"], [86400, "day"], [3600, "hour"], [60, "minute"]];
  for (const [n, u] of units) if (s >= n) return `${Math.floor(s / n)} ${u}${Math.floor(s / n) > 1 ? "s" : ""} ago`;
  return "just now";
}

/** A stem's live level under its fader: a thin bar that moves with the audio. */
function NudgeButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip title={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="grid size-8 place-items-center rounded-lg border border-white/[.08] text-paper/60 transition-colors hover:bg-white/[.06] hover:text-paper"
      >
        {children}
      </button>
    </Tooltip>
  );
}

export default function ResultPage() {
  const navigate = useNavigate();
  const { pathname, state: rawState } = useLocation();
  const state = (rawState ?? {}) as ResultState;
  const edit = pathname.endsWith("/edit");
  const basePath = pathname.replace(/\/edit$/, "");
  const id = pathname.split("/")[2] ?? "sonoscope-demo";
  // A loop from the library (/library/:id): the page it was made on, rebuilt from what was saved.
  const libraryId = pathname.startsWith("/library/") ? id : null;
  const saved = libraryId ? undefined : fakeLibrary.find((x) => x.id === id);
  const libIndex = saved ? fakeLibrary.indexOf(saved) : 0;
  // Demo loops (library + "sonoscope-demo") are simulated; anything else is a real analysis job.
  const live = !saved && id !== "sonoscope-demo";
  // The upload page's demo song: a real analysis, served as static files.
  const demo = id === DEMO_ID;

  const [job, setJob] = useState<AnalyzeJob | null>(null);
  const [stored, setStored] = useState<SavedLoop | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rescoring, setRescoring] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  // The plan: re-picking for another genre is paid; so is keeping a saved loop's stems.
  const plan = useBilling().billing;
  // A visitor's free analysis: everything to hear and tweak; saving and re-picking need an account.
  const visitor = useAuth().status === "signed-out";
  const canRescore = !visitor && (plan?.features.rescore ?? true);
  const keepsStems = plan?.features.savedStems ?? false;
  const [rescoreLocked, setRescoreLocked] = useState(false);
  useEffect(() => {
    if (!live) return;
    let alive = true;
    if (libraryId) {
      getLoop(libraryId)
        .then((l) => {
          if (!alive) return;
          setStored(l);
          setJob(loopAsJob(l));
        })
        .catch((e: Error) =>
          alive && setLoadError(e instanceof ApiError && e.status === 404 ? "This loop isn't in your library anymore." : e.message),
        );
      return () => {
        alive = false;
      };
    }
    getAnalysis(id)
      .then((j) => {
        if (!alive) return;
        if (j.status === "done" && j.result) setJob(j);
        else setLoadError(j.status === "running" ? "This song is still being analyzed." : j.error?.message ?? "The analysis failed.");
      })
      .catch((e: Error) => alive && setLoadError(e.message));
    return () => {
      alive = false;
    };
  }, [live, id, libraryId]);
  const result = job?.result ?? null;
  /** "Gemini" or "Claude" when an AI picked this loop. */
  const ai = aiName(result?.decided_by);

  // Real playback: the six stems, looped on the selected region (see useStemPlayer).
  const jobFiles = job?.files ?? null;
  const sources = useMemo(() => {
    // A saved loop: its stems (or, saved without them, the sample) and the original over the loop.
    if (stored) {
      const list = stored.stems
        ? STEM_KEYS.map((k) => ({ key: k as string, data: stored.stems![k] }))
        : [{ key: "sample", data: stored.sample }];
      const original = stored.details?.original;
      return original ? [...list, { key: "original", data: original }] : list;
    }
    // Plus the song itself (decoded and trimmed exactly like the stems, so
    // sample-aligned with them) for A/B against the sample.
    return jobFiles
      ? [...STEM_KEYS.map((k) => ({ key: k as string, data: jobFiles.stems[k] })), { key: "original", data: jobFiles.mix }]
      : null;
  }, [stored, jobFiles]);
  // A saved loop's files are just the loop: they sit at its start in the song, already seamless.
  const playerWindow = useMemo(
    () => (stored ? { start: stored.start, duration: stored.duration, preLooped: true } : undefined),
    [stored],
  );
  const player = useStemPlayer(live ? sources : null, playerWindow);

  // Whole-song overview for the waveform: the loudest stem in each slice.
  const overview = useMemo(() => {
    // A saved loop's audio is only the loop: the song's overview was saved with it.
    if (stored) return stored.peaks.length ? stored.peaks : null;
    const list = player.tracks.filter((t) => t.key !== "original");
    if (!player.ready || !list.length) return null;
    const n = list[0].peaks.length;
    const peaks = Array.from({ length: n }, (_, i) => Math.max(...list.map((t) => t.peaks[i] ?? 0)));
    // Peaks are scaled to the loudest track, the original: scale back to the stems' own.
    const top = Math.max(1, ...peaks);
    return peaks.map((p) => (p / top) * 100);
  }, [stored, player.ready, player.tracks]);

  const track = useMemo(() => {
    if (live && result) {
      const duration = result.duration;
      return {
        title: job?.fileName ?? state.fileName ?? "Your track",
        duration,
        bars: overview ?? (state.bars?.length ? state.bars : fallbackWave),
        bpm: result.bpm,
        musicalKey: result.key,
        aiStart: (result.best.start / duration) * 100,
        aiEnd: (result.best.end / duration) * 100,
        color: SPECTRUM,
      };
    }
    const duration = saved?.duration ?? (state.duration || 272);
    return {
      title: saved?.title ?? state.fileName ?? "midnight-drive.wav",
      duration,
      bars: saved ? demoWave(libIndex + 3) : state.bars?.length ? state.bars : fallbackWave,
      bpm: saved?.bpm ?? 92,
      musicalKey: saved?.musicalKey ?? "F minor",
      aiStart: saved ? (saved.start / duration) * 100 : 30,
      // Demo pick: 16 bars at 92 BPM.
      aiEnd: saved
        ? (saved.end / duration) * 100
        : Math.min(100, 30 + ((16 * 4 * 60) / 92 / duration) * 100),
      color: saved?.color ?? SPECTRUM,
    };
  }, [live, result, job?.fileName, overview, saved, libIndex, state.duration, state.fileName, state.bars]);

  const [genre, setGenre] = useState(saved?.genre ?? state.genre ?? "Hip-Hop");
  const [start, setStart] = useState(state.start ?? track.aiStart);
  const [end, setEnd] = useState(state.end ?? track.aiEnd);
  const [snapshot, setSnapshot] = useState<[number, number] | null>(null);
  const { prefs } = usePreferences();
  // Fresh from an analysis (not a saved loop, not coming back from the editor).
  const fresh = !saved && !edit && state.start === undefined && !!state.fileName;
  const [playing, setPlaying] = useState(prefs.autoplay && fresh);
  // Playhead lives in a MotionValue: playback never re-renders the page.
  const pos = useMotionValue(state.start ?? track.aiStart);
  const [seeked, setSeeked] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [muted, setMuted] = useState<string[]>(prefs.muteVocals ? ["Vocals"] : []);
  const [solo, setSolo] = useState<string | null>(null);
  const [vol, setVol] = useState<Record<string, number>>(
    live
      ? { Vocals: 80, Drums: 80, Bass: 80, Guitar: 80, Piano: 80, Other: 80 }
      : { Vocals: 70, Drums: 86, Bass: 78, Guitar: 58, Piano: 46, Other: 32 },
  );

  // When a (re-)scored pick arrives, move the loop and genre to it.
  const pickKey = result ? `${result.genre}:${result.best.start}:${result.best.end}` : "";
  const [appliedPick, setAppliedPick] = useState("");
  if (pickKey && pickKey !== appliedPick) {
    setAppliedPick(pickKey);
    setStart(track.aiStart);
    setEnd(track.aiEnd);
    setGenre(GENRE_LABEL[result!.genre] ?? genre);
    pos.set(track.aiStart);
    // Start from the suggested mix for this genre (e.g. vocals muted for Hip-Hop),
    // plus the "mute vocals" preference.
    const mix = result!.best.mix;
    if (mix) {
      setSolo(null);
      setMuted(stems.filter((s) => (mix[stemKey(s)] ?? 1) === 0 || (prefs.muteVocals && s === "Vocals")));
      // Muted stems keep a sensible level for when they're unmuted.
      setVol(Object.fromEntries(stems.map((s) => [s, Math.round(100 * ((mix[stemKey(s)] ?? 1) || 0.8))])));
    }
  }

  const isPlaying = live ? player.isPlaying : playing;
  // Beat of the bar for the metronome dots (-1 when stopped). The ref avoids a
  // re-render every frame: state only changes on a new beat.
  // Beat within the loop (0 = bar 1 beat 1), -1 when stopped: the transport readout and beat dots.
  const [beatIndex, setBeatIndex] = useState(-1);
  const beatInBar = beatIndex < 0 ? -1 : beatIndex % 4;
  const readout = isPlaying && beatIndex >= 0;
  // Peaks on every beat (fully on downbeats) and decays: the loop region breathes with it.
  const pulse = useMotionValue(0);
  // Each stem's live level, post-fader (0-1), for the mixer's meters.
  const [meters] = useState(() => Object.fromEntries(stems.map((s) => [s, motionValue(0)])) as Record<string, MotionValue<number>>);
  const clicksRef = useRef<number[] | null>(null);
  const levelsRef = useRef<Record<string, number>>({}); // each stem's fader, 0 when muted (demo meters)
  // Half or double the detected tempo, when the analysis heard the pulse an octave off.
  const [feel, setFeel] = useState<Feel>(1);
  // A/B against the original song (see the gains below).
  // There's an original to compare with (its switch holds its place while the audio loads).
  const comparable = live && !!sources?.some((x) => x.key === "original") && !player.failed.includes("original");
  const hasOriginal = comparable && player.ready && player.tracks.some((t) => t.key === "original");
  const [ab, setAb] = useState<"sample" | "original">("sample");
  const bpm = track.bpm * feel;
  const [metronome, setMetronomeOn] = useState(false);
  const [metronomeVolume, setMetronomeVolume] = useState(60);
  const lastBeat = useRef(-1);
  const showBeat = (b: number) => {
    if (b === lastBeat.current) return;
    lastBeat.current = b;
    setBeatIndex(b);
    if (b >= 0) pulse.set(b % 4 === 0 ? 1 : 0.4);
  };
  useAnimationFrame((time, delta) => {
    pulse.set(pulse.get() * Math.exp(-delta / 160));
    let songPos: number;
    if (live) {
      // Real playback: follow the audio clock.
      if (!player.duration) return;
      songPos = player.position();
      pos.set((songPos / player.duration) * 100);
    } else {
      // Demo: simulated playback, in real time, looping inside the selected region.
      if (playing) {
        const next = pos.get() + (delta / 1000 / track.duration) * 100;
        pos.set(next > end || next < start ? start : next);
      }
      songPos = (pos.get() / 100) * track.duration;
    }
    const rolling = live ? player.isPlaying : playing;

    // Which beat of the loop we're on: the song's own beats when known, else an even grid from the loop start.
    if (rolling) {
      const a = (start / 100) * track.duration;
      const len = ((end - start) / 100) * track.duration;
      const into = songPos - a;
      const clicks = clicksRef.current;
      let b = 0;
      if (clicks?.length) while (b + 1 < clicks.length && clicks[b + 1] <= into + 0.004) b++;
      else b = Math.floor((into / len) * Math.max(1, Math.round(len / (60 / bpm))) + 1e-6);
      showBeat(Math.max(0, b));
    } else showBeat(-1);

    // Meters: fast attack, slow release, on a dB scale like a console's.
    const live_ = live && player.isPlaying ? player.levels() : null;
    stems.forEach((s, i) => {
      let target = 0;
      if (live_) {
        const db = 20 * Math.log10(Math.max(1e-5, live_[stemKey(s)] ?? 0));
        target = Math.max(0, Math.min(1, (db + 48) / 42));
      } else if (rolling) {
        target = (levelsRef.current[s] ?? 0) * (0.5 + 0.35 * pulse.get() + 0.15 * Math.sin(time / 110 + i * 1.7));
      }
      const m = meters[s];
      m.set(target > m.get() ? target : m.get() * Math.exp(-delta / 260));
    });
  });

  // Loop the stems on the selected region; follows edits to the loop points.
  const { setLoop, setGains, ready: playerReady, toggle: togglePlayer } = player;
  useEffect(() => {
    if (!live || !playerReady || !result) return;
    setLoop({ start: (start / 100) * result.duration, end: (end / 100) * result.duration });
  }, [live, playerReady, result, start, end, setLoop]);
  // Keep the playhead inside the loop when its edges move.
  useEffect(() => {
    if (live) return;
    const v = pos.get();
    if (v < start || v > end) pos.set(start);
  }, [live, start, end, pos]);
  const playedOnce = useRef(false);
  const togglePlay = () => {
    if (!isPlaying && !playedOnce.current) {
      playedOnce.current = true;
      trackEvent("loop_played", { live, visitor });
    }
    if (live) togglePlayer();
    else setPlaying((p) => !p);
    setSeeked(true);
  };
  const toggleRef = useRef(togglePlay);
  useEffect(() => {
    toggleRef.current = togglePlay;
  });
  // "Autoplay results" preference: start the real stems once they've loaded.
  const autoplayed = useRef(false);
  useEffect(() => {
    if (!live || !playerReady || autoplayed.current || !prefs.autoplay || !fresh) return;
    autoplayed.current = true;
    togglePlayer();
    setSeeked(true);
  }, [live, playerReady, prefs.autoplay, fresh, togglePlayer]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.code === "Space" && !el.closest("input,button,[role=slider]")) {
        e.preventDefault();
        toggleRef.current();
      } else if (e.code === "KeyM" && !e.metaKey && !e.ctrlKey && !el.closest("input,textarea")) {
        setMetronomeOn((on) => !on);
      } else if (e.code === "KeyA" && !e.metaKey && !e.ctrlKey && !el.closest("input,textarea")) {
        setAb((v) => (v === "sample" ? "original" : "sample"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  const loopSeconds = ((end - start) / 100) * track.duration;
  // The song's real bar lines (live analyses): loop edits snap to them, bars are counted on them.
  const grid = useMemo(
    () => (result?.grid ? scaleGrid(result.grid, feel, result.best.start) : null),
    [result, feel],
  );
  const barLines = useMemo(() => {
    const real = downbeatsOf(grid).map((t) => (t / track.duration) * 100);
    if (real.length) return real;
    // Demo loops: an even grid at the track's tempo, through the suggested loop's start.
    const bar = (240 / bpm / track.duration) * 100;
    const out: number[] = [];
    for (let x = track.aiStart % bar; x <= 100; x += bar) out.push(x);
    return out;
  }, [grid, track.duration, bpm, track.aiStart]);
  const barsBetween = (a: number, b: number) => barLines.filter((x) => x >= a - 0.01 && x < b - 0.01).length;
  const barsCount = barLines.length
    ? Math.max(1, barsBetween(start, end))
    : Math.max(1, Math.round((loopSeconds * bpm) / 60 / 4));
  const modified = Math.abs(start - track.aiStart) > 0.5 || Math.abs(end - track.aiEnd) > 0.5;
  const audible = (s: string) => (solo ? solo === s : !muted.includes(s));
  // Metronome clicks for the loop as it stands: the song's own beats inside it.
  const loopClicks = useMemo(() => {
    const beats = grid?.beats;
    if (!result || !beats?.length) return null;
    const a = (start / 100) * result.duration;
    const b = (end / 100) * result.duration;
    const inside = beats.filter((t) => t >= a - 0.02 && t < b - 0.02).map((t) => Math.max(0, t - a));
    return inside.length >= 4 ? inside : null;
  }, [result, grid, start, end]);
  // The analysis' own clicks fit only its pick at its tempo.
  const ownClicks = !modified && feel === 1;
  useEffect(() => {
    clicksRef.current = ownClicks ? (result?.best.beats ?? loopClicks) : loopClicks;
  }, [ownClicks, loopClicks, result]);
  const gains = Object.fromEntries(stems.map((s) => [stemKey(s), audible(s) ? vol[s] / 100 : 0]));
  useEffect(() => {
    levelsRef.current = Object.fromEntries(stems.map((s) => [s, gains[stemKey(s)]]));
  });
  // A/B: the untouched song on the same looped region, swapped in without a gap.
  const original = hasOriginal && ab === "original";
  const gainsKey = JSON.stringify(
    // ("sample": a saved loop kept without its stems plays as one track.)
    original
      ? { ...Object.fromEntries(stems.map((s) => [stemKey(s), 0])), sample: 0, original: 1 }
      : { ...gains, sample: 1, original: 0 },
  );
  useEffect(() => {
    if (live && playerReady) setGains(JSON.parse(gainsKey));
  }, [live, playerReady, gainsKey, setGains]);

  // How smoothly the loop wraps as it stands (points + mix), re-measured as they change.
  const [seam, setSeam] = useState<{ key: string; ratio: number } | null>(null);
  const { measureSeam } = player;
  const seamKey = JSON.stringify([start, end, gainsKey, bpm]);
  // Only loops that run bar line to bar line can be measured.
  const seamLines = useMemo(() => {
    const lines = barLines.filter((x) => x >= start - 0.01 && x <= end + 0.01);
    const ok = lines.length >= 2 && Math.abs(lines[0] - start) <= 0.05 && Math.abs(lines[lines.length - 1] - end) <= 0.05;
    return ok ? lines : null;
  }, [barLines, start, end]);
  useEffect(() => {
    // A saved loop has no audio around it to compare with: its seam was measured when it was saved.
    if (!live || libraryId || !playerReady || !result || !seamLines) return;
    const lines = seamLines;
    const t = setTimeout(() => {
      const ratio = measureSeam(
        lines.map((x) => (x / 100) * result.duration),
        60 / bpm,
        JSON.parse(gainsKey) as Record<string, number>,
      );
      if (ratio !== null) setSeam({ key: seamKey, ratio });
    }, 120);
    return () => clearTimeout(t);
  }, [live, libraryId, playerReady, result, seamLines, bpm, gainsKey, seamKey, measureSeam]);
  const storedSeam = stored?.details?.seam ?? null;
  const seamNow = libraryId ? storedSeam : seam?.key === seamKey ? seam.ratio : null;
  const showSeam = live && playerReady && !!seamLines && (!libraryId || storedSeam !== null);

  // Metronome: clicks on the detected tempo, locked to the loop's downbeat.
  const applyMetronome = player.setMetronome;
  useEffect(() => {
    if (!live || !playerReady || !result) return;
    // The analysis' exact click times only apply to the loop it picked; after
    // dragging the loop points, fall back to an even grid at the song's tempo.
    applyMetronome({
      on: metronome,
      volume: metronomeVolume / 100,
      bpm: result.bpm * feel,
      anchor: result.best.start,
      clicks: ownClicks ? (result.best.beats ?? loopClicks) : loopClicks,
    });
  }, [live, playerReady, result, feel, metronome, metronomeVolume, ownClicks, applyMetronome, loopClicks]);
  const toggleMetronome = () => setMetronomeOn((on) => !on);

  // About the song: looked up from the file name (a saved loop keeps what was found).
  const [songQuery, setSongQuery] = useState<string | null>(null);
  const [songFound, setSongFound] = useState<{ q: string; song: SongInfo | null } | null>(null);
  const storedSong = stored?.details?.song;
  const autoQuery = !live
    ? null
    : libraryId
      ? stored && storedSong === undefined
        ? stored.title
        : // Saved on Free, opened on a plan with the story: look it up again in full.
          storedSong?.locked && plan?.features.songStory
          ? `${storedSong.artist} - ${storedSong.title}`
          : null
      : demo
        ? null // the demo song isn't in the catalogue: nothing to look up
        : (state.songQuery ?? job?.fileName ?? null);
  const songQ = songQuery ?? autoQuery;
  useEffect(() => {
    if (!songQ) return;
    let alive = true;
    getSongInfo(songQ)
      .then((song) => alive && setSongFound({ q: songQ, song }))
      .catch(() => alive && setSongFound({ q: songQ, song: null }));
    return () => {
      alive = false;
    };
  }, [songQ]);
  const song = songQ ? (songFound?.q === songQ ? songFound.song : null) : (stored?.details?.song ?? null);
  const songLoading = live && (songQ ? songFound?.q !== songQ : !!libraryId && !stored);

  // The song's lyrics, following the track as it plays. Lyric databases time one
  // release; the vocal stem says where the singing really is in this file.
  const songDuration = result?.duration ?? null;
  // Only for a sure match (artist and title, or a song the person looked up): lyrics of
  // another song with the same title would be worse than none.
  const sureSong = !!song && (song.match === "exact" || !!songQuery);
  const lyricsKey = live && song && sureSong ? `${song.artist}|${song.title}|${songDuration ?? ""}` : null;
  const [lyricsFound, setLyricsFound] = useState<{ key: string; lyrics: Lyrics | null } | null>(null);
  const lyrics = lyricsKey && lyricsFound?.key === lyricsKey ? lyricsFound.lyrics : null;
  useEffect(() => {
    if (!lyricsKey || !song) return;
    let alive = true;
    getLyrics(song.title, song.artist, songDuration)
      .then((l) => {
        if (!alive) return;
        setLyricsFound({ key: lyricsKey, lyrics: l });
        if (l) trackEvent("lyrics_shown", { sync: l.sync });
      })
      .catch(() => alive && setLyricsFound({ key: lyricsKey, lyrics: null }));
    return () => {
      alive = false;
    };
  }, [lyricsKey, song, songDuration]);
  const vocals = player.ready ? player.bufferOf("vocals") : null;
  const lyricsOffset = useMemo(
    () => (lyrics?.lines && vocals ? alignLyrics(lyrics.lines, vocals) : 0),
    [lyrics, vocals],
  );

  const rescore = (g: string) => {
    if (!live) return setGenre(g);
    if (rescoring || g === genre) return;
    if (demo) return setToast("Re-picking needs your own track: upload one to try it");
    if (!canRescore) return setRescoreLocked(true);
    setRescoring(true);
    rescoreAnalysis(id, g)
      .then((j) => {
        setJob(j);
        setToast(`Re-scored for ${g}`);
      })
      .catch((e: Error) => setToast(e.message))
      .finally(() => setRescoring(false));
  };

  // Out to the DAW: the loop as it sounds now (or one stem of it) as a WAV that
  // carries its tempo, length and key, named the way sample packs are.
  const root = keyRoot(track.musicalKey);
  const loopFile = (stem?: StemKey) => {
    if (!result || !player.ready) return null;
    const region = { start: (start / 100) * result.duration, end: (end / 100) * result.duration };
    const blob = player.exportWav(region, stem ? { [stem]: 1 } : gains, barsCount * 4, root);
    if (!blob) return null;
    return { blob, name: loopName({ title: track.title, bars: barsCount, bpm, key: track.musicalKey, part: stem }) };
  };
  const download = () => {
    const f = loopFile();
    if (!f) return;
    downloadFile(f.blob, f.name);
    setToast("Loop downloaded");
  };
  /** Drag the loop (or a stem) out: onto the desktop, a folder or a DAW. */
  const dragLoop = (e: React.DragEvent, stem?: StemKey) => {
    const f = loopFile(stem);
    if (!f) return e.preventDefault();
    dragOut(e, f.blob, f.name);
    trackEvent("loop_dragged", { stem: stem ?? "mix" });
  };
  // The sample folder (your DAW's library): the loop goes straight in, one click.
  const [folder, setFolder] = useState<string | null>(null);
  useEffect(() => {
    void sampleFolder().then((d) => setFolder(d ? d.name || "your folder" : null));
  }, []);
  const sendToFolder = async (choose: boolean) => {
    const f = loopFile();
    if (!f) return;
    if (choose) {
      const dir = await pickSampleFolder();
      if (!dir) return;
      setFolder(dir.name || "your folder");
    }
    try {
      const done = await saveToFolder(f.blob, f.name);
      if (!done) return;
      setFolder(done.folder);
      setToast(`Saved to ${done.folder}: ${done.file}`);
      trackEvent("loop_sent_to_folder");
    } catch {
      setToast("Couldn't write to that folder. Shift-click to pick another.");
    }
  };
  const barPct = ((4 * 60) / bpm / track.duration) * 100;
  /** The bar line nearest a position (in %), when the song's bar lines are known. */
  const snap = (p: number) =>
    barLines.length ? barLines.reduce((a, b) => (Math.abs(b - p) < Math.abs(a - p) ? b : a)) : p;
  /** Move a loop edge one bar earlier (-1) or later (1): onto the next real bar line when known. */
  const nudge = (which: "start" | "end", dir: -1 | 1) => {
    if (barLines.length) {
      const at = which === "start" ? start : end;
      const to = dir > 0 ? barLines.find((x) => x > at + 0.01) : barLines.findLast((x) => x < at - 0.01);
      if (to === undefined) return;
      if (which === "start" && to < end - 0.01) setStart(to);
      if (which === "end" && to > start + 0.01) setEnd(to);
      return;
    }
    const d = dir * barPct;
    if (which === "start") setStart((s) => Math.max(0, Math.min(end - barPct, s + d)));
    else setEnd((e) => Math.min(100, Math.max(start + barPct, e + d)));
  };

  const enterEdit = () => {
    setSnapshot([start, end]);
    navigate(`${basePath}/edit`, { state: { ...state, start, end } });
  };
  const leaveEdit = (keep: boolean) => {
    if (!keep && snapshot) {
      setStart(snapshot[0]);
      setEnd(snapshot[1]);
    }
    navigate(basePath, { state: keep ? { ...state, start, end } : state });
    if (keep) setToast("Loop updated");
  };
  // Saving the sample as it stands (loop points + mix) to the library, on Cloudinary.
  const sampleKey = JSON.stringify([start, end, gains]);
  const [saving, setSaving] = useState<"idle" | "saving" | "error">("idle");
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const isSaved = savedKey === sampleKey;
  const saveToLibrary = async () => {
    if (!result || saving === "saving") return;
    if (isSaved) return navigate("/library");
    if (visitor) {
      // The job stays on the server for an hour: sign up, then land back here to save it.
      trackEvent("signup_prompted", { from: "save" });
      return navigate("/sign-up", { state: { from: basePath } });
    }
    const region = { start: (start / 100) * result.duration, end: (end / 100) * result.duration };
    const sample = player.exportWav(region, gains, barsCount * 4, root);
    if (!sample) return;
    // Each stem of the loop at full level, so the loop can be remixed later (Producer keeps them).
    const stemFiles = keepsStems
      ? Object.fromEntries(STEM_KEYS.map((k) => [k, player.exportWav(region, { [k]: 1 }, barsCount * 4, root) ?? undefined]))
      : {};
    // The song over the same loop, for A/B on the loop's own page.
    const originalWav = hasOriginal ? player.exportWav(region, { original: 1 }, barsCount * 4, root) : null;
    // The loop's bar lines and beats, so its page can draw and click them.
    const downs = new Set(downbeatsOf(grid));
    const inside = (grid?.beats ?? []).filter((t) => t >= region.start - 0.05 && t <= region.end + 0.05);
    const details: Omit<LoopDetails, "original"> = {
      reasons: modified ? [] : result.best.reasons,
      decidedBy: modified ? undefined : result.decided_by,
      score: modified ? undefined : result.best.score,
      mix: gains,
      mixNotes: result.best.mix_notes,
      clicks: clicksRef.current ?? undefined,
      grid: inside.length ? { beats: inside, first_downbeat: Math.max(0, inside.findIndex((t) => downs.has(t))) } : undefined,
      seam: seamNow,
      factors: modified ? undefined : result.best.factors,
      considered: modified ? undefined : result.best.considered,
      editedByHand: modified,
      song,
    };
    setSaving("saving");
    try {
      await saveLoop(
        {
          title: track.title,
          genre: GENRE_ENUM[genre] ?? result.genre,
          start: region.start,
          end: region.end,
          duration: result.duration,
          bpm: Math.round(bpm * 10) / 10,
          key: result.key,
          bars: barsCount,
          reason: modified ? "Loop points set by hand." : result.best.reason,
          loopStems: result.best.loop_stems ?? [],
          peaks: (overview ?? track.bars).map((v) => Math.round(Math.min(100, Math.max(0, v)) * 10) / 10),
        },
        sample,
        stemFiles,
        { details, original: originalWav },
      );
      setSavedKey(sampleKey);
      trackEvent("loop_saved", { genre, bars: barsCount, edited: modified });
      void refreshBilling();
      setSaving("idle");
      setToast("Saved to your library");
    } catch (err) {
      setSaving("error");
      setToast(err instanceof ApiError ? err.message : "Couldn't save the loop");
      setTimeout(() => setSaving("idle"), 2500);
    }
  };

  // A saved loop's page: download the mix as it stands, or remove the loop.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const removeLoop = () => {
    if (!libraryId || deleting) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    setDeleting(true);
    player.pause();
    deleteLoop(libraryId)
      .then(() => {
        void refreshBilling();
        navigate("/library");
      })
      .catch((e: Error) => {
        setDeleting(false);
        setConfirmDelete(false);
        setToast(e.message);
      });
  };

  const save = () => {
    if (libraryId) return download();
    if (edit) return leaveEdit(true);
    if (live) return void saveToLibrary();
    setPlaying(false);
    setToast("Saved to your library");
    setTimeout(() => navigate("/library"), 1000);
  };

  if (live && (loadError || !result)) {
    return (
      <section className="container-page flex min-h-[calc(100vh-4rem)] flex-col justify-center py-12">
        <motion.div variants={fadeUp} className="glass mx-auto w-full max-w-lg rounded-2xl p-8 text-center">
          {loadError ? (
            <>
              <span className="mx-auto grid size-11 place-items-center rounded-full border border-danger/30 bg-danger/10 text-danger">
                <CircleAlert size={20} />
              </span>
              <h1 className="mt-5 text-2xl font-medium tracking-[-.03em]">
                {libraryId ? "This loop isn't available" : "This result isn't available"}
              </h1>
              <p className="mt-3 text-sm leading-6 text-paper/55">
                {loadError}
                {!libraryId && " Results are kept for an hour and cleared when the server restarts."}
              </p>
              <Link to={libraryId ? "/library" : "/upload"} className={`${btn.primary} mt-7`}>
                <ArrowLeft size={16} /> {libraryId ? "Back to your library" : "Analyze a track"}
              </Link>
            </>
          ) : (
            <>
              <AudioWaveform size={24} className="mx-auto animate-pulse text-paper/50" />
              <p className="mt-4 text-sm text-paper/55">Loading your loop…</p>
            </>
          )}
        </motion.div>
      </section>
    );
  }

  return (
    <>
      <section className="container-page pb-36 pt-6 sm:pt-8">
        <motion.div variants={fadeUp}>
          <Link
            to={edit ? basePath : saved || libraryId ? "/library" : "/upload"}
            state={state}
            onClick={(e) => {
              if (edit) {
                e.preventDefault();
                leaveEdit(false);
              }
            }}
            className="group -ml-2 inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-paper/55 transition-colors hover:bg-white/[.05] hover:text-paper"
          >
            <ArrowLeft size={15} />
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={String(edit)} {...swap}>
                {edit ? "Back to result" : saved || libraryId ? "Library" : "New analysis"}
              </motion.span>
            </AnimatePresence>
          </Link>
        </motion.div>

        <motion.div variants={stagger(0.06, 0.05)} className="mt-6 flex flex-wrap items-end justify-between gap-8">
          <div className="min-w-0">
            <motion.div variants={fadeUp}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={String(edit)} {...swap}>
                  <Eyebrow
                    icon={
                      edit ? (
                        <SlidersHorizontal size={13} />
                      ) : libraryId ? (
                        <Library size={13} />
                      ) : (
                        <Check size={13} className="text-mint" />
                      )
                    }
                  >
                    {edit
                      ? "Loop editor"
                      : libraryId
                        ? `In your library${stored ? ` · saved ${ago(stored.createdAt)}` : ""}`
                        : demo
                          ? "Demo analysis"
                          : "Analysis complete"}
                  </Eyebrow>
                </motion.div>
              </AnimatePresence>
            </motion.div>
            <motion.h1
              variants={fadeUp}
              className="mt-4 text-4xl font-medium leading-[1.02] tracking-[-.035em] sm:text-5xl"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span key={String(edit)} className="inline-block" {...swap}>
                  {edit ? (
                    <>
                      Dial in the <Serif>pocket.</Serif>
                    </>
                  ) : libraryId ? (
                    <>
                      Back to your <Serif>moment.</Serif>
                    </>
                  ) : (
                    <>
                      We found your <Serif>moment.</Serif>
                    </>
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.h1>
            <motion.div variants={fadeUp} className="mt-4 flex flex-wrap items-center gap-2 text-sm">
              <span className="truncate text-paper/60">{track.title}</span>
              <span className="size-1 rounded-full bg-paper/20" />
              <span className="flex items-center gap-1.5 rounded-md border border-white/[.08] px-2 py-0.5 text-xs text-paper/70">
                <span className="size-1.5 rounded-full" style={{ background: genreColor[genre] }} />
                {genre}
              </span>
              {showSeam && <SeamBadge ratio={seamNow} />}
            </motion.div>
            {demo && !edit && (
              <motion.p variants={fadeUp} className="mt-3 text-sm text-paper/45">
                A demo on “{DEMO_SONG.title}” by {DEMO_SONG.artist} ({DEMO_SONG.source}).{" "}
                <Link to="/upload" className="text-mint hover:underline">
                  Try it on your own track
                </Link>
              </motion.p>
            )}
          </div>

          <motion.div variants={fadeUp} className="flex items-center gap-4">
            {comparable && <ABSwitch value={ab} onChange={setAb} disabled={!hasOriginal} />}
            {(
              <div className="flex items-center gap-3">
                <span aria-hidden className="hidden items-center gap-1.5 sm:flex">
                  {[0, 1, 2, 3].map((b) => (
                    <motion.span
                      key={b}
                      animate={{
                        opacity: beatInBar === b ? 1 : 0.18,
                        scale: beatInBar === b ? 1.25 : 1,
                      }}
                      transition={{ duration: 0.08 }}
                      className={`rounded-full bg-paper ${b === 0 ? "size-2" : "size-1.5"}`}
                    />
                  ))}
                </span>
                {live && (
                  <MetronomeControl
                    on={metronome}
                    disabled={!player.ready}
                    volume={metronomeVolume}
                    onToggle={toggleMetronome}
                    onVolume={setMetronomeVolume}
                  />
                )}
              </div>
            )}
            {/* The readout and the hint share one slot, as wide as the wider of them,
                so nothing beside it moves when playback starts or stops. */}
            <span className="grid justify-items-end">
              <span aria-hidden={!readout} className={`[grid-area:1/1] self-center ${readout ? "" : "invisible"}`}>
                <Transport beat={Math.max(0, beatIndex)} bars={barsCount} />
              </span>
              <span className={`[grid-area:1/1] self-center text-right ${readout ? "invisible" : ""}`}>
                <span className="block text-sm font-medium">
                  {live && !player.ready ? `Loading audio ${player.loaded}/${player.total}` : "Play loop"}
                </span>
                <span className="mt-0.5 hidden text-xs text-paper/40 sm:block">
                  Press <kbd className="rounded border border-white/[.12] px-1 font-mono text-[10px]">Space</kbd> to toggle
                  {live && (
                    <>
                      {" · "}
                      <kbd className="rounded border border-white/[.12] px-1 font-mono text-[10px]">M</kbd> metronome
                      {comparable && (
                        <>
                          {" · "}
                          <kbd className="rounded border border-white/[.12] px-1 font-mono text-[10px]">A</kbd> compare
                        </>
                      )}
                    </>
                  )}
                </span>
              </span>
            </span>
            <PlayButton
              playing={isPlaying}
              onClick={togglePlay}
              disabled={live && !player.ready}
              label={isPlaying ? "Pause loop" : "Play loop"}
              size={56}
            />
          </motion.div>
        </motion.div>

        <motion.div
          variants={fadeUp}
          className="mt-8"
        >
          <Waveform
            editable={edit}
            label={`CH1 · ${track.title}`}
            start={start}
            end={end}
            bars={track.bars}
            duration={track.duration}
            color={original ? ORIGINAL_COLOR : track.color}
            minLength={barPct}
            playhead={isPlaying || seeked ? pos : null}
            barLines={barLines}
            pulse={pulse}
            onChange={(s, e) => {
              // Edges stick to the song's bar lines, so an edited loop still starts on beat 1.
              const a = snap(s);
              let b = snap(e);
              if (barLines.length && b <= a + 0.01) b = barLines.find((x) => x > a + 0.01) ?? e;
              setStart(a);
              setEnd(b);
            }}
            onSeek={(p) => {
              if (p >= start && p <= end) {
                if (live) player.seek((p / 100) * track.duration);
                else pos.set(p);
                setSeeked(true);
              }
            }}
          />
        </motion.div>

        <AnimatePresence initial={false}>
          {edit && (
            <motion.div
              key="nudge"
              initial={{ height: 0, opacity: 0, marginTop: 0 }}
              animate={{ height: "auto", opacity: 1, marginTop: 12 }}
              exit={{ height: 0, opacity: 0, marginTop: 0 }}
              transition={{ duration: 0.25, ease: easeOutExpo }}
              className="overflow-hidden"
            >
              <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-6">
                  {(["start", "end"] as const).map((w) => (
                    <div key={w} className="flex items-center gap-2">
                      <span className="label-mono w-10">{w}</span>
                      <NudgeButton label={`Move ${w} one bar earlier`} onClick={() => nudge(w, -1)}>
                        <Minus size={13} />
                      </NudgeButton>
                      <span className="relative h-4 w-12 overflow-hidden text-center font-mono text-paper/85">
                        <motion.span
                          key={formatTime(((w === "start" ? start : end) / 100) * track.duration)}
                          initial={{ y: 12, opacity: 0 }}
                          animate={{ y: 0, opacity: 1 }}
                          className="absolute inset-0"
                        >
                          {formatTime(((w === "start" ? start : end) / 100) * track.duration)}
                        </motion.span>
                      </span>
                      <NudgeButton label={`Move ${w} one bar later`} onClick={() => nudge(w, 1)}>
                        <Plus size={13} />
                      </NudgeButton>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={!modified}
                  onClick={() => {
                    setStart(track.aiStart);
                    setEnd(track.aiEnd);
                  }}
                  className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-paper/55 transition-colors hover:bg-white/[.06] hover:text-paper disabled:pointer-events-none disabled:opacity-30"
                >
                  <RotateCcw size={13} />
                  Reset to AI pick
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div
          variants={stagger(0.05, 0.15)}
          className="glass mt-4 grid grid-cols-2 overflow-hidden rounded-xl sm:grid-cols-4"
        >
          <Stat label="Length">
            <Num value={barsCount} /> <span className="text-sm font-normal text-paper/40">bars ·</span>{" "}
            <Num value={loopSeconds} format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }} suffix="s" className="text-sm font-normal text-paper/60" />
          </Stat>
          <Stat label="Tempo">
            <span className="flex items-baseline gap-2">
              <span>
                <Num value={bpm} format={{ maximumFractionDigits: 1 }} />{" "}
                <span className="text-sm font-normal text-paper/40">BPM</span>
              </span>
              {!libraryId && <FeelSwitch feel={feel} onChange={setFeel} />}
            </span>
          </Stat>
          <Stat label="Key">
            <KeyName value={track.musicalKey} className="text-2xl" />
          </Stat>
          <Stat label="Range">
            <span className="font-mono text-base">
              {formatTime((start / 100) * track.duration)}–{formatTime((end / 100) * track.duration)}
            </span>
          </Stat>
        </motion.div>

        <motion.div variants={stagger(0.08, 0.2)} className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
          {/* Why this loop */}
          <motion.div variants={fadeUp} className="glass relative overflow-hidden rounded-2xl p-6 sm:p-7">
            <div className="relative flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Eyebrow icon={<Sparkles size={13} />}>Why this loop</Eyebrow>
                {result?.decided_by && !modified && !stored?.details?.editedByHand && (
                  <Tooltip
                    arrow
                    title={
                      result.decided_by.kind === "ai"
                        ? `Sonoscope AI measured every stem, beat and section, then ${ai} (${result.decided_by.model}) weighed the strongest windows and explained its pick.`
                        : `Sonoscope AI's scoring picked this loop on its own (${result.decided_by.why}).`
                    }
                  >
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[.1] px-2 py-0.5 text-[11px] text-paper/60">
                      <Bot size={12} />
                      Sonoscope AI
                    </span>
                  </Tooltip>
                )}
              </div>
              <AnimatePresence>
                {(modified || stored?.details?.editedByHand) && (
                  <motion.span
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="rounded-md border border-white/[.1] px-2 py-0.5 text-[11px] text-paper/60"
                  >
                    Edited by you
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
            <div className="relative mt-5 min-h-[96px]">
              <AnimatePresence mode="wait" initial={false}>
                <motion.p key={pickKey || genre} {...swap} className="text-lg leading-8 tracking-[-.01em] text-paper/85 sm:text-xl sm:leading-9">
                  {result ? (
                    result.best.reason
                  ) : (
                    <>
                      This section repeats 6 times and has {reasons[genre]} — a strong <Serif>{genre}</Serif> pick.
                    </>
                  )}
                </motion.p>
              </AnimatePresence>
            </div>
            <div className="relative mt-6">
              <div className="flex items-center justify-between text-xs">
                <span className="text-paper/45">{result?.decided_by?.kind === "ai" ? "Genre match" : "Loop confidence"}</span>
                <span className="text-sm text-mint">
                  {modified ? "—" : <Num value={result?.best.score ?? 94} suffix="%" />}
                </span>
              </div>
              <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/[.07]">
                <motion.div
                  className="h-full rounded-full bg-mint"
                  initial={{ width: "0%" }}
                  animate={{ width: modified ? "0%" : `${result?.best.score ?? 94}%` }}
                  transition={{ duration: 1.2, ease: easeOutExpo, delay: modified ? 0 : 0.6 }}
                />
              </div>
            </div>
            <ul className="relative mt-6 space-y-2.5 text-sm text-paper/65">
              {(result?.best.reasons ?? [
                "Starts on a downbeat — no clicks at the seam",
                "Low vocal bleed in the drum stem",
                `Energy matches typical ${genre} arrangements`,
              ]).map((r) => (
                <li key={r} className="flex items-start gap-2.5">
                  <Check size={15} className="mt-0.5 shrink-0 text-mint" />
                  {r}
                </li>
              ))}
            </ul>
            {!modified && result?.best.factors?.length ? (
              <WhyFactors factors={result.best.factors} considered={result.best.considered ?? 0} genre={genre} />
            ) : null}
            {result?.decided_by?.kind === "ai" && result.decided_by.steps.length > 0 && !modified && (
              <div className="relative mt-6">
                <button
                  type="button"
                  onClick={() => setShowSteps((v) => !v)}
                  aria-expanded={showSteps}
                  className="inline-flex items-center gap-1.5 text-xs text-paper/45 transition-colors hover:text-paper/80"
                >
                  How Sonoscope AI decided
                  <motion.span animate={{ rotate: showSteps ? 180 : 0 }} transition={{ duration: 0.2 }} className="grid">
                    <ChevronDown size={13} />
                  </motion.span>
                </button>
                <AnimatePresence initial={false}>
                  {showSteps && (
                    <motion.ol
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.25, ease: easeOutExpo }}
                      className="overflow-hidden"
                    >
                      {result.decided_by.steps.map((step, i) => (
                        <li key={`${i}-${step}`} className="mt-2 flex gap-2.5 text-xs leading-5 text-paper/50">
                          <span className="font-mono text-paper/30">{String(i + 1).padStart(2, "0")}</span>
                          {step}
                        </li>
                      ))}
                    </motion.ol>
                  )}
                </AnimatePresence>
              </div>
            )}
            {!libraryId && (
            <div className="relative mt-6 border-t border-white/[.07] pt-5">
              <p className="label-mono flex items-center gap-2">
                {rescoring ? (ai === "AI" ? "Re-picking…" : `${ai} is re-picking…`) : "Re-score for a different genre"}
                {!canRescore && <Lock size={11} className="text-paper/40" />}
              </p>
              <div className="mt-3.5 flex flex-wrap gap-1.5">
                {genres.map((g) => {
                  const on = genre === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => rescore(g)}
                      disabled={rescoring}
                      aria-pressed={on}
                      className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${on ? "border-white/25 bg-white/[.08] text-paper" : canRescore ? "border-white/[.08] text-paper/55 hover:border-white/[.16] hover:text-paper" : "border-white/[.06] text-paper/35 hover:text-paper/55"} disabled:cursor-wait disabled:opacity-60`}
                    >
                      <span className="size-1.5 rounded-full" style={{ background: genreColor[g] }} />
                      {g}
                    </button>
                  );
                })}
              </div>
              <AnimatePresence initial={false}>
                {!canRescore && rescoreLocked && (
                  <motion.p
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden text-xs leading-5 text-paper/55"
                  >
                    <span className="block pt-3.5">
                      Asking the AI to pick again for another genre comes with Music Lover and Producer.{" "}
                      <Link
                        to={visitor ? "/sign-up" : "/pricing"}
                        state={visitor ? { from: basePath } : undefined}
                        className="text-orchid hover:underline"
                      >
                        {visitor ? "Create an account" : "See plans"}
                      </Link>
                    </span>
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
            )}
          </motion.div>

          {/* Stem mixer */}
          <motion.div variants={fadeUp} className="glass rounded-2xl p-6 sm:p-7">
            <div className="flex items-center justify-between">
              <Eyebrow icon={<SlidersHorizontal size={13} />}>Stem mixer</Eyebrow>
              <AnimatePresence>
                {(solo || muted.length > 0) && (
                  <motion.button
                    type="button"
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 8 }}
                    whileTap={{ scale: 0.9 }}
                    onClick={() => {
                      setSolo(null);
                      setMuted([]);
                    }}
                    className="rounded-md px-2.5 py-1 text-xs text-paper/50 transition-colors hover:bg-white/[.06] hover:text-paper"
                  >
                    {result?.best.mix ? "Full mix" : "Reset"}
                  </motion.button>
                )}
              </AnimatePresence>
            </div>
            {result?.best.mix_notes?.length ? (
              <div className="mt-4 rounded-xl border border-white/[.07] px-4 py-3 text-xs leading-5 text-paper/55">
                <p className="font-medium text-paper/75">
                  {result.decided_by?.kind === "ai" ? `Mixed by ${ai}` : "Auto-mixed"} for {genre}
                </p>
                {result.best.mix_notes.map((n) => (
                  <p key={n}>{n}</p>
                ))}
              </div>
            ) : null}
            <div className="mt-5 space-y-1">
              {stems.map((s) => {
                const on = audible(s) && !original;
                const isMuted = muted.includes(s);
                const c = stemColor[s];
                return (
                  <div
                    key={s}
                    className="flex items-center gap-3 rounded-xl px-2 py-1 transition-colors hover:bg-white/[.025]"
                  >
                    <motion.div animate={{ opacity: on ? 1 : 0.4 }} className="flex min-w-0 flex-1 items-center gap-3">
                      {canDragOut && player.ready && player.tracks.some((t) => t.key === stemKey(s)) ? (
                        <Tooltip title={`Drag the ${stemKey(s)} into your DAW`}>
                          <span
                            draggable
                            onDragStart={(e) => dragLoop(e, stemKey(s))}
                            aria-label={`Drag the ${stemKey(s)} out as a WAV`}
                            className="grid size-8 shrink-0 cursor-grab place-items-center rounded-lg transition-colors active:cursor-grabbing"
                            style={{ background: alpha(c, on ? 0.14 : 0.05), color: on ? c : "rgba(244,241,234,.4)" }}
                          >
                            <IconFor stem={s} size={14} />
                          </span>
                        </Tooltip>
                      ) : (
                        <span
                          className="grid size-8 shrink-0 place-items-center rounded-lg transition-colors"
                          style={{ background: alpha(c, on ? 0.14 : 0.05), color: on ? c : "rgba(244,241,234,.4)" }}
                        >
                          <IconFor stem={s} size={14} />
                        </span>
                      )}
                      <span className="w-14 text-xs text-paper/75">{s}</span>
                      <div className="relative min-w-0 flex-1">
                      <Slider
                        aria-label={`${s} volume`}
                        value={vol[s]}
                        disabled={!on}
                        valueLabelDisplay="auto"
                        onChange={(_, v) => setVol({ ...vol, [s]: v as number })}
                        style={{ "--slider-fill": c, "--slider-glow": alpha(c, 0.55) } as CSSProperties}
                        className="min-w-0 flex-1"
                      />
                        <Meter level={meters[s]} color={c} />
                      </div>
                    </motion.div>
                    {stemKey(s) === "drums" || !player.tracks.some((t) => t.key === stemKey(s)) ? (
                      <span aria-hidden className="size-8 shrink-0" />
                    ) : (
                      <MidiButton
                        stem={stemKey(s)}
                        ready={player.ready}
                        buffer={() => player.bufferOf(stemKey(s))}
                        // The loop as it's set now; a saved loop's audio starts at the loop.
                        start={(start / 100) * track.duration - (stored?.start ?? 0)}
                        end={(end / 100) * track.duration - (stored?.start ?? 0)}
                        bpm={Math.round(bpm * 10) / 10}
                        fileName={loopName({ title: track.title, bars: barsCount, bpm, key: track.musicalKey, part: stemKey(s), ext: "" }).replace(/\.$/, "")}
                        where="loop"
                        onResult={setToast}
                      />
                    )}
                    <Tooltip title={isMuted ? "Unmute" : "Mute"}>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.8 }}
                        aria-label={`${isMuted ? "Unmute" : "Mute"} ${s}`}
                        aria-pressed={isMuted}
                        onClick={() => setMuted((m) => (m.includes(s) ? m.filter((x) => x !== s) : [...m, s]))}
                        animate={{
                          backgroundColor: isMuted ? "rgba(255,138,138,.12)" : "rgba(255,255,255,0)",
                          color: isMuted ? "#ff8a8a" : "rgba(244,241,234,.4)",
                        }}
                        className="grid size-8 place-items-center rounded-lg hover:text-paper"
                      >
                        <AnimatePresence mode="wait" initial={false}>
                          <motion.span
                            key={String(isMuted)}
                            initial={{ scale: 0.4, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.4, opacity: 0 }}
                            transition={{ duration: 0.12 }}
                          >
                            {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                          </motion.span>
                        </AnimatePresence>
                      </motion.button>
                    </Tooltip>
                    <Tooltip title={solo === s ? "Unsolo" : "Solo"}>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.8 }}
                        aria-label={`Solo ${s}`}
                        aria-pressed={solo === s}
                        onClick={() => setSolo((x) => (x === s ? null : s))}
                        animate={{
                          backgroundColor: solo === s ? c : alpha(c, 0),
                          color: solo === s ? "#0a0a0f" : "rgba(244,241,234,.4)",
                        }}
                        className="grid size-8 place-items-center rounded-lg font-mono text-[11px] font-semibold hover:text-paper"
                      >
                        S
                      </motion.button>
                    </Tooltip>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </motion.div>

        {live && !demo && <SongCard song={song} loading={songLoading} onSearch={setSongQuery} />}
        {live && lyrics && result && (
          <motion.div variants={fadeUp} initial="hidden" animate="show" className="mt-6">
            <LyricsView
              lyrics={lyrics}
              getTime={player.position}
              playing={player.isPlaying}
              offset={lyricsOffset}
              loop={[(start / 100) * result.duration, (end / 100) * result.duration]}
              onSeek={(t) => player.seek(t)}
              artwork={song?.artwork}
              className="h-[460px]"
              note={lyrics.lines ? (lyricsOffset ? "Lined up with your track" : "Synced") : null}
            />
          </motion.div>
        )}
      </section>

      <ActionBar>
        <div className="flex h-[72px] items-center justify-between gap-3">
          <p className="hidden items-center gap-2.5 text-sm text-paper/50 sm:flex">
            <Repeat size={15} className="text-paper/45" />
            <span className="text-paper/85">
              <Num value={barsCount} />-bar loop
            </span>
            <span className="size-1 rounded-full bg-paper/20" />
            <span>{genre}</span>
            <span className="size-1 rounded-full bg-paper/20" />
            <span className="font-mono text-xs">
              {formatTime((start / 100) * track.duration)}–{formatTime((end / 100) * track.duration)}
            </span>
          </p>
          <motion.div layout className="flex w-full gap-2.5 sm:w-auto">
            {libraryId ? (
              <motion.button
                layout
                {...press}
                type="button"
                onClick={removeLoop}
                disabled={deleting || !stored}
                className={`${btn.secondary} flex-1 overflow-hidden sm:flex-none ${confirmDelete ? "!border-danger/40 !text-danger" : ""}`}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={deleting ? "deleting" : String(confirmDelete)}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15 }}
                    className="inline-flex items-center gap-2"
                  >
                    {deleting ? <LoaderCircle size={15} className="animate-spin" /> : <Trash2 size={15} />}
                    {deleting ? "Removing…" : confirmDelete ? "Remove for good?" : "Remove"}
                  </motion.span>
                </AnimatePresence>
              </motion.button>
            ) : (
            <motion.button
              layout
              {...press}
              type="button"
              onClick={() => (edit ? leaveEdit(false) : enterEdit())}
              className={`${btn.secondary} flex-1 overflow-hidden sm:flex-none`}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={String(edit)}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  className="inline-flex items-center gap-2"
                >
                  {edit ? (
                    "Cancel"
                  ) : (
                    <>
                      <SlidersHorizontal size={15} /> Adjust loop
                    </>
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.button>
            )}
            {(live || libraryId) && !edit && canDragOut && (
              <Tooltip title="Drag the loop into your DAW, or onto the desktop. It keeps its tempo and key.">
                {/* A plain button: motion's onDragStart is its own gesture, not the browser's drag. */}
                <button
                  type="button"
                  draggable={player.ready}
                  onDragStart={(e) => dragLoop(e)}
                  onClick={() => setToast("Hold and drag this into your DAW")}
                  disabled={!player.ready}
                  aria-label="Drag the loop into your DAW"
                  className={`${btn.secondary} cursor-grab gap-1.5 px-4 active:cursor-grabbing`}
                >
                  <GripVertical size={16} />
                  <span className="max-md:hidden">Drag to DAW</span>
                </button>
              </Tooltip>
            )}
            {(live || libraryId) && !edit && canUseFolder && (
              <Tooltip
                title={
                  folder
                    ? `Save into ${folder}. Shift-click to choose another folder.`
                    : "Save straight into a folder, like your DAW's sample library"
                }
              >
                <motion.button
                  layout
                  {...press}
                  type="button"
                  onClick={(e) => void sendToFolder(e.shiftKey)}
                  disabled={!player.ready}
                  aria-label={folder ? `Save the loop into ${folder}` : "Save the loop into a folder"}
                  className={`${btn.secondary} px-4`}
                >
                  <FolderDown size={16} />
                </motion.button>
              </Tooltip>
            )}
            {live && !edit && !libraryId && (
              <Tooltip title="Download the sample as a WAV">
                <motion.button
                  layout
                  {...press}
                  type="button"
                  onClick={download}
                  aria-label="Download loop"
                  className={`${btn.secondary} px-4`}
                >
                  <Download size={16} />
                </motion.button>
              </Tooltip>
            )}
            <motion.button
              layout
              {...press}
              type="button"
              onClick={save}
              disabled={saving === "saving" || (!!libraryId && !player.ready)}
              aria-busy={saving === "saving"}
              className={`${btn.primary} relative flex-1 overflow-hidden sm:flex-none`}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={libraryId ? "library" : edit ? "edit" : live ? (isSaved ? "saved" : saving) : "demo"}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.15 }}
                  className="inline-flex items-center gap-2"
                >
                  {libraryId ? (
                    <>
                      <Download size={16} /> Download WAV
                    </>
                  ) : edit ? (
                    <>
                      <Save size={16} /> Save loop
                    </>
                  ) : !live ? (
                    <>
                      <Save size={16} /> {saved ? "Update loop" : "Save to library"}
                    </>
                  ) : isSaved ? (
                    <>
                      <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={bouncy} className="inline-flex">
                        <Check size={16} />
                      </motion.span>
                      In your library
                    </>
                  ) : saving === "saving" ? (
                    <>
                      <LoaderCircle size={16} className="animate-spin" /> Saving…
                    </>
                  ) : (
                    <>
                      <Save size={16} /> {saving === "error" ? "Try again" : visitor ? "Sign up to save" : "Save to library"}
                    </>
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.button>
          </motion.div>
        </div>
      </ActionBar>

      <Toast message={toast} />
    </>
  );
}
