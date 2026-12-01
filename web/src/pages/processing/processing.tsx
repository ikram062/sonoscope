import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { motion, useSpring, useTransform } from "motion/react";
import { Check } from "lucide-react";
import { Num } from "../../components/ui";
import { btn } from "../../lib/styles";
import { genreColor } from "../../lib/sonoscope";
import { fadeUp } from "../../lib/motion";

export type AnalysisState = {
  genre?: string;
  fileName?: string;
  duration?: number;
  bars?: number[] | null;
};

export default function ProcessingPage() {
  const navigate = useNavigate();
  const rawState = useLocation().state as AnalysisState | null;
  const state = useMemo(() => rawState ?? {}, [rawState]);
  const genre = state.genre ?? "Hip-Hop";
  const [p, setP] = useState(4);

  const smooth = useSpring(4, { stiffness: 60, damping: 20 });
  const width = useTransform(smooth, (v) => `${v}%`);
  useEffect(() => smooth.set(p), [p, smooth]);

  const stages = [
    { at: 0, label: "Separating stems", detail: "Vocals, drums, bass, keys" },
    { at: 30, label: "Mapping repetition", detail: "Finding sections that recur" },
    { at: 60, label: "Scoring loops", detail: "Energy, groove, cleanliness" },
    { at: 85, label: `Matching ${genre}`, detail: "Picking the best fit" },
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

  return (
    <section className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-xl flex-col justify-center px-5 py-16">
      <motion.div variants={fadeUp} className="surface rounded-xl p-6 sm:p-8">
        <p className="text-sm text-paper/50">
          <span className="truncate">{state.fileName ?? "Your track"}</span>
          <span className="mx-2 text-paper/25">·</span>
          <span style={{ color: genreColor[genre] }}>{genre}</span>
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-[-.02em]">
          {done ? "Your loop is ready" : "Analyzing your track"}
        </h1>

        <div className="mt-8 flex items-baseline justify-between text-sm">
          <span className="text-paper/60">{done ? "Opening your result…" : stages[current].label + "…"}</span>
          <Num value={Math.floor(p)} suffix="%" className="font-medium text-paper/85" />
        </div>
        <div
          role="progressbar"
          aria-valuenow={Math.floor(p)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/[.07]"
        >
          <motion.div className="h-full rounded-full bg-brand" style={{ width }} />
        </div>

        <ol className="mt-8 space-y-3.5">
          {stages.map((s, i) => {
            const isDone = i < current || done;
            const active = i === current && !done;
            return (
              <li key={i} className="flex items-start gap-3">
                <span
                  className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border ${isDone ? "border-success bg-success text-on-accent" : active ? "border-brand" : "border-white/15"}`}
                >
                  {isDone ? (
                    <Check size={12} strokeWidth={3} />
                  ) : active ? (
                    <span className="size-1.5 animate-pulse rounded-full bg-brand" />
                  ) : null}
                </span>
                <div>
                  <p className={`text-sm ${isDone || active ? "text-paper/90" : "text-paper/40"}`}>{s.label}</p>
                  <p className="mt-0.5 text-xs text-paper/35">{s.detail}</p>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="mt-8 border-t border-white/[.07] pt-5">
          <button type="button" onClick={() => navigate("/upload")} className={`${btn.ghost} -ml-3`}>
            Cancel
          </button>
        </div>
      </motion.div>
    </section>
  );
}
