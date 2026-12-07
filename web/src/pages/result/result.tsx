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
  Download,
  Metronome,
  Minus,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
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
import { GENRE_ENUM, GENRE_LABEL, aiName, downbeatsOf, getAnalysis, rescoreAnalysis, scaleGrid, type AnalyzeJob, type Feel } from "../../lib/analyze-api";
import { STEM_KEYS, type StemKey } from "../../lib/stems-api";
import { useStemPlayer } from "../../lib/use-stem-player";
import { saveLoop } from "../../lib/library-api";
import { SEAM_JUMP, SEAM_SMOOTH } from "../../lib/seam";
import { ApiError } from "../../lib/api";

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
function ABSwitch({ value, onChange }: { value: "sample" | "original"; onChange: (v: "sample" | "original") => void }) {
  const opts = [
    { v: "sample" as const, label: "Sample", hint: "Your sample: the stems at your mix (A)" },
    { v: "original" as const, label: "Original", hint: "The song as it was, same loop (A)" },
  ];
  return (
    <div role="radiogroup" aria-label="Compare with the original" className="flex rounded-full border border-white/[.1] bg-white/[.03] p-1">
      {opts.map(({ v, label, hint }) => {
        const on = value === v;
        return (
          <Tooltip key={v} title={hint} describeChild>
            <motion.button
              type="button"
              role="radio"
              aria-checked={on}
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
  const saved = fakeLibrary.find((x) => x.id === id);
  const libIndex = saved ? fakeLibrary.indexOf(saved) : 0;
  // Demo loops (library + "sonoscope-demo") are simulated; anything else is a real analysis job.
  const live = !saved && id !== "sonoscope-demo";

  const [job, setJob] = useState<AnalyzeJob | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rescoring, setRescoring] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  useEffect(() => {
    if (!live) return;
    let alive = true;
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
  }, [live, id]);
  const result = job?.result ?? null;
  /** "Gemini" or "Claude" when an AI picked this loop. */
  const ai = aiName(result?.decided_by);

  // Real playback: the six stems, looped on the selected region (see useStemPlayer).
  const jobFiles = job?.files ?? null;
  const sources = useMemo(
    // Plus the song itself (decoded and trimmed exactly like the stems, so
    // sample-aligned with them) for A/B against the sample.
    () =>
      jobFiles
        ? [...STEM_KEYS.map((k) => ({ key: k, data: jobFiles.stems[k] })), { key: "original", data: jobFiles.mix }]
        : null,
    [jobFiles],
  );
  const player = useStemPlayer(live ? sources : null);

  // Whole-song overview for the waveform: the loudest stem in each slice.
  const overview = useMemo(() => {
    const list = player.tracks.filter((t) => t.key !== "original");
    if (!player.ready || !list.length) return null;
    const n = list[0].peaks.length;
    const peaks = Array.from({ length: n }, (_, i) => Math.max(...list.map((t) => t.peaks[i] ?? 0)));
    // Peaks are scaled to the loudest track, the original: scale back to the stems' own.
    const top = Math.max(1, ...peaks);
    return peaks.map((p) => (p / top) * 100);
  }, [player.ready, player.tracks]);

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
  // Peaks on every beat (fully on downbeats) and decays: the loop region breathes with it.
  const pulse = useMotionValue(0);
  // Each stem's live level, post-fader (0-1), for the mixer's meters.
  const [meters] = useState(() => Object.fromEntries(stems.map((s) => [s, motionValue(0)])) as Record<string, MotionValue<number>>);
  const clicksRef = useRef<number[] | null>(null);
  const levelsRef = useRef<Record<string, number>>({}); // each stem's fader, 0 when muted (demo meters)
  // Half or double the detected tempo, when the analysis heard the pulse an octave off.
  const [feel, setFeel] = useState<Feel>(1);
  // A/B against the original song (see the gains below).
  const hasOriginal = live && player.ready && player.tracks.some((t) => t.key === "original");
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
  const togglePlay = () => {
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
    original ? { ...Object.fromEntries(stems.map((s) => [stemKey(s), 0])), original: 1 } : { ...gains, original: 0 },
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
    if (!live || !playerReady || !result || !seamLines) return;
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
  }, [live, playerReady, result, seamLines, bpm, gainsKey, seamKey, measureSeam]);
  const seamNow = seam?.key === seamKey ? seam.ratio : null;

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

  const rescore = (g: string) => {
    if (!live) return setGenre(g);
    if (rescoring || g === genre) return;
    setRescoring(true);
    rescoreAnalysis(id, g)
      .then((j) => {
        setJob(j);
        setToast(`Re-scored for ${g}`);
      })
      .catch((e: Error) => setToast(e.message))
      .finally(() => setRescoring(false));
  };

  const download = () => {
    if (!result) return;
    const blob = player.exportWav(
      { start: (start / 100) * result.duration, end: (end / 100) * result.duration },
      gains,
      barsCount * 4,
    );
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${track.title.replace(/\.[^.]+$/, "")} - ${barsCount}-bar loop.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast("Loop downloaded");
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
    const region = { start: (start / 100) * result.duration, end: (end / 100) * result.duration };
    const sample = player.exportWav(region, gains, barsCount * 4);
    if (!sample) return;
    // Each stem of the loop at full level, so the loop can be remixed later.
    const stemFiles = Object.fromEntries(STEM_KEYS.map((k) => [k, player.exportWav(region, { [k]: 1 }, barsCount * 4) ?? undefined]));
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
      );
      setSavedKey(sampleKey);
      setSaving("idle");
      setToast("Saved to your library");
    } catch (err) {
      setSaving("error");
      setToast(err instanceof ApiError ? err.message : "Couldn't save the loop");
      setTimeout(() => setSaving("idle"), 2500);
    }
  };

  const save = () => {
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
              <h1 className="mt-5 text-2xl font-medium tracking-[-.03em]">This result isn't available</h1>
              <p className="mt-3 text-sm leading-6 text-paper/55">
                {loadError} Results are kept for an hour and cleared when the server restarts.
              </p>
              <Link to="/upload" className={`${btn.primary} mt-7`}>
                <ArrowLeft size={16} /> Analyze a track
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
            to={edit ? basePath : saved ? "/library" : "/upload"}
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
                {edit ? "Back to result" : saved ? "Library" : "New analysis"}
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
                      ) : (
                        <Check size={13} className="text-mint" />
                      )
                    }
                  >
                    {edit ? "Loop editor" : "Analysis complete"}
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
              {live && playerReady && seamLines && <SeamBadge ratio={seamNow} />}
            </motion.div>
          </div>

          <motion.div variants={fadeUp} className="flex items-center gap-4">
            {hasOriginal && <ABSwitch value={ab} onChange={setAb} />}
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
                <Tooltip title={metronome ? "Metronome on (M)" : "Metronome off (M)"}>
                  <button
                    type="button"
                    onClick={toggleMetronome}
                    disabled={!player.ready}
                    aria-label="Metronome"
                    aria-pressed={metronome}
                    className={`grid size-10 place-items-center rounded-full border transition-colors disabled:opacity-40 ${metronome ? "border-white/25 bg-white/[.1] text-paper" : "border-white/[.1] text-paper/55 hover:border-white/20 hover:text-paper"}`}
                  >
                    <Metronome size={17} />
                  </button>
                </Tooltip>
                )}
                <AnimatePresence initial={false}>
                  {metronome && (
                    <motion.div
                      initial={{ opacity: 0, width: 0 }}
                      animate={{ opacity: 1, width: 88 }}
                      exit={{ opacity: 0, width: 0 }}
                      className="overflow-hidden px-1"
                    >
                      <Slider
                        aria-label="Metronome volume"
                        value={metronomeVolume}
                        onChange={(_, v) => setMetronomeVolume(v as number)}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
            {isPlaying && beatIndex >= 0 ? (
              <Transport beat={beatIndex} bars={barsCount} />
            ) : (
            <span className="text-right">
              <span className="block text-sm font-medium">
                {live && !player.ready ? `Loading audio ${player.loaded}/${player.total}` : "Play loop"}
              </span>
              <span className="mt-0.5 hidden text-xs text-paper/40 sm:block">
                Press <kbd className="rounded border border-white/[.12] px-1 font-mono text-[10px]">Space</kbd> to toggle
                {live && (
                  <>
                    {" · "}
                    <kbd className="rounded border border-white/[.12] px-1 font-mono text-[10px]">M</kbd> metronome
                    {hasOriginal && (
                      <>
                        {" · "}
                        <kbd className="rounded border border-white/[.12] px-1 font-mono text-[10px]">A</kbd> compare
                      </>
                    )}
                  </>
                )}
              </span>
            </span>
            )}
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
              <FeelSwitch feel={feel} onChange={setFeel} />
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
                {result?.decided_by && (
                  <Tooltip
                    arrow
                    title={
                      result.decided_by.kind === "ai"
                        ? `Picked and explained by ${ai} (${result.decided_by.model}), from the measured stems, beats and sections`
                        : `Rule-based pick: ${result.decided_by.why}`
                    }
                  >
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[.1] px-2 py-0.5 text-[11px] text-paper/60">
                      <Bot size={12} />
                      {result.decided_by.kind === "ai" ? `Chosen by ${ai}` : "Rule-based"}
                    </span>
                  </Tooltip>
                )}
              </div>
              <AnimatePresence>
                {modified && (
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
            {result?.decided_by?.kind === "ai" && result.decided_by.steps.length > 0 && (
              <div className="relative mt-6">
                <button
                  type="button"
                  onClick={() => setShowSteps((v) => !v)}
                  aria-expanded={showSteps}
                  className="inline-flex items-center gap-1.5 text-xs text-paper/45 transition-colors hover:text-paper/80"
                >
                  How {ai} decided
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
            <div className="relative mt-6 border-t border-white/[.07] pt-5">
              <p className="label-mono">
                {rescoring ? (ai === "AI" ? "Re-picking…" : `${ai} is re-picking…`) : "Re-score for a different genre"}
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
                      className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${on ? "border-white/25 bg-white/[.08] text-paper" : "border-white/[.08] text-paper/55 hover:border-white/[.16] hover:text-paper"} disabled:cursor-wait disabled:opacity-60`}
                    >
                      <span className="size-1.5 rounded-full" style={{ background: genreColor[g] }} />
                      {g}
                    </button>
                  );
                })}
              </div>
            </div>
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
                      <span
                        className="grid size-8 shrink-0 place-items-center rounded-lg transition-colors"
                        style={{ background: alpha(c, on ? 0.14 : 0.05), color: on ? c : "rgba(244,241,234,.4)" }}
                      >
                        <IconFor stem={s} size={14} />
                      </span>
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
            {live && !edit && (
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
              disabled={saving === "saving"}
              aria-busy={saving === "saving"}
              className={`${btn.primary} relative flex-1 overflow-hidden sm:flex-none`}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={edit ? "edit" : live ? (isSaved ? "saved" : saving) : "demo"}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.15 }}
                  className="inline-flex items-center gap-2"
                >
                  {edit ? (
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
                      <Save size={16} /> {saving === "error" ? "Try again" : "Save to library"}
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
