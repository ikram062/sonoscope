import type React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { BrowserWindow } from "../components/BrowserWindow";
import { Caption } from "../components/Caption";
import { Halo } from "../components/Effects";
import { layout } from "../theme";
import { local, sceneDuration } from "../timeline";
import { type Key, Screen } from "./FlowScene";

const SCALE = 0.62;
const WIN_W = layout.windowWidth;
const WIN_H = layout.barHeight + (layout.windowWidth * 9) / 16;
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** One of the pair: a window turned a few degrees towards the centre, rising into place. */
const Panel: React.FC<{
  side: -1 | 1;
  clip: string;
  label: string;
  clipStart: number;
  keys: Key[];
  delay: number;
  duration: number;
}> = ({ side, clip, label, clipStart, keys, delay, duration }) => {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [delay, delay + 70], [0, 1], { ...clamp, easing: Easing.spring({ damping: 200 }) });
  const x = 960 + side * (WIN_W * SCALE * 0.5 + 34) - WIN_W / 2;
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: 500 - WIN_H / 2,
        width: WIN_W,
        height: WIN_H,
        transformOrigin: "50% 50%",
        transform: `perspective(2400px) translateY(${(1 - enter) * 40}px) scale(${SCALE * (1 + 0.04 * interpolate(frame, [0, duration], [0, 1], clamp))}) rotateY(${-side * (7 + 5 * (1 - enter))}deg)`,
        opacity: interpolate(enter, [0, 0.4], [0, 1], clamp),
      }}
    >
      <Halo width={WIN_W} height={WIN_H} opacity={enter} />
      <BrowserWindow label={label} style={{ position: "relative" }}>
        <Screen clip={clip} clipStart={clipStart} speed={1} keys={keys} duration={duration} />
      </BrowserWindow>
    </div>
  );
};

/** Plans and the account, side by side: everything about your subscription in one look. */
export const PlansScene: React.FC = () => {
  const duration = sceneDuration("plans");
  return (
    <AbsoluteFill>
      <Panel
        side={-1}
        clip="pricing"
        label="sonoscope / pricing"
        clipStart={3.4}
        delay={0}
        duration={duration}
        // Framed on the three plans, clear of the page's test-mode notice above them.
        keys={[
          [3.4, 1.45, 0.5, 0.47],
          [9.6, 1.45, 0.5, 0.47],
        ]}
      />
      <Panel
        side={1}
        clip="account"
        label="sonoscope / account"
        clipStart={0.6}
        delay={8}
        duration={duration}
        keys={[
          [0.6, 1.35, 0.42, 0.3],
          [4.2, 1.35, 0.42, 0.3],
          [6.5, 1.35, 0.42, 0.42],
        ]}
      />
      <Caption text="Start *free.* Upgrade anytime." at={local("plans", 93)} />
    </AbsoluteFill>
  );
};
