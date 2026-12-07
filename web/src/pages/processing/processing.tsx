import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useSpring } from "motion/react";
import { Check, FileAudio, LoaderCircle } from "lucide-react";
import { Waveform } from "../../components/waveform";
import { Eyebrow, Num, Serif } from "../../components/ui";
import { btn } from "../../lib/styles";
import { alpha, demoWave, formatTime, genreColor, palette } from "../../lib/sonoscope";
import { fadeUp, stagger } from "../../lib/motion";

export type AnalysisState = {
  genre?: string;
  fileName?: string;
  duration?: number;
  bars?: number[] | null;
};

const PLACEHOLDER_WAVE = demoWave(7, 120);

export default function ProcessingPage() {
  const navigate = useNavigate();
  const rawState = useLocation().state as AnalysisState | null;
  const state = useMemo(() => rawState ?? {}, [rawState]);
  const genre = state.genre ?? "Hip-Hop";
  const [p, setP] = useState(4);

  // Drives both the progress bar and the scan across the waveform, without re-renders.
  const smooth = useSpring(4, { stiffness: 60, damping: 20 });
  useEffect(() => smooth.set(p), [p, smooth]);

  const stages = [
    { at: 0, label: "Separating stems", detail: "Vocals, drums, bass, guitar, piano, other" },
    { at: 30, label: "Mapping repetition", detail: "Finding the sections that recur" },
    { at: 60, label: "Scoring loops", detail: "Energy, groove and how cleanly it repeats" },
    { at: 85, label: `Matching ${genre}`, detail: "Picking the best fit and a starting mix" },
  ];

  useEffect(() => {
    fetch("/api/analyze", { method: "POST" }).catch(() => {});
    const id = setInterval(() => setP((v) => Math.min(100, v + 3 + Math.random() * 4)), 220);
    return () => clearInterval(id);
  }, []);

  const done = p >= 100;
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => navigate("/result/sonoscope-demo", { replace: true, state }), 1100);
    return () => clearTimeout(t);
  }, [done, navigate, state]);

  const current = stages.findLastIndex((s) => p >= s.at);
  const accent = genreColor[genre];

  return (
    <section className="container-page flex min-h-[calc(100vh-4rem)] flex-col justify-center py-12">
      <motion.div variants={stagger(0.08)} className="mx-auto w-full max-w-2xl">
        <motion.div variants={fadeUp}>
          <Eyebrow>{done ? "Analysis complete" : "Analyzing"}</Eyebrow>
        </motion.div>
        <motion.h1 variants={fadeUp} className="mt-4 text-4xl font-medium tracking-[-.035em] sm:text-5xl">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={String(done)}
              className="inline-block"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              {done ? (
                <>
                  Your loop is <Serif>ready.</Serif>
                </>
              ) : (
                <>
                  Finding the <Serif>pocket.</Serif>
                </>
              )}
            </motion.span>
          </AnimatePresence>
        </motion.h1>
        <motion.p variants={fadeUp} className="mt-3 text-paper/50">
          This usually takes under a minute. You can leave this tab open.
        </motion.p>

        <motion.div variants={fadeUp} className="glass mt-10 rounded-2xl">
          {/* Track */}
          <div className="flex items-center gap-3 border-b border-white/[.06] px-5 py-4">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-lg"
              style={{ background: alpha(accent, 0.14), color: accent }}
            >
              <FileAudio size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-paper/90">{state.fileName ?? "Your track"}</p>
              <p className="mt-0.5 text-xs text-paper/45">
                {genre}
                {state.duration ? ` · ${formatTime(state.duration)}` : ""}
              </p>
            </div>
            <span className="text-2xl font-medium leading-none tracking-[-.03em] text-paper/90">
              <Num value={Math.floor(p)} suffix="%" />
            </span>
          </div>

          <div className="px-5 pb-5 pt-4">
            <Waveform
              compact
              framed={false}
              bars={state.bars ?? PLACEHOLDER_WAVE}
              start={0}
              end={100}
              duration={state.duration || 1}
              color={palette.mint}
              playhead={smooth}
            />
            <div
              role="progressbar"
              aria-label="Analysis progress"
              aria-valuenow={Math.floor(p)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="sr-only"
            />
          </div>

          {/* Stages */}
          <ol className="divide-y divide-white/[.06] border-t border-white/[.06]">
            {stages.map((s, i) => {
              const isDone = i < current || done;
              const active = i === current && !done;
              return (
                <li key={s.at} className="flex items-center gap-3.5 px-5 py-3.5">
                  <span
                    className={`grid size-6 shrink-0 place-items-center rounded-full border transition-colors ${isDone ? "border-mint/40 bg-mint/10 text-mint" : active ? "border-white/20 text-paper/80" : "border-white/[.1] text-paper/25"}`}
                  >
                    {isDone ? (
                      <Check size={13} strokeWidth={2.5} />
                    ) : active ? (
                      <LoaderCircle size={13} className="animate-spin" />
                    ) : (
                      <span className="size-1 rounded-full bg-current" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm transition-colors ${isDone || active ? "text-paper/90" : "text-paper/40"}`}>
                      {s.label}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-paper/35">{s.detail}</p>
                  </div>
                  <span className="hidden font-mono text-[11px] text-paper/30 sm:block">
                    {isDone ? "Done" : active ? "In progress" : "Queued"}
                  </span>
                </li>
              );
            })}
          </ol>
        </motion.div>

        <motion.div variants={fadeUp} className="mt-5 flex items-center justify-between">
          <p className="text-xs text-paper/35">{done ? "Opening your loop…" : "Stems and loops are kept private to your account."}</p>
          <button type="button" onClick={() => navigate("/upload")} className={btn.ghost}>
            Cancel
          </button>
        </motion.div>
      </motion.div>
    </section>
  );
}
