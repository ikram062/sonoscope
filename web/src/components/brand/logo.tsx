import { useId } from "react";
import { Link } from "react-router-dom";
import { motion, useReducedMotion, type Easing } from "motion/react";
import { palette } from "../../lib/sonoscope";

/**
 * The sonoscope mark, "Slip": concentric rings (one per stem) cut by an
 * S-shaped seam, the two halves slipping apart. The seam is the S of the name.
 *
 * Animated, it breathes: the halves close into one whole song, then slip
 * open again. The resting (and reduced-motion) state is open.
 */

/** The seam: one sine period top to bottom, bulging left above and right below, like an S. */
const seamX = (y: number) => 24 + 6 * Math.sin((2 * Math.PI * (y - 24)) / 44);

function halfPolygon(side: -1 | 1, gap: number) {
  const pts: string[] = [];
  for (let y = -2; y <= 50; y += 0.5) pts.push(`${(seamX(y) + (side * gap) / 2).toFixed(2)},${y}`);
  const edge = side < 0 ? -4 : 52;
  pts.push(`${edge},50`, `${edge},-2`);
  return pts.join(" ");
}

/** Full detail above 40px; below it, three thicker rings so it stays legible. */
const VARIANTS = {
  full: {
    rings: [
      [4.6, palette.peach],
      [9.2, palette.orchid],
      [13.8, palette.iris],
      [18.4, palette.mint],
    ],
    stroke: 2.6,
    slip: 1.6,
    left: halfPolygon(-1, 2.4),
    right: halfPolygon(1, 2.4),
  },
  small: {
    rings: [
      [6.2, palette.peach],
      [12.6, palette.iris],
      [19, palette.mint],
    ],
    stroke: 4.4,
    slip: 1.8,
    left: halfPolygon(-1, 3),
    right: halfPolygon(1, 3),
  },
} as const;

const EXPO_OUT: Easing = [0.16, 1, 0.3, 1];
const EASES: Easing[] = ["linear", EXPO_OUT, "linear", EXPO_OUT];
/** Open → hold → close → hold → open. Starts open so the first frame is the logo. */
const TIMES = [0, 0.35, 0.6, 0.78, 1];

type MarkProps = {
  size?: number;
  /** Let the halves breathe. Respects prefers-reduced-motion. */
  animated?: boolean;
  /** Speed multiplier; 1 is one breath every 4.8s. */
  speed?: number;
  /** Paint every ring in one colour (e.g. on light backgrounds). */
  mono?: string;
  className?: string;
};

export function Mark({ size = 32, animated = true, speed = 1, mono, className }: MarkProps) {
  const id = useId().replace(/:/g, "");
  const reduce = useReducedMotion();
  const v = size >= 40 ? VARIANTS.full : VARIANTS.small;
  const live = animated && !reduce;

  const half = (dir: -1 | 1) => {
    const open = dir * v.slip;
    return live
      ? {
          initial: { y: open },
          animate: { y: [open, open, 0, 0, open] },
          transition: {
            duration: 4.8 / speed,
            times: TIMES,
            ease: EASES,
            repeat: Infinity,
          },
        }
      : { initial: false as const, animate: { y: open } };
  };

  const rings = v.rings.map(([r, color]) => (
    <circle key={r} cx="24" cy="24" r={r} stroke={mono ?? color} strokeWidth={v.stroke} />
  ));

  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden className={className}>
      <defs>
        <clipPath id={`${id}-l`}>
          <polygon points={v.left} />
        </clipPath>
        <clipPath id={`${id}-r`}>
          <polygon points={v.right} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id}-l)`}>
        <motion.g {...half(-1)}>{rings}</motion.g>
      </g>
      <g clipPath={`url(#${id}-r)`}>
        <motion.g {...half(1)}>{rings}</motion.g>
      </g>
    </svg>
  );
}

/** Mark + wordmark, linking home. */
export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" aria-label="sonoscope home" className="group flex items-center gap-2.5">
      <Mark size={28} />
      {!compact && (
        <span className="text-[17px] font-semibold tracking-[-.04em] text-paper">
          sonoscope
        </span>
      )}
    </Link>
  );
}
