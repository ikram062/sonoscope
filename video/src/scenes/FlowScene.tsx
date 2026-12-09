import { Video } from "@remotion/media";
import type React from "react";
import { AbsoluteFill, Easing, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { AudioLine, lineOpacity } from "../components/AudioLine";
import { BrowserWindow } from "../components/BrowserWindow";
import { Halo } from "../components/Effects";
import { Caption, type TextEffect } from "../components/Caption";
import { layout } from "../theme";
import { local, sceneDuration, sceneStart, type SceneKey } from "../timeline";

/**
 * A camera key on the recording: at clip time `t` (seconds into the clip),
 * show the content at `scale`, centred as close as possible to (`x`, `y`)
 * (fractions of the content). Between keys the camera eases; two equal keys
 * hold. The view never leaves the content, so no edges ever show.
 */
export type Key = [t: number, scale: number, x: number, y: number];

const MOVE = Easing.bezier(0.65, 0, 0.35, 1);

/** Transform origin that puts `focus` at the centre of the view at `scale` (clamped to the content). */
const originFor = (focus: number, scale: number) =>
  scale <= 1.0001 ? NaN : Math.max(0, Math.min(1, (focus - 0.5 / scale) / (1 - 1 / scale)));

function cameraAt(frame: number, keys: Key[], toFrame: (t: number) => number) {
  if (keys.length === 0) return { scale: 1, ox: 0.5, oy: 0.5 };
  const frames = keys.map((k) => toFrame(k[0]));
  // Origins per key; a key at scale 1 borrows its neighbour's origin, so zooms are pure (no sideways drift).
  const ox = keys.map((k) => originFor(k[2], k[1]));
  const oy = keys.map((k) => originFor(k[3], k[1]));
  const fill = (arr: number[]) =>
    arr.map((v, i) => {
      if (!Number.isNaN(v)) return v;
      for (let d = 1; d < arr.length; d++) {
        if (!Number.isNaN(arr[i + d] ?? NaN)) return arr[i + d];
        if (!Number.isNaN(arr[i - d] ?? NaN)) return arr[i - d];
      }
      return 0.5;
    });
  const OX = fill(ox);
  const OY = fill(oy);
  if (keys.length === 1) return { scale: keys[0][1], ox: OX[0], oy: OY[0] };
  const opts = { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: MOVE } as const;
  return {
    scale: interpolate(frame, frames, keys.map((k) => k[1]), opts),
    ox: interpolate(frame, frames, OX, opts),
    oy: interpolate(frame, frames, OY, opts),
  };
}

/** The window's content: the recorded clip, with eased camera moves into its details. */
export const Screen: React.FC<{
  clip: string;
  clipStart: number;
  speed: number;
  keys: Key[];
  duration: number;
  children?: React.ReactNode;
}> = ({ clip, clipStart, speed, keys, duration, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const toFrame = (t: number) => ((t - clipStart) / speed) * fps;
  const cam = cameraAt(frame, keys, toFrame);
  // Velocity of the move: a soft focus-pull blur while the camera travels, none while it holds.
  const a = cameraAt(frame - 1, keys, toFrame);
  const b = cameraAt(frame + 1, keys, toFrame);
  const velocity =
    (Math.abs(b.scale - a.scale) / 2) * fps * 0.7 +
    ((Math.abs(b.ox - a.ox) + Math.abs(b.oy - a.oy)) / 2) * fps * (cam.scale - 1) * 1.6;
  // Applied inside the zoom, so it is magnified with the content: keep it a whisper.
  const blur = Math.min(0.9, velocity / cam.scale);
  // A slow creep and a gentle float, so the frame is never completely still.
  const creep = 1 + 0.045 * interpolate(frame, [0, duration], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const t = frame / fps;
  const ox = Math.max(0, Math.min(1, cam.ox + 0.012 * Math.sin(t * 0.55)));
  const oy = Math.max(0, Math.min(1, cam.oy + 0.01 * Math.cos(t * 0.45)));
  return (
    <AbsoluteFill
      style={{
        scale: String(cam.scale * creep),
        transformOrigin: `${ox * 100}% ${oy * 100}%`,
        filter: blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : undefined,
      }}
    >
      {/* The smoothed clip has its speed baked in (capture/smooth.ts), so it plays 1:1, frame for frame. */}
      <Video
        src={staticFile(`clips/smooth/${clip}.mp4`)}
        trimBefore={Math.round((clipStart / speed) * fps)}
        muted
        objectFit="cover"
        style={{ width: "100%", height: "100%" }}
      />
      {children}
    </AbsoluteFill>
  );
};

/** The slow camera push-in, 1.00 → 1.06 over the scene, eased. */
const Camera: React.FC<{ duration: number; children: React.ReactNode }> = ({ duration, children }) => {
  const frame = useCurrentFrame();
  const contentHeight = (layout.windowWidth * 9) / 16;
  return (
    <div
      style={{
        position: "absolute",
        top: layout.windowTop,
        left: (1920 - layout.windowWidth) / 2,
        scale: String(
          interpolate(frame, [0, duration], [1, 1.06], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: Easing.bezier(0.33, 0, 0.67, 1),
          }),
        ),
        transformOrigin: `50% ${(layout.barHeight + contentHeight) / 2}px`,
        // The window arrives tilted back and settles flat, like it is set down in front of you.
        rotate: `x ${interpolate(frame, [0, 100], [9, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.spring({ damping: 200 }),
        })}deg`,
        translate: interpolate(frame, [0, 100], ["0px 26px", "0px 0px"], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.spring({ damping: 200 }),
        }),
      }}
    >
      <Halo
        width={layout.windowWidth}
        height={layout.barHeight + contentHeight}
        opacity={interpolate(frame, [10, 70, duration - 50, duration - 10], [0, 1, 1, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })}
      />
      {children}
    </div>
  );
};

const SceneAudioLine: React.FC<{ scene: SceneKey; duration: number }> = ({ scene, duration }) => {
  const frame = useCurrentFrame();
  return (
    <AudioLine
      musicFrame={frame + sceneStart(scene)}
      opacity={lineOpacity(frame, 40, duration - 20)}
      style={{ position: "absolute", left: (1920 - 1200) / 2, top: 864 }}
    />
  );
};

export const FlowScene: React.FC<{
  scene: SceneKey;
  /** Name of the clip in public/clips/smooth/. */
  clip: string;
  label: string;
  /** Seconds into the clip (at real time) where the scene starts. */
  clipStart: number;
  /** The speed baked into the smoothed clip: keep in step with SPEED in capture/smooth.ts. */
  speed?: number;
  /** [text, beat, effect]: each caption enters on its beat (absolute) and gives way to the next. */
  captions: [text: string, beat: number, effect?: TextEffect][];
  /** Camera keys, in clip seconds. */
  camera?: Key[];
  audioLine?: boolean;
  /** Drawn on the recording, in its pixels (1200 × 675), moving with the camera. */
  overlay?: React.ReactNode;
  /** Drawn in the scene, above everything. */
  extra?: React.ReactNode;
}> = ({ scene, clip, label, clipStart, speed = 1, captions, camera = [], audioLine = false, overlay, extra }) => {
  const duration = sceneDuration(scene);
  return (
    <AbsoluteFill style={{ perspective: 2400 }}>
      <Camera duration={duration}>
        <BrowserWindow label={label} style={{ position: "relative" }}>
          <Screen clip={clip} clipStart={clipStart} speed={speed} keys={camera} duration={duration}>
            {overlay}
          </Screen>
        </BrowserWindow>
      </Camera>
      {audioLine ? <SceneAudioLine scene={scene} duration={duration} /> : null}
      {captions.map(([text, b, effect], i) => (
        <Caption
          key={text}
          text={text}
          effect={effect}
          at={local(scene, b)}
          out={i + 1 < captions.length ? local(scene, captions[i + 1][1]) : undefined}
        />
      ))}
      {extra}
    </AbsoluteFill>
  );
};
