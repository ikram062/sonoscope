import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  AnimatePresence,
  isMotionValue,
  motion,
  useMotionValue,
  useTransform,
  type MotionValue,
} from "motion/react";
import { alpha, fallbackWave, formatTime, palette } from "../lib/sonoscope";
import { ease, spring } from "../lib/motion";

/** A playhead given as a plain number or a MotionValue (preferred: no re-renders). */
export type Playhead = number | MotionValue<number> | null;

type WaveformProps = {
  /** Loop start/end as a percentage of the track. */
  start?: number;
  end?: number;
  bars?: number[];
  /** Track length in seconds, used for time labels. */
  duration?: number;
  /** Playhead position as a percentage, or null to hide it. */
  playhead?: Playhead;
  editable?: boolean;
  compact?: boolean;
  /** Hex colour of the loop region. */
  color?: string;
  minLength?: number;
  /** Draw the surrounding panel. */
  framed?: boolean;
  /** Title shown above the waveform (non-compact only). */
  label?: string;
  /** Tailwind height classes for the bar row, overriding the compact/full default. */
  heightClass?: string;
  onChange?: (start: number, end: number) => void;
  onSeek?: (pct: number) => void;
};

/** Normalises a number | MotionValue playhead into one MotionValue. */
function usePlayheadValue(playhead: Playhead) {
  const local = useMotionValue(typeof playhead === "number" ? playhead : 0);
  useEffect(() => {
    if (typeof playhead === "number") local.set(playhead);
  }, [playhead, local]);
  return isMotionValue(playhead) ? playhead : local;
}

function Bars({
  bars,
  paint,
  className,
  clip,
}: {
  bars: number[];
  paint: (i: number) => CSSProperties;
  className: string;
  clip?: MotionValue<string>;
}) {
  return (
    <motion.div aria-hidden className={className} style={clip ? { clipPath: clip } : undefined}>
      {bars.map((h, i) => (
        <span key={i} className="w-full rounded-full" style={{ height: `${h}%`, ...paint(i) }} />
      ))}
    </motion.div>
  );
}

