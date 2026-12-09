import type React from "react";
import { AbsoluteFill, Easing, interpolate, random, useCurrentFrame, useVideoConfig } from "remotion";
import { BEAT, OFFSET } from "../beats";
import { palette, theme } from "../theme";
import { CUTS, f } from "../timeline";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const COLORS = [palette.orchid, palette.peach, palette.iris, palette.mint];

/**
 * 0–1: a pulse on every beat of the grid, sharp attack and a ~0.25 s decay;
 * downbeats hit harder. Silent before the drop (beat 12) and after the last hit.
 */
export function beatPulse(frame: number, fps: number) {
  const t = frame / fps - OFFSET;
  if (t < 0) return 0;
  const n = Math.floor(t / BEAT);
  if (n < CUTS.landing - 4 || n > CUTS.final) return 0;
  const since = t - n * BEAT;
  const accent = n % 4 === 0 ? 1 : 0.55;
  return accent * Math.exp(-since * 9);
}

/** Every scene cut, in composition frames. */
const CUT_FRAMES = (["landing", "signin", "upload", "analysis", "sample", "details", "stems", "library", "plans", "end"] as const).map((k) =>
  f(CUTS[k]),
);

/**
 * Drifting motes of the app's palette, rising slowly through the whole film and
 * twinkling; each beat brightens them. A few large, soft ones sit far behind.
 */
