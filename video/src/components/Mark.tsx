import type React from "react";
import geometry from "../logo-geometry.json";

/**
 * The Sonoscope mark (web/src/components/brand/logo.tsx, full variant),
 * from the exact geometry exported to public/logo.svg: four rings cut by the
 * S-shaped seam, the halves slipped apart.
 *
 * `draw` (0–1 per ring, inner first) reveals each ring's stroke; `open`
 * (0–1) slips the halves from closed to their resting, open position.
 */
export const Mark: React.FC<{
  size: number;
  draw: number[];
  open: number;
  /** Optional: stroke every ring with one gradient instead of the ring colours, rotated by `angle` degrees. */
  gradient?: { stops: string[]; angle: number };
}> = ({ size, draw, open, gradient }) => {
  const slip = geometry.slip * open;
  const rings = (side: string) =>
    geometry.rings.map(([r, color], i) => {
      const c = 2 * Math.PI * (r as number);
      return (
        <circle
          key={`${side}${i}`}
          cx="24"
          cy="24"
          r={r as number}
          stroke={gradient ? "url(#mark-grad)" : (color as string)}
          strokeWidth={geometry.stroke}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - (draw[i] ?? 1))}
          transform="rotate(-90 24 24)"
        />
      );
    });
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <defs>
        {gradient ? (
          <linearGradient
            id="mark-grad"
            gradientUnits="userSpaceOnUse"
            x1="4"
            y1="24"
            x2="44"
            y2="24"
            gradientTransform={`rotate(${gradient.angle} 24 24)`}
          >
            {gradient.stops.map((c, i) => (
              <stop key={i} offset={i / (gradient.stops.length - 1)} stopColor={c} />
            ))}
          </linearGradient>
        ) : null}
        <clipPath id="mark-l">
          <polygon points={geometry.left} />
        </clipPath>
        <clipPath id="mark-r">
          <polygon points={geometry.right} />
        </clipPath>
      </defs>
      <g clipPath="url(#mark-l)">
        <g transform={`translate(0 ${-slip})`}>{rings("l")}</g>
      </g>
      <g clipPath="url(#mark-r)">
        <g transform={`translate(0 ${slip})`}>{rings("r")}</g>
      </g>
    </svg>
  );
};
