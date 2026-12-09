import { noise } from "@remotion/effects/noise";
import { useWindowedAudioData, visualizeAudio } from "@remotion/media-utils";
import type React from "react";
import { AbsoluteFill, Easing, interpolate, Solid, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { palette, theme } from "../theme";
import { CUTS, DURATION, f } from "../timeline";

type Blob = {
  color: string;
  /** Peak opacity of the blob's centre at rest. */
  alpha: number;
  /** Radius as a fraction of the frame width. */
  radius: number;
  /** Resting centre and drift (fractions of the frame), seconds per loop. */
  x: number;
  y: number;
  dx: number;
  dy: number;
  period: number;
  phase: number;
  /** How strongly the blob answers the kick and bass (0–1). */
  react: number;
};

/** The app's spectrum, weighted towards orchid and peach. */
const BLOBS: Blob[] = [
  { color: palette.orchid, alpha: 0.3, radius: 0.55, x: 0.28, y: 0.3, dx: 0.14, dy: 0.1, period: 19, phase: 0, react: 1 },
  { color: palette.peach, alpha: 0.2, radius: 0.45, x: 0.78, y: 0.72, dx: 0.12, dy: 0.09, period: 23, phase: 1.7, react: 0.8 },
  { color: palette.iris, alpha: 0.22, radius: 0.5, x: 0.82, y: 0.22, dx: 0.1, dy: 0.12, period: 17, phase: 3.1, react: 0.6 },
  { color: palette.mint, alpha: 0.1, radius: 0.4, x: 0.18, y: 0.85, dx: 0.09, dy: 0.08, period: 29, phase: 4.4, react: 0.4 },
];

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, Math.min(1, a))})`;
};

/** Cut frames (scene changes), for the soft bloom that marks each one. */
const CUT_FRAMES = [CUTS.landing, CUTS.signin, CUTS.upload, CUTS.analysis, CUTS.sample, CUTS.details, CUTS.stems, CUTS.library, CUTS.plans, CUTS.end].map((b) => f(b));

/** 0–1: raw low end (kick and bass) at one frame, on a dB scale. */
function bassAt(audioData: NonNullable<ReturnType<typeof useWindowedAudioData>["audioData"]>, frame: number, fps: number, dataOffsetInSeconds: number) {
  if (frame < 0) return 0;
  const bins = visualizeAudio({
    fps,
    frame,
    audioData,
    numberOfSamples: 32,
    optimizeFor: "speed",
    dataOffsetInSeconds,
    smoothing: false,
  });
  const low = (bins[0] + bins[1] + bins[2]) / 3;
  const db = 20 * Math.log10(Math.max(low, 1e-5));
  return Math.max(0, Math.min(1, (db + 30) / 26));
}

/**
 * 0–1: a slow swell that follows the music's low end. The raw level is averaged
 * over the last ~0.6 s with decaying weights, so each kick lifts the light
 * gently and lets it fall back, with no frame-to-frame jumps.
 */
function useBass(frame: number) {
  const { fps } = useVideoConfig();
  const { audioData, dataOffsetInSeconds } = useWindowedAudioData({
    src: staticFile("soundtrack.wav"),
    frame,
    fps,
    windowInSeconds: 20,
  });
  if (!audioData) return 0;
  let sum = 0;
  let weights = 0;
  for (let back = 0; back <= 36; back += 3) {
    const w = Math.exp(-back / 14);
    sum += w * bassAt(audioData, frame - back, fps, dataOffsetInSeconds);
    weights += w;
  }
  // The music fades over its last 2 s; the light settles with it.
  const tail = interpolate(frame, [DURATION - 120, DURATION], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (sum / weights) * tail;
}

/**
 * The stage for the whole film: near-black with the app's palette drifting
 * through it as large light pools that swell with the music's kick, a slow
 * aurora turning underneath, a bloom on every cut, a vignette and fine grain
 * (which also keeps the gradients from banding in H.264).
 */
export const Backdrop: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;
  const bass = useBass(frame);
  // A gentle curve: the swell reads, the bed stays calm.
  const k = Math.pow(bass, 1.3);

  const layers = BLOBS.map((b) => {
    const a = (2 * Math.PI * t) / b.period + b.phase;
    const cx = (b.x + b.dx * Math.sin(a)) * 100;
    const cy = (b.y + b.dy * Math.cos(a * 0.8)) * 100;
    const r = b.radius * width * (1 + 0.06 * Math.sin(a * 1.3) + 0.05 * k * b.react);
    const alpha = b.alpha * (0.88 + 0.3 * k * b.react);
    return `radial-gradient(${r}px ${r * 0.8}px at ${cx}% ${cy}%, ${rgba(b.color, alpha)} 0%, ${rgba(
      b.color,
      alpha * 0.45,
    )} 35%, ${rgba(b.color, 0)} 100%)`;
  });

  const sinceCut = Math.min(...CUT_FRAMES.map((c) => (frame >= c - 24 ? frame - (c - 24) : Infinity)));
  const bloom = Number.isFinite(sinceCut)
    ? interpolate(sinceCut, [0, 30, 120], [0, 1, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.bezier(0.45, 0, 0.55, 1),
      })
    : 0;

  return (
    <AbsoluteFill style={{ backgroundColor: theme.background, overflow: "hidden" }}>
      {/* Aurora: a turning conic sweep of the palette, rendered small and blurred, then scaled up. */}
      <div
        style={{
          position: "absolute",
          left: (width - 480) / 2,
          top: (height - 270) / 2,
          width: 480,
          height: 270,
          scale: "4.4",
          background: `conic-gradient(from ${t * 14}deg at ${50 + 12 * Math.sin(t * 0.21)}% ${50 + 10 * Math.cos(t * 0.17)}%, ${palette.orchid}, ${palette.peach}, ${palette.iris}, ${palette.mint}, ${palette.orchid})`,
          filter: "blur(34px)",
          opacity: 0.13,
          mixBlendMode: "screen",
        }}
      />
      <AbsoluteFill style={{ backgroundImage: layers.join(", ") }} />
      {/* The bloom on each cut: a breath of orchid light from the centre. */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 60% 55% at 50% 45%, ${rgba(palette.orchid, 0.1 * bloom)}, ${rgba(
            palette.peach,
            0.035 * bloom,
          )} 50%, rgba(0,0,0,0) 80%)`,
        }}
      />
      <AbsoluteFill
        style={{
          background: "radial-gradient(ellipse 75% 80% at 50% 50%, rgba(0,0,0,0) 40%, rgba(0,0,0,0.7) 100%)",
        }}
      />
      {/* Grain: mid-grey noise in overlay mode, so it only textures, never tints. */}
      <AbsoluteFill style={{ mixBlendMode: "overlay", opacity: 0.2 }}>
        <Solid
          width={width}
          height={height}
          color="#808080"
          effects={[noise({ amount: 0.09, seed: Math.floor(frame / 4) })]}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
