import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { animate, motion, useMotionValue, useTransform } from "motion/react";
import type { Track } from "../../lib/blend";

/** A bar range of a song: the bar it starts on and how many bars it lasts (0: a point). */
export type Span = { start: number; span: number };

type Drag = {
  id: number;
  mode: "move" | "start" | "end";
  /** Where in the window it was grabbed (a share of the song), for a move. */
  grab: number;
  /** The bar that stays put while one edge is dragged. */
  fixed: number;
  /** The last bar range handed up, so only a change is. */
  last: Span;
  moved: boolean;
};

/** Following the pointer: quick, and landing without a bounce. */
const FOLLOW = { type: "spring", stiffness: 900, damping: 60 } as const;
/** Settling on the bar it snapped to. */
const SETTLE = { type: "spring", stiffness: 520, damping: 42 } as const;

const fmt = (s: number) => {
  const v = Math.max(0, s);
  return `${Math.floor(v / 60)}:${(v % 60).toFixed(1).padStart(4, "0")}`;
};

/**
 * A song's waveform with a window on it, dragged to choose a stretch of the song, the
 * way a player's editor lets you drag where a song starts and finishes. The window
 * glides with the pointer and settles on the nearest bar line when let go, so whatever
 * is picked stays on the beat; its edges set how many bars it lasts, when `resizable`.
 * A window of no bars is a single line (a cut lands on one downbeat).
 *
 * `onChange` gets each new bar range while dragging (`commit` false) and the final one
 * on letting go (`commit` true). The window always settles where the props put it, so
 * the parent can keep it to what plays.
 */
