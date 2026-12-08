import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useTransform, type MotionValue } from "motion/react";
import { stemColor, stems } from "../lib/sonoscope";
import { easeOutExpo } from "../lib/motion";

const N = 96; // columns per lane
const WINDOW = 12; // candidate window width, % of the song

/** The song's waveform resampled to N columns (0-100). */
function resample(bars: number[]) {
  return Array.from({ length: N }, (_, i) => {
    const a = Math.floor((i / N) * bars.length);
    const b = Math.max(a + 1, Math.floor(((i + 1) / N) * bars.length));
    return Math.max(...bars.slice(a, b));
  });
}

/**
 * A plausible lane per stem, derived from the song's own waveform: what the
 * stem might look like once it's pulled out of the mix. Deterministic, so the
 * picture doesn't jump between renders.
 */
function lane(base: number[], k: number) {
  return base.map((h, i) => {
    const wobble =
      0.5 + 0.3 * Math.sin(i * (0.11 + k * 0.037) + k * 1.9) + 0.2 * Math.sin(i * (0.43 + k * 0.05) + k);
    const drums = k === 1 ? (i % 2 ? 0.55 : 1) : 1;
    return Math.max(6, Math.min(100, h * wobble * drums * (k === 2 ? 0.8 : 1)));
  });
}

/** A seeded walk over candidate positions, for the "measuring" scan. */
function candidates(seed: number) {
  const out: number[] = [];
  let x = seed % 97;
  for (let i = 0; i < 40; i++) {
    x = (x * 37 + 23) % 97;
    out.push((x / 97) * (100 - WINDOW));
  }
  return out;
}

/**
 * What the analysis is doing, drawn: the song splits into its six stems as
 * separation progresses, the bar grid sweeps in, a loop window scans the
 * candidates, then settles where the loop was found.
 *
 * stage: 0 separating, 1 mapping bars, 2 measuring, 3 deciding, 4 done.
 * separation: 0-1 progress through stage 0. scan: MotionValue 0-100 for the
 * sweep across the song while separating. pick: where the loop landed (% of
 * the song), once known.
 */
export function AnalysisVisual({
  bars,
  stage,
  separation,
  scan,
  pick,
}: {
  bars: number[];
  stage: number;
  separation: number;
  scan: MotionValue<number>;
  pick: [number, number] | null;
}) {
  const base = useMemo(() => resample(bars), [bars]);
  const lanes = useMemo(() => stems.map((_, k) => lane(base, k)), [base]);
  const shown = stage > 0 ? stems.length : Math.min(stems.length, Math.floor(separation * (stems.length + 1)));
  const scanLeft = useTransform(scan, (v) => `${v}%`);

  // The candidate window hops while measuring, slows while deciding, then lands on the pick.
  const walk = useMemo(() => candidates(bars.length + Math.round(base[10] ?? 0)), [bars.length, base]);
  const [hop, setHop] = useState(0);
  useEffect(() => {
    if (stage < 2 || stage > 3) return;
    const t = setInterval(() => setHop((h) => h + 1), stage === 2 ? 240 : 700);
    return () => clearInterval(t);
  }, [stage]);
  const win: [number, number] | null =
    stage >= 4 && pick ? pick : stage >= 2 ? [walk[hop % walk.length], walk[hop % walk.length] + WINDOW] : null;

  return (
    <div className="relative">
      {/* The mix. */}
      <Row values={base} color="rgba(244,241,234,.55)" tall />
      <AnimatePresence>
        {stage === 0 && (
          <motion.span
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute -top-1 h-16 w-px bg-mint shadow-[0_0_12px_rgba(142,240,201,.8)]"
            style={{ left: scanLeft }}
          />
        )}
      </AnimatePresence>

      {/* The stems, peeling off the mix one by one. */}
      <div className="relative mt-3 space-y-1.5">
        {stems.map((s, k) => (
          <motion.div
            key={s}
            initial={false}
            animate={k < shown ? { opacity: 1, y: 0, filter: "blur(0px)" } : { opacity: 0, y: -18 - k * 6, filter: "blur(4px)" }}
            transition={{ duration: 0.7, ease: easeOutExpo }}
            className="flex items-center gap-3"
          >
            <span className="w-12 shrink-0 font-mono text-[9px] uppercase tracking-[.16em] text-paper/35">{s}</span>
            <div className="min-w-0 flex-1">
              <Row values={lanes[k]} color={stemColor[s]} />
            </div>
          </motion.div>
        ))}

        {/* Bar grid, swept in once the beats are mapped. */}
        <div aria-hidden className="pointer-events-none absolute inset-y-0 left-[60px] right-0">
          {Array.from({ length: 24 }, (_, i) => (
            <motion.span
              key={i}
              initial={false}
              animate={{ scaleY: stage >= 1 ? 1 : 0, opacity: stage >= 1 ? 1 : 0 }}
              transition={{ duration: 0.5, delay: stage >= 1 ? i * 0.025 : 0, ease: easeOutExpo }}
              className="absolute inset-y-0 w-px origin-top bg-white/[.07]"
              style={{ left: `${(i / 24) * 100}%` }}
            />
          ))}

          {/* The loop window: scanning, deciding, found. */}
          <AnimatePresence>
            {win && (
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, left: `${win[0]}%`, width: `${win[1] - win[0]}%` }}
                exit={{ opacity: 0 }}
                transition={{
                  left: stage >= 4 ? { type: "spring", stiffness: 120, damping: 18 } : { duration: stage === 2 ? 0.18 : 0.5, ease: easeOutExpo },
                  width: { duration: 0.5, ease: easeOutExpo },
                }}
                className={`absolute -inset-y-1.5 rounded-md border ${stage >= 4 ? "border-mint/60 bg-mint/[.08] shadow-[0_0_24px_rgba(142,240,201,.25)]" : "border-white/25 bg-white/[.04]"}`}
              />
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function Row({ values, color, tall }: { values: number[]; color: string; tall?: boolean }) {
  return (
    <div className={`flex items-center gap-[2px] ${tall ? "h-14" : "h-3.5"}`}>
      {values.map((h, i) => (
        <span key={i} className="flex-1 rounded-full" style={{ height: `${Math.max(tall ? 6 : 14, h)}%`, background: color, opacity: tall ? 1 : 0.8 }} />
      ))}
    </div>
  );
}