export const Sparkles: React.FC<{ count?: number }> = ({ count = 70 }) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const t = frame / fps;
  const pulse = beatPulse(frame, fps);
  const intro = interpolate(frame, [20, 140], [0, 1], clamp);
  const outro = interpolate(frame, [durationInFrames - 90, durationInFrames - 10], [1, 0], clamp);
  return (
    <AbsoluteFill style={{ pointerEvents: "none", mixBlendMode: "screen" }}>
      {Array.from({ length: count }, (_, i) => {
        const depth = random(`d${i}`); // 0 far, 1 near
        const size = 1.5 + depth * 3.5 + (random(`big${i}`) > 0.93 ? 10 : 0);
        const speed = 8 + depth * 26; // px per second, upward
        const x0 = random(`x${i}`) * width;
        const y = ((random(`y${i}`) * (height + 200) - t * speed) % (height + 200) + height + 200) % (height + 200) - 100;
        const x = x0 + Math.sin(t * (0.3 + random(`w${i}`) * 0.5) + i) * (14 + depth * 20);
        const twinkle = 0.5 + 0.5 * Math.sin(t * (1.2 + random(`tw${i}`) * 2.4) + i * 1.7);
        const color = COLORS[i % COLORS.length];
        const a = (0.18 + 0.5 * depth) * (0.35 + 0.65 * twinkle) * (0.75 + 0.9 * pulse) * intro * outro;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: size,
              height: size,
              borderRadius: "50%",
              background: color,
              opacity: Math.min(1, a),
              boxShadow: `0 0 ${size * 3}px ${size * 0.8}px ${color}`,
              filter: size > 8 ? "blur(4px)" : undefined,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

/**
 * On every cut, a beam of light sweeps diagonally across the frame and a soft
 * flash blooms from the centre, peaking on the cut itself.
 */
export const LightSweep: React.FC = () => {
  const frame = useCurrentFrame();
  const near = CUT_FRAMES.map((c) => frame - c).find((d) => d > -36 && d < 40);
  if (near === undefined) return null;
  const p = interpolate(near, [-36, 40], [0, 1], { ...clamp, easing: Easing.bezier(0.45, 0, 0.55, 1) });
  const flash = interpolate(near, [-18, 0, 30], [0, 1, 0], { ...clamp, easing: Easing.bezier(0.33, 0, 0.67, 1) });
  const x = -40 + p * 180; // beam centre, % of width
  return (
    <AbsoluteFill style={{ pointerEvents: "none", mixBlendMode: "screen" }}>
      <AbsoluteFill
        style={{
          background: `linear-gradient(105deg, rgba(0,0,0,0) ${x - 22}%, rgba(230,168,255,0.10) ${x - 9}%, rgba(255,236,220,0.30) ${x}%, rgba(255,194,154,0.10) ${x + 9}%, rgba(0,0,0,0) ${x + 22}%)`,
          opacity: Math.sin(Math.PI * p),
        }}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 55% 50% at 50% 46%, rgba(255,240,250,${0.22 * flash}), rgba(230,168,255,${0.12 * flash}) 40%, rgba(0,0,0,0) 75%)`,
        }}
      />
    </AbsoluteFill>
  );
};

/** A turning halo of the palette behind the app window, breathing with the beat. */
export const Halo: React.FC<{ width: number; height: number; opacity: number }> = ({ width, height, opacity }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pulse = beatPulse(frame, fps);
  const t = frame / fps;
  return (
    <div
      style={{
        position: "absolute",
        left: -24,
        top: -24,
        width: width + 48,
        height: height + 48,
        borderRadius: 40,
        background: `conic-gradient(from ${t * 40}deg, ${palette.orchid}, ${palette.peach}, ${palette.iris}, ${palette.mint}, ${palette.orchid})`,
        filter: `blur(${46 - 10 * pulse}px)`,
        opacity: opacity * (0.28 + 0.22 * pulse),
        scale: String(1 + 0.012 * pulse),
      }}
    />
  );
};

/**
 * Rings that ripple out from a point on every beat of a loop playing at `bpm`
 * from frame `from` to `to` (scene frames). Drawn in the content's own pixels.
 */
export const Ripples: React.FC<{ x: number; y: number; from: number; to: number; bpm: number; color?: string }> = ({
  x,
  y,
  from,
  to,
  bpm,
  color = palette.orchid,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (frame < from - 2 || frame > to + 60) return null;
  const period = (60 / bpm) * fps;
  const fade = interpolate(frame, [from, from + 10, to - 20, to + 40], [0, 1, 1, 0], clamp);
  const rings = [];
  for (let k = 0; k * period + from <= Math.min(frame, to); k++) {
    const age = frame - (from + k * period);
    if (age < 0 || age > 70) continue;
    const p = age / 70;
    const r = 30 + Easing.bezier(0.16, 1, 0.3, 1)(p) * (k % 4 === 0 ? 520 : 340);
    rings.push(
      <div
        key={k}
        style={{
          position: "absolute",
          left: x - r,
          top: y - r * 0.62,
          width: r * 2,
          height: r * 1.24,
          borderRadius: "50%",
          border: `${k % 4 === 0 ? 4 : 2.5}px solid ${COLORS[k % COLORS.length]}`,
          boxShadow: `0 0 30px ${color}, inset 0 0 30px ${color}`,
          opacity: (1 - p) * (k % 4 === 0 ? 0.9 : 0.55) * fade,
        }}
      />,
    );
  }
  // A glow that breathes on the loop's beat.
  const since = frame < from ? Infinity : (frame - from) % period;
  const glow = Math.exp(-since / (period * 0.35)) * fade;
  return (
    <AbsoluteFill style={{ mixBlendMode: "screen", pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: x - 340,
          top: y - 300,
          width: 680,
          height: 600,
          background: `radial-gradient(closest-side, rgba(230,168,255,${0.42 * glow}), rgba(255,194,154,${0.16 * glow}) 55%, rgba(0,0,0,0))`,
        }}
      />
      {rings}
    </AbsoluteFill>
  );
};

/** The final hit: a shockwave ring and a burst of motes from the centre. */
export const Burst: React.FC<{ at: number; x?: number; y?: number }> = ({ at, x = 960, y = 430 }) => {
  const frame = useCurrentFrame();
  const age = frame - at;
  if (age < 0 || age > 150) return null;
  const p = age / 150;
  const ease = Easing.bezier(0.16, 1, 0.3, 1)(p);
  return (
    <AbsoluteFill style={{ mixBlendMode: "screen", pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: x - 900 * ease,
          top: y - 900 * ease,
          width: 1800 * ease,
          height: 1800 * ease,
          borderRadius: "50%",
          border: "3px solid rgba(255,230,245,0.9)",
          boxShadow: `0 0 60px ${palette.orchid}, inset 0 0 60px ${palette.peach}`,
          opacity: (1 - p) * 0.8,
        }}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at ${x}px ${y}px, rgba(255,240,250,${0.35 * Math.exp(-age / 14)}), rgba(230,168,255,${0.15 * Math.exp(-age / 30)}) 30%, rgba(0,0,0,0) 60%)`,
        }}
      />
      {Array.from({ length: 48 }, (_, i) => {
        const angle = random(`ba${i}`) * Math.PI * 2;
        const dist = (220 + random(`bd${i}`) * 620) * ease;
        const size = 3 + random(`bs${i}`) * 5;
        const color = COLORS[i % COLORS.length];
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x + Math.cos(angle) * dist,
              top: y + Math.sin(angle) * dist * 0.8 + 60 * p * p,
              width: size,
              height: size,
              borderRadius: "50%",
              background: color,
              boxShadow: `0 0 ${size * 4}px ${size}px ${color}`,
              opacity: Math.pow(1 - p, 1.4),
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

/**
 * A glass chip over the window while the loop plays: what is playing, and the
 * loop's own beat counting through the bar (at `bpm`, from scene frame `from`).
 */
export const NowPlaying: React.FC<{ from: number; to: number; bpm: number; title: string; detail: string }> = ({
  from,
  to,
  bpm,
  title,
  detail,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ease = Easing.bezier(0.16, 1, 0.3, 1);
  const inP = interpolate(frame, [from - 6, from + 30], [0, 1], { ...clamp, easing: ease });
  const outP = interpolate(frame, [to - 24, to], [0, 1], { ...clamp, easing: Easing.bezier(0.7, 0, 0.84, 0) });
  const vis = inP * (1 - outP);
  if (vis <= 0) return null;
  const period = (60 / bpm) * fps;
  const beatN = Math.max(0, Math.floor((frame - from) / period));
  const since = (frame - from) % period;
  const pulse = frame < from ? 0 : Math.exp(-since / (period * 0.3));
  return (
    <div
      style={{
        position: "absolute",
        top: 22,
        left: 0,
        right: 0,
        display: "flex",
        justifyContent: "center",
        opacity: vis,
        filter: vis < 1 ? `blur(${(1 - vis) * 10}px)` : undefined,
        translate: `0px ${(1 - inP) * -16}px`,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          padding: "12px 22px 12px 14px",
          borderRadius: 999,
          background: "rgba(16,14,22,0.72)",
          border: "1px solid rgba(244,241,234,0.12)",
          boxShadow: `0 10px 40px rgba(0,0,0,0.5), 0 0 ${24 + 30 * pulse}px rgba(230,168,255,${0.18 + 0.3 * pulse})`,
          backdropFilter: "blur(14px)",
          fontFamily: theme.sans,
        }}
      >
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            display: "grid",
            placeItems: "center",
            background: `linear-gradient(135deg, ${palette.orchid}, ${palette.peach})`,
            scale: String(1 + 0.1 * pulse),
          }}
        >
          <svg width="14" height="14" viewBox="0 0 14 14">
            <path d="M3 1.5 L12 7 L3 12.5 Z" fill="#07070a" />
          </svg>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontSize: 19, fontWeight: 500, color: "#f4f1ea", letterSpacing: "-0.01em" }}>{title}</span>
          <span style={{ fontSize: 13, color: "rgba(244,241,234,0.55)", fontFamily: theme.mono }}>{detail}</span>
        </div>
        <div style={{ display: "flex", gap: 6, marginLeft: 8 }}>
          {[0, 1, 2, 3].map((i) => {
            const on = frame >= from && beatN % 4 === i;
            return (
              <span
                key={i}
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: 5,
                  background: on ? COLORS[i] : "rgba(244,241,234,0.16)",
                  boxShadow: on ? `0 0 ${10 + 12 * pulse}px ${COLORS[i]}` : undefined,
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