export function SpotRow({
  track,
  hex,
  start,
  span,
  resizable,
  label,
  name,
  onChange,
  head,
}: {
  track: Track;
  hex: string;
  start: number;
  span: number;
  resizable: boolean;
  label: string;
  /** What the window picks, for screen readers ("Where song 1 starts mixing out"). */
  name: string;
  onChange: (s: Span, commit: boolean) => void;
  head: (el: HTMLSpanElement | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const dur = track.buffer.duration;
  const bars = track.bars;
  const barSec = (4 * 60) / (track.bpm ?? 120);

  /** Where bar `i` starts (s), past the last one measured too. */
  const timeOf = (i: number) =>
    bars.length === 0
      ? i * barSec
      : i < bars.length
        ? bars[Math.max(0, i)].t
        : bars[bars.length - 1].t + (i - bars.length + 1) * barSec;
  const frac = (i: number) => Math.min(1, Math.max(0, timeOf(i) / dur));
  /** The bar line nearest a point of the song (a share of it). */
  const nearest = (f: number) => {
    const t = f * dur;
    let lo = 0;
    let hi = bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (timeOf(mid) < t) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && t - timeOf(lo - 1) < timeOf(lo) - t ? lo - 1 : lo;
  };

  const left = useMotionValue(frac(start));
  const right = useMotionValue(frac(start + span));
  const leftPct = useTransform(left, (v) => `${(v * 100).toFixed(3)}%`);
  const widthPct = useTransform(
    [left, right],
    ([l, r]: number[]) => `${(Math.max(0, r - l) * 100).toFixed(3)}%`,
  );

  // Not being dragged: the window settles where the props put it (a bar line).
  const toL = frac(start);
  const toR = frac(start + span);
  useEffect(() => {
    if (dragging) return;
    const a = animate(left, toL, SETTLE);
    const b = animate(right, toR, SETTLE);
    return () => {
      a.stop();
      b.stop();
    };
  }, [toL, toR, dragging, left, right]);

  // The waveform, with a tick on every bar line and a taller one every 4 bars.
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const W = (c.width = 1200);
    const H = (c.height = 64);
    g.clearRect(0, 0, W, H);
    const pk = track.peaks.mix;
    const per = pk.length / W;
    g.fillStyle = "rgba(244,241,234,.26)";
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let i = Math.floor(x * per); i < Math.floor((x + 1) * per); i++)
        v = Math.max(v, pk[i] ?? 0);
      const h = Math.max(1, v * (H - 14));
      g.fillRect(x, (H - h) / 2, 1, h);
    }
    for (let i = 0; i < bars.length; i++) {
      const x = Math.round((bars[i].t / dur) * W);
      const phrase = i % 4 === 0;
      g.fillStyle = phrase ? "rgba(244,241,234,.32)" : "rgba(244,241,234,.12)";
      g.fillRect(x, H - (phrase ? 7 : 4), 1, phrase ? 7 : 4);
    }
  }, [track, bars, dur]);

  const pointFrac = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  };

  const hand = (s: Span, commit: boolean) => {
    const d = drag.current;
    if (d && !commit) {
      if (d.last.start === s.start && d.last.span === s.span) return;
      d.last = s;
    }
    onChange(s, commit);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const f = pointFrac(e.clientX);
    const edge = (e.target as HTMLElement).dataset.edge as
      "start" | "end" | undefined;
    const l = left.get();
    const r = right.get();
    // A grip sits a little outside the window: pressing it is pressing the window.
    const inside = !!edge || (f >= l - 0.004 && f <= r + 0.004);
    const mode = resizable && edge ? edge : "move";
    // Pressed outside the window: it jumps there, centred on the pointer, and follows.
    const grab = inside ? f - l : (r - l) / 2;
    drag.current = {
      id: e.pointerId,
      mode,
      grab,
      fixed: mode === "start" ? start + span : start,
      last: { start, span },
      moved: !inside,
    };
    box.current?.setPointerCapture(e.pointerId);
    setDragging(true);
    if (!inside) follow(e.clientX);
  };

  const follow = (clientX: number) => {
    const d = drag.current;
    if (!d) return;
    const f = pointFrac(clientX);
    const w = right.get() - left.get();
    if (d.mode === "move") {
      const l = Math.min(Math.max(f - d.grab, 0), 1 - w);
      animate(left, l, FOLLOW);
      animate(right, l + w, FOLLOW);
      hand({ start: nearest(l), span }, false);
    } else if (d.mode === "start") {
      const l = Math.min(f, frac(d.fixed - 1));
      animate(left, l, FOLLOW);
      const s = Math.min(nearest(l), d.fixed - 1);
      hand({ start: s, span: d.fixed - s }, false);
    } else {
      const r = Math.max(f, frac(start + 1));
      animate(right, r, FOLLOW);
      hand({ start, span: Math.max(1, nearest(r) - start) }, false);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    d.moved = true;
    follow(e.clientX);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (d.moved) onChange(d.last, true);
  };

  // Keys: a bar each way (4 with Shift); with Alt, the window's length instead.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const step = dir * (e.shiftKey ? 4 : 1);
    if (e.altKey && resizable)
      onChange({ start, span: Math.max(1, span + step) }, true);
    else onChange({ start: start + step, span }, true);
  };

  const t0 = timeOf(start);
  const t1 = timeOf(start + span);
  const text =
    span > 0
      ? `${fmt(t0)} to ${fmt(t1)} · ${span} bar${span === 1 ? "" : "s"}`
      : `${fmt(t0)} · on the downbeat`;

  return (
    <div>
      <div
        ref={box}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`relative h-12 touch-none select-none overflow-visible rounded-lg bg-black/25 ${dragging ? "cursor-grabbing" : "cursor-pointer"}`}
      >
        <canvas ref={canvas} className="size-full rounded-lg" aria-hidden />
        <span
          ref={head}
          className="pointer-events-none absolute inset-y-0 w-px bg-paper opacity-0"
        />
        <motion.div
          role="slider"
          tabIndex={0}
          aria-label={name}
          aria-valuemin={0}
          aria-valuemax={bars.length}
          aria-valuenow={start}
          aria-valuetext={text}
          onKeyDown={onKeyDown}
          style={{
            left: leftPct,
            width: widthPct,
            ["--tint" as string]: hex,
          }}
          className={`group absolute inset-y-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-paper/70 ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        >
          {/* The window: lit in the deck's colour, a line when it has no length. */}
          <span
            className="absolute inset-y-0 -left-px right-0 min-w-[3px] rounded-md border-2 transition-[box-shadow] duration-200"
            style={{
              borderColor: hex,
              background: `${hex}2e`,
              boxShadow: dragging
                ? `0 0 0 4px ${hex}22, 0 0 24px ${hex}55`
                : "none",
            }}
          />
          {resizable ? (
            <>
              <Grip edge="start" hex={hex} />
              <Grip edge="end" hex={hex} />
            </>
          ) : (
            <span
              className="absolute -top-1.5 left-1/2 size-3 -translate-x-1/2 rounded-full border-2 border-ink"
              style={{ background: hex }}
            />
          )}
          {/* While it moves: where it lands, on the bar. */}
          <motion.span
            initial={false}
            animate={{ opacity: dragging ? 1 : 0, y: dragging ? 0 : 4 }}
            transition={{ duration: 0.15 }}
            className="pointer-events-none absolute -top-8 left-0 whitespace-nowrap rounded-md border border-white/10 bg-ink-3 px-2 py-1 font-mono text-[10px] text-paper shadow-lg"
          >
            {text}
          </motion.span>
        </motion.div>
      </div>
      <p className="mt-1 text-[11px]" style={{ color: hex }}>
        {label}
      </p>
    </div>
  );
}

/** One edge of a window: dragged to change where it starts or ends. */
function Grip({ edge, hex }: { edge: "start" | "end"; hex: string }) {
  return (
    <span
      data-edge={edge}
      className={`absolute inset-y-0 z-10 flex w-3.5 cursor-ew-resize items-center justify-center ${edge === "start" ? "-left-[7px]" : "-right-[7px]"}`}
    >
      <span
        data-edge={edge}
        className="h-5 w-1.5 rounded-full border border-ink/60 transition-transform duration-150 group-hover:scale-y-125"
        style={{ background: hex }}
      />
    </span>
  );
}
