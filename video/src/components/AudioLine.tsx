import { createSmoothSvgPath, useWindowedAudioData, visualizeAudio } from "@remotion/media-utils";
import type React from "react";
import { Easing, interpolate, staticFile, useVideoConfig } from "remotion";
import { palette } from "../theme";

const WIDTH = 1200;
const HEIGHT = 36;

/**
 * A single thin line that rises and falls with the music's spectrum: bass in the
 * centre, highs towards the faded ends. `musicFrame` is the frame of the
 * music track (composition frame), so the line stays in sync inside a scene.
 */
export const AudioLine: React.FC<{ musicFrame: number; opacity: number; style?: React.CSSProperties }> = ({
  musicFrame,
  opacity,
  style,
}) => {
  const { fps } = useVideoConfig();
  const { audioData, dataOffsetInSeconds } = useWindowedAudioData({
    src: staticFile("soundtrack.wav"),
    frame: musicFrame,
    fps,
    windowInSeconds: 20,
  });
  if (!audioData) return null;

  const raw = visualizeAudio({
    fps,
    frame: musicFrame,
    audioData,
    numberOfSamples: 64,
    optimizeFor: "speed",
    dataOffsetInSeconds,
    smoothing: true,
  });
  // dB scale so the highs register, then mirror: centre = bass.
  const levels = raw.slice(0, 40).map((v) => {
    const db = 20 * Math.log10(Math.max(v, 1e-5));
    return Math.max(0, Math.min(1, (db + 78) / 46));
  });
  const half = levels.slice().reverse();
  const mirrored = [...half, ...levels.slice(1)];
  const n = mirrored.length;
  const points = mirrored.map((v, i) => {
    const x = (i / (n - 1)) * WIDTH;
    // Taper towards the ends so the line dissolves rather than stops.
    const taper = Math.sin((Math.PI * i) / (n - 1));
    // Rises from a baseline, away from the caption below.
    return { x, y: HEIGHT - 2 - v * taper * (HEIGHT - 6) };
  });
  const path = createSmoothSvgPath({ points });

  return (
    <svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} style={{ overflow: "visible", opacity, ...style }}>
      <defs>
        <linearGradient id="audio-line" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor={palette.mint} stopOpacity={0} />
          <stop offset="0.2" stopColor={palette.mint} stopOpacity={0.8} />
          <stop offset="0.45" stopColor={palette.iris} />
          <stop offset="0.65" stopColor={palette.orchid} />
          <stop offset="0.8" stopColor={palette.peach} stopOpacity={0.8} />
          <stop offset="1" stopColor={palette.peach} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={path} fill="none" stroke="url(#audio-line)" strokeWidth={1.5} strokeLinecap="round" />
    </svg>
  );
};

/** Fade helper for the line's entrance/exit, eased. */
export const lineOpacity = (frame: number, inAt: number, outAt: number) =>
  interpolate(frame, [inAt, inAt + 40, outAt - 30, outAt], [0, 0.85, 0.85, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.45, 0, 0.55, 1),
  });