export function Waveform({
  start = 30,
  end = 66,
  bars = fallbackWave,
  duration = 272,
  playhead = null,
  editable = false,
  compact = false,
  color = palette.brand,
  minLength = 4,
  framed = true,
  label,
  heightClass,
  onChange,
  onSeek,
}: WaveformProps) {
  const track = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<"start" | "end" | null>(null);
  const regionTransition = dragging ? { duration: 0 } : spring;
  const n = bars.length;
  const showHead = playhead != null;
  const hasRegion = start > 0 || end < 100;

  // Playback is driven by a MotionValue, so the playhead moves without React renders.
  const head = usePlayheadValue(playhead);
  const headLeft = useTransform(head, (v) => `${v}%`);
  // The bright "played" layer is revealed up to the playhead with a clip-path.
  const playedClip = useTransform(
    head,
    (v) => `inset(-20% ${100 - Math.max(start, Math.min(v, end))}% -20% 0)`,
  );
  const timecode = useTransform(head, (v) => formatTime((v / 100) * duration));

  const regionFill = alpha(color, 0.08);
  const edge = alpha(color, 0.35);

  const centre = (i: number) => ((i + 0.5) / n) * 100;
  const isActive = (i: number) => centre(i) >= start && centre(i) <= end;
  const basePaint = (i: number): CSSProperties =>
    isActive(i)
      ? { background: color, opacity: showHead ? 0.4 : 1, transition: "opacity .2s" }
      : { background: "rgba(237,237,239,.16)" };
  const playedPaint = (i: number): CSSProperties =>
    isActive(i) ? { background: color } : { visibility: "hidden" };

  const pctFromEvent = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100));
  };
  const move = (which: "start" | "end", pct: number) => {
    if (which === "start") onChange?.(Math.min(pct, end - minLength), end);
    else onChange?.(start, Math.max(pct, start + minLength));
  };
  const handleProps = (which: "start" | "end") => ({
    role: "slider",
    tabIndex: 0,
    "aria-label": which === "start" ? "Loop start" : "Loop end",
    "aria-valuemin": 0,
    "aria-valuemax": 100,
    "aria-valuenow": Math.round(which === "start" ? start : end),
    "aria-valuetext": formatTime(((which === "start" ? start : end) / 100) * duration),
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDragging(which);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (dragging === which) move(which, pctFromEvent(e.clientX));
    },
    onPointerUp: () => setDragging(null),
    // Releasing a handle shouldn't also seek the playhead.
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onKeyDown: (e: React.KeyboardEvent) => {
      const step = e.shiftKey ? 5 : 1;
      const cur = which === "start" ? start : end;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        e.preventDefault();
        move(which, Math.max(0, cur - step));
      } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        e.preventDefault();
        move(which, Math.min(100, cur + step));
      }
    },
  });

  const barRow = `flex items-center gap-[2px] sm:gap-[3px] ${heightClass ?? (compact ? "h-14" : "h-32 sm:h-40")}`;

  return (
    <div
      className={`relative select-none ${framed ? `surface rounded-xl ${compact ? "p-3" : "p-5 sm:p-6"}` : ""}`}
    >
      {!compact && label && (
        <div className="mb-5 flex items-center justify-between gap-4 text-xs text-paper/45">
          <span className="truncate">{label}</span>
          <span className="shrink-0 font-mono tabular-nums">
            <motion.span>{timecode}</motion.span> / {formatTime(duration)}
          </span>
        </div>
      )}

      <div
        ref={track}
        onClick={(e) => onSeek?.(pctFromEvent(e.clientX))}
        className={`relative ${onSeek ? "cursor-pointer" : ""}`}
      >
        {/* Loop region (omitted when it spans the whole track). */}
        {hasRegion && (
          <motion.div
            className={`absolute ${compact ? "inset-y-[-4px] rounded-md" : "inset-y-[-8px] rounded-lg"}`}
            initial={false}
            animate={{ left: `${start}%`, width: `${end - start}%` }}
            transition={regionTransition}
            style={{ background: regionFill, boxShadow: `inset 0 0 0 1px ${edge}` }}
          />
        )}

        <motion.div
          className="relative"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, ease }}
        >
          <Bars bars={bars} paint={basePaint} className={barRow} />
          {showHead && (
            <Bars bars={bars} paint={playedPaint} className={`absolute inset-0 ${barRow}`} clip={playedClip} />
          )}
        </motion.div>

        <AnimatePresence>
          {showHead && (
            <motion.div
              initial={{ opacity: 0, scaleY: 0 }}
              animate={{ opacity: 1, scaleY: 1 }}
              exit={{ opacity: 0, scaleY: 0 }}
              className={`pointer-events-none absolute w-[2px] -translate-x-1/2 rounded-full bg-paper ${compact ? "inset-y-[-6px]" : "inset-y-[-12px]"}`}
              style={{ left: headLeft }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {editable &&
            (["start", "end"] as const).map((which, i) => {
              const at = which === "start" ? start : end;
              return (
                <motion.div
                  key={which}
                  {...handleProps(which)}
                  initial={{ opacity: 0, left: `${at}%` }}
                  animate={{ opacity: 1, left: `${at}%` }}
                  exit={{ opacity: 0 }}
                  transition={{ default: { duration: 0.2, delay: i * 0.04 }, left: regionTransition }}
                  className="group/handle absolute inset-y-[-22px] z-10 w-8 -translate-x-1/2 cursor-ew-resize touch-none outline-none"
                >
                  <span
                    className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full"
                    style={{ background: color }}
                  />
                  <motion.span
                    animate={{ scale: dragging === which ? 1.15 : 1 }}
                    transition={spring}
                    className="absolute left-1/2 top-1/2 grid h-9 w-3.5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-[4px] ring-4 ring-transparent transition-shadow group-hover/handle:ring-white/15 group-focus-visible/handle:ring-white/40"
                    style={{ background: color }}
                  >
                    <span className="flex gap-[2px]">
                      <span className="h-3.5 w-px bg-on-accent/50" />
                      <span className="h-3.5 w-px bg-on-accent/50" />
                    </span>
                  </motion.span>
                  <motion.span
                    animate={{ opacity: dragging === which ? 1 : 0.75, y: dragging === which ? -4 : 0 }}
                    className="absolute -top-7 left-1/2 -translate-x-1/2 rounded border border-white/10 bg-ink-3 px-1.5 py-0.5 font-mono text-[10px] text-paper/85"
                  >
                    {formatTime((at / 100) * duration)}
                  </motion.span>
                </motion.div>
              );
            })}
        </AnimatePresence>
      </div>

      {!compact && (
        <div className="mt-5 flex items-center justify-between font-mono text-[11px] text-paper/35">
          <span>00:00</span>
          <span className="flex items-center gap-2 text-paper/70">
            <span className="size-1.5 rounded-full" style={{ background: color }} />
            {formatTime((start / 100) * duration)} — {formatTime((end / 100) * duration)}
          </span>
          <span>{formatTime(duration)}</span>
        </div>
      )}
    </div>
  );
}
