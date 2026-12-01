import { useMemo, useRef, useState } from "react";
import { motion, useAnimationFrame, useInView, useMotionValue, useTransform } from "motion/react";
import { Pause, Play, Sparkles } from "lucide-react";
import { IconFor } from "./ui";
import { alpha, stemColor } from "../lib/sonoscope";
import { areaPath, envelope, LANES } from "../lib/demo-waves";

const BARS = 64;
const LOOP = { start: 32, end: 48 }; // in bars

/**
 * A non-interactive picture of Sonoscope's result view, drawn like a DAW:
 * six stem lanes, the AI-picked loop highlighted across them, and a playhead
 * cycling through the loop. Used on the landing page.
 */

export function Multitrack() {
  const root = useRef<HTMLDivElement>(null);
  const onScreen = useInView(root);
  const [playing, setPlaying] = useState(true);
  const paths = useMemo(() => LANES.map((s) => areaPath(envelope(s))), []);

  // Playhead position in bars, looping inside the AI pick.
  const pos = useMotionValue(LOOP.start + 3);
  useAnimationFrame((_, delta) => {
    if (!playing || !onScreen) return;
    const next = pos.get() + (delta / 1000) * (92 / 60 / 4); // 92 BPM, 4/4
    pos.set(next >= LOOP.end ? LOOP.start : next);
  });
  const headLeft = useTransform(pos, (b) => `${(b / BARS) * 100}%`);
  const clock = useTransform(pos, (b) => {
    const s = (b * 4 * 60) / 92;
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;
  });
  const loopLeft = `${(LOOP.start / BARS) * 100}%`;
  const loopWidth = `${((LOOP.end - LOOP.start) / BARS) * 100}%`;

  return (
    <div
      ref={root}
      className="surface overflow-hidden rounded-2xl bg-ink-2 shadow-[0_30px_80px_-20px_rgba(0,0,0,.7)] ring-1 ring-black/40"
    >
      {/* Transport */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-white/[.07] bg-ink-3/60 px-4 py-2.5">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? "Pause demo" : "Play demo"}
          className="grid size-8 place-items-center rounded-md bg-paper text-on-accent transition-opacity hover:opacity-85"
        >
          {playing ? <Pause size={14} fill="currentColor" strokeWidth={0} /> : <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
        </button>
        <motion.span className="font-mono text-sm tabular-nums text-paper/90">{clock}</motion.span>
        <div className="hidden items-center gap-4 text-xs text-paper/50 sm:flex">
          <span>
            <span className="text-paper/85">92</span> BPM
          </span>
          <span>
            <span className="text-paper/85">F minor</span>
          </span>
          <span>4/4</span>
        </div>
        <span className="ml-auto truncate text-xs text-paper/45">midnight-drive.wav</span>
        <span className="hidden items-center gap-1.5 rounded-md bg-brand/15 px-2 py-1 text-xs font-medium text-brand md:flex">
          <Sparkles size={12} /> AI pick · bars 33–48 · 94% match
        </span>
      </div>

      <div className="flex">
        {/* Lane headers */}
        <div className="w-12 shrink-0 border-r border-white/[.07] sm:w-[9.5rem]">
          <div className="h-7 border-b border-white/[.07] bg-ink-3/30" />
          {LANES.map((s) => {
            const c = stemColor[s];
            return (
              <div key={s} className="flex h-14 items-center gap-2.5 border-b border-white/[.06] px-3 last:border-b-0 2xl:h-16">
                <span
                  className="grid size-6 shrink-0 place-items-center rounded"
                  style={{ background: alpha(c, 0.15), color: c }}
                >
                  <IconFor stem={s} size={12} />
                </span>
                <span className="hidden flex-1 text-xs text-paper/80 sm:block">{s}</span>
                <span className="hidden gap-1 font-mono text-[9px] text-paper/35 sm:flex">
                  <span className="grid size-4 place-items-center rounded-sm bg-white/[.05]">M</span>
                  <span className="grid size-4 place-items-center rounded-sm bg-white/[.05]">S</span>
                </span>
              </div>
            );
          })}
        </div>

        {/* Timeline */}
        <div className="relative min-w-0 flex-1">
          <div className="relative h-7 border-b border-white/[.07] bg-ink-3/30">
            {Array.from({ length: BARS / 4 }, (_, i) => (
              <span
                key={i}
                className="absolute top-0 flex h-full items-center border-l border-white/[.08] pl-1.5 font-mono text-[10px] text-paper/35"
                style={{ left: `${((i * 4) / BARS) * 100}%` }}
              >
                {i % 2 === 0 ? i * 4 + 1 : ""}
              </span>
            ))}
          </div>
          {LANES.map((s, li) => {
            const c = stemColor[s];
            return (
              <div
                key={s}
                className="relative h-14 border-b border-white/[.06] px-0.5 py-1.5 last:border-b-0 2xl:h-16"
                style={{
                  backgroundImage: "linear-gradient(90deg, rgba(255,255,255,.035) 1px, transparent 1px)",
                  backgroundSize: `${(4 / BARS) * 100}% 100%`,
                }}
              >
                <div
                  className="relative h-full overflow-hidden rounded-[5px] border"
                  style={{ background: alpha(c, 0.07), borderColor: alpha(c, 0.22) }}
                >
                  <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
                    <defs>
                      <clipPath id={`loop-${li}`}>
                        <rect
                          x={(LOOP.start / BARS) * 1000}
                          y="0"
                          width={((LOOP.end - LOOP.start) / BARS) * 1000}
                          height="100"
                        />
                      </clipPath>
                    </defs>
                    <path d={paths[li]} fill={c} opacity=".38" />
                    <path d={paths[li]} fill={c} opacity=".95" clipPath={`url(#loop-${li})`} />
                  </svg>
                </div>
              </div>
            );
          })}

          {/* Loop region + playhead */}
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <div
              className="absolute inset-y-0 border-x border-brand/70 bg-brand/[.06]"
              style={{ left: loopLeft, width: loopWidth }}
            >
              <span className="absolute inset-x-0 top-0 flex h-7 items-center border-b border-brand/40 bg-brand/20 px-1.5 text-[10px] font-medium text-brand">
                Loop · 16 bars
              </span>
            </div>
            <motion.div className="absolute inset-y-0 w-px bg-paper" style={{ left: headLeft }}>
              <span className="absolute -left-[4px] top-0 size-0 border-x-[4.5px] border-t-[6px] border-x-transparent border-t-paper" />
            </motion.div>
          </div>
        </div>
      </div>
    </div>
  );
}
