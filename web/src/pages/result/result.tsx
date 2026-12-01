import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useAnimationFrame, useMotionValue } from "motion/react";
import Slider from "@mui/material/Slider";
import Tooltip from "@mui/material/Tooltip";
import {
  ArrowLeft,
  Check,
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
import { ActionBar, EqBars, Eyebrow, IconFor, Num, PlayButton, Toast } from "../../components/ui";
import { btn } from "../../lib/styles";
import {
  alpha,
  demoWave,
  fakeLibrary,
  fallbackWave,
  formatTime,
  genreColor,
  genres,
  palette,
  stemColor,
  stems,
} from "../../lib/sonoscope";
import { ease, fadeUp, stagger } from "../../lib/motion";
import type { AnalysisState } from "../processing/processing";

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
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.15, ease },
};

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <motion.div variants={fadeUp} className="surface rounded-xl px-4 py-3.5">
      <p className="text-xs text-paper/45">{label}</p>
      <div className="mt-1 text-lg font-semibold tracking-[-.01em] text-paper/90">{children}</div>
    </motion.div>
  );
}

function NudgeButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip title={label}>
      <button type="button" aria-label={label} onClick={onClick} className={`${btn.icon} bg-white/[.05]`}>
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

  const track = useMemo(() => {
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
      color: saved?.color ?? palette.brand,
    };
  }, [saved, libIndex, state.duration, state.fileName, state.bars]);

  const [genre, setGenre] = useState(saved?.genre ?? state.genre ?? "Hip-Hop");
  const [start, setStart] = useState(state.start ?? track.aiStart);
  const [end, setEnd] = useState(state.end ?? track.aiEnd);
  const [snapshot, setSnapshot] = useState<[number, number] | null>(null);
  const [playing, setPlaying] = useState(false);
  // Playhead lives in a MotionValue: playback never re-renders the page.
  const pos = useMotionValue(state.start ?? track.aiStart);
  const [seeked, setSeeked] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [muted, setMuted] = useState<string[]>(["Vocals"]);
  const [solo, setSolo] = useState<string | null>(null);
  const [vol, setVol] = useState<Record<string, number>>({
    Vocals: 70,
    Drums: 86,
    Bass: 78,
    Guitar: 58,
    Piano: 46,
    Other: 32,
  });

  // Simulated playback, in real time, looping inside the selected region.
  useAnimationFrame((_, delta) => {
    if (!playing) return;
    const next = pos.get() + (delta / 1000 / track.duration) * 100;
    pos.set(next > end || next < start ? start : next);
  });
  // Keep the playhead inside the loop when its edges move.
  useEffect(() => {
    const v = pos.get();
    if (v < start || v > end) pos.set(start);
  }, [start, end, pos]);
  const togglePlay = () => {
    setPlaying((p) => !p);
    setSeeked(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.code === "Space" && !el.closest("input,button,[role=slider]")) {
        e.preventDefault();
        togglePlay();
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
  const barsCount = Math.max(1, Math.round((loopSeconds * track.bpm) / 60 / 4));
  const modified = Math.abs(start - track.aiStart) > 0.5 || Math.abs(end - track.aiEnd) > 0.5;
  const audible = (s: string) => (solo ? solo === s : !muted.includes(s));
  const barPct = ((4 * 60) / track.bpm / track.duration) * 100;
  const nudge = (which: "start" | "end", d: number) =>
    which === "start"
      ? setStart((s) => Math.max(0, Math.min(end - barPct, s + d)))
      : setEnd((e) => Math.min(100, Math.max(start + barPct, e + d)));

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
  const save = () => {
    if (edit) return leaveEdit(true);
    setPlaying(false);
    setToast("Saved to your library");
    setTimeout(() => navigate("/library"), 1000);
  };

  return (
    <>
      <section className="container-app pb-40 pt-8 sm:pt-10">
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
            className="inline-flex items-center gap-1.5 text-sm text-paper/55 transition-colors hover:text-paper"
          >
            <ArrowLeft size={15} />
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={String(edit)} {...swap}>
                {edit ? "Back to result" : saved ? "Library" : "New analysis"}
              </motion.span>
            </AnimatePresence>
          </Link>
        </motion.div>

        <motion.div variants={stagger(0.05)} className="mt-6 flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <motion.div variants={fadeUp}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={String(edit)} {...swap}>
                  <Eyebrow icon={edit ? <SlidersHorizontal size={13} /> : <Sparkles size={13} />}>
                    {edit ? "Loop editor" : "Analysis complete"}
                  </Eyebrow>
                </motion.div>
              </AnimatePresence>
            </motion.div>
            <motion.h1
              variants={fadeUp}
              className="mt-3 text-3xl font-semibold tracking-[-.02em] sm:text-4xl"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span key={String(edit)} className="inline-block" {...swap}>
                  {edit ? "Adjust your loop" : "Here's your loop"}
                </motion.span>
              </AnimatePresence>
            </motion.h1>
            <motion.div variants={fadeUp} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <span className="truncate text-paper/60">{track.title}</span>
              <span className="text-paper/25">·</span>
              <span className="flex items-center gap-1.5 text-paper/70">
                <span className="size-1.5 rounded-full" style={{ background: genreColor[genre] }} />
                {genre}
              </span>
            </motion.div>
          </div>

          <motion.div variants={fadeUp} className="flex items-center gap-3">
            <span className="text-right">
              <span className="block text-sm font-medium">{playing ? "Playing loop" : "Play loop"}</span>
              <span className="mt-0.5 hidden text-xs text-paper/40 sm:block">Space to toggle</span>
            </span>
            <PlayButton
              playing={playing}
              onClick={togglePlay}
              label={playing ? "Pause loop" : "Play loop"}
              size={48}
            />
          </motion.div>
        </motion.div>

        <motion.div variants={fadeUp} className="mt-8">
          <Waveform
            editable={edit}
            label={track.title}
            start={start}
            end={end}
            bars={track.bars}
            duration={track.duration}
            color={track.color}
            minLength={barPct}
            playhead={playing || seeked ? pos : null}
            onChange={(s, e) => {
              setStart(s);
              setEnd(e);
            }}
            onSeek={(p) => {
              if (p >= start && p <= end) {
                pos.set(p);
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
              transition={{ duration: 0.2, ease }}
              className="overflow-hidden"
            >
              <div className="surface flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-6">
                  {(["start", "end"] as const).map((w) => (
                    <div key={w} className="flex items-center gap-2">
                      <span className="w-9 capitalize text-paper/45">{w}</span>
                      <NudgeButton label={`Move ${w} one bar earlier`} onClick={() => nudge(w, -barPct)}>
                        <Minus size={13} />
                      </NudgeButton>
                      <span className="w-12 text-center font-mono tabular-nums text-paper/85">
                        {formatTime(((w === "start" ? start : end) / 100) * track.duration)}
                      </span>
                      <NudgeButton label={`Move ${w} one bar later`} onClick={() => nudge(w, barPct)}>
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
                  className={`${btn.ghost} h-8 text-xs`}
                >
                  <RotateCcw size={13} /> Reset to AI pick
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div variants={stagger(0.04)} className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Length">
            <Num value={barsCount} /> <span className="text-sm font-normal text-paper/40">bars ·</span>{" "}
            <Num value={loopSeconds} format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }} suffix="s" className="text-sm font-normal text-paper/60" />
          </Stat>
          <Stat label="Tempo">
            <Num value={track.bpm} /> <span className="text-sm font-normal text-paper/40">BPM</span>
          </Stat>
          <Stat label="Key">
            {track.musicalKey}
          </Stat>
          <Stat label="Range">
            <span className="font-mono text-base">
              {formatTime((start / 100) * track.duration)}–{formatTime((end / 100) * track.duration)}
            </span>
          </Stat>
        </motion.div>

        <motion.div variants={stagger(0.05)} className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
          {/* Why this loop */}
          <motion.div variants={fadeUp} className="surface rounded-xl p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-medium">Why this loop</h2>
              {modified && (
                <span className="rounded-md bg-white/[.07] px-2 py-0.5 text-xs text-paper/60">Edited by you</span>
              )}
            </div>
            <div className="mt-3 min-h-[84px]">
              <AnimatePresence mode="wait" initial={false}>
                <motion.p key={genre} {...swap} className="text-lg leading-8 text-paper/80">
                  This section repeats 6 times and has {reasons[genre]}, a strong {genre} pick.
                </motion.p>
              </AnimatePresence>
            </div>
            <div className="mt-5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-paper/50">Loop confidence</span>
                <span className="text-sm font-medium text-paper/85">
                  {modified ? "—" : <Num value={94} suffix="%" />}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[.07]">
                <motion.div
                  className="h-full rounded-full bg-success"
                  initial={{ width: "0%" }}
                  animate={{ width: modified ? "0%" : "94%" }}
                  transition={{ duration: 0.6, ease }}
                />
              </div>
            </div>
            <ul className="mt-6 space-y-2 text-sm text-paper/65">
              {[
                "Starts on a downbeat — no clicks at the seam",
                "Low vocal bleed in the drum stem",
                `Energy matches typical ${genre} arrangements`,
              ].map((r) => (
                <li key={r} className="flex items-start gap-2.5">
                  <Check size={15} className="mt-0.5 shrink-0 text-success" />
                  {r}
                </li>
              ))}
            </ul>
            <div className="mt-6 border-t border-white/[.07] pt-5">
              <p className="text-xs text-paper/50">Re-score for a different genre</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {genres.map((g) => {
                  const on = genre === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGenre(g)}
                      aria-pressed={on}
                      className={`rounded-md border px-3 py-1.5 text-xs transition-colors ${on ? "border-paper bg-paper font-medium text-on-accent" : "border-white/10 text-paper/60 hover:border-white/25 hover:text-paper"}`}
                    >
                      {g}
                    </button>
                  );
                })}
              </div>
            </div>
          </motion.div>

          {/* Stem mixer */}
          <motion.div variants={fadeUp} className="surface rounded-xl p-6">
            <div className="flex h-7 items-center justify-between">
              <h2 className="font-medium">Stem mixer</h2>
              {(solo || muted.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setSolo(null);
                    setMuted([]);
                  }}
                  className={`${btn.ghost} h-7 text-xs`}
                >
                  Reset
                </button>
              )}
            </div>
            <div className="mt-4 space-y-0.5">
              {stems.map((s) => {
                const on = audible(s);
                const isMuted = muted.includes(s);
                const c = stemColor[s];
                return (
                  <div key={s} className="flex items-center gap-3 rounded-lg px-1.5 py-1">
                    <div className={`flex min-w-0 flex-1 items-center gap-3 transition-opacity ${on ? "" : "opacity-40"}`}>
                      <span
                        className="grid size-7 shrink-0 place-items-center rounded-md"
                        style={{ background: alpha(c, 0.12), color: c }}
                      >
                        <IconFor stem={s} size={14} />
                      </span>
                      <span className="flex w-16 items-center gap-1.5 text-xs text-paper/75">
                        {s}
                        {playing && on && (
                          <span style={{ color: c }}>
                            <EqBars count={3} className="h-2" barClassName="w-[2px]" />
                          </span>
                        )}
                      </span>
                      <Slider
                        aria-label={`${s} volume`}
                        value={vol[s]}
                        disabled={!on}
                        valueLabelDisplay="auto"
                        onChange={(_, v) => setVol({ ...vol, [s]: v as number })}
                        style={{ "--slider-fill": c } as CSSProperties}
                        className="min-w-0 flex-1"
                      />
                    </div>
                    <Tooltip title={isMuted ? "Unmute" : "Mute"}>
                      <button
                        type="button"
                        aria-label={`${isMuted ? "Unmute" : "Mute"} ${s}`}
                        aria-pressed={isMuted}
                        onClick={() => setMuted((m) => (m.includes(s) ? m.filter((x) => x !== s) : [...m, s]))}
                        className={`${btn.iconBase} ${isMuted ? "bg-danger/15 text-danger" : "text-paper/50 hover:bg-white/[.07] hover:text-paper"}`}
                      >
                        {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                      </button>
                    </Tooltip>
                    <Tooltip title={solo === s ? "Unsolo" : "Solo"}>
                      <button
                        type="button"
                        aria-label={`Solo ${s}`}
                        aria-pressed={solo === s}
                        onClick={() => setSolo((x) => (x === s ? null : s))}
                        className={`${btn.iconBase} text-[11px] font-semibold ${solo === s ? "bg-paper text-on-accent" : "text-paper/50 hover:bg-white/[.07] hover:text-paper"}`}
                      >
                        S
                      </button>
                    </Tooltip>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </motion.div>
      </section>

      <ActionBar width="max-w-4xl">
        <div className="flex items-center justify-between gap-3 p-2.5 pl-4">
          <p className="hidden items-center gap-2 text-sm text-paper/55 sm:flex">
            <Repeat size={15} />
            <span className="text-paper/85">
              <Num value={barsCount} />
              -bar loop
            </span>
            <span className="text-paper/25">·</span>
            <span style={{ color: genreColor[genre] }}>{genre}</span>
          </p>
          <div className="flex w-full gap-2 sm:w-auto">
            <button
              type="button"
              onClick={() => (edit ? leaveEdit(false) : enterEdit())}
              className={`${btn.secondary} flex-1 sm:flex-none`}
            >
              {edit ? (
                "Cancel"
              ) : (
                <>
                  <SlidersHorizontal size={15} /> Adjust loop
                </>
              )}
            </button>
            <button type="button" onClick={save} className={`${btn.primary} flex-1 sm:flex-none`}>
              <Save size={15} />
              {edit ? "Save loop" : saved ? "Update loop" : "Save to library"}
            </button>
          </div>
        </div>
      </ActionBar>

      <Toast message={toast} />
    </>
  );
}
