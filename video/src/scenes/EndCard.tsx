import type React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { AnimatedText } from "../components/Caption";
import { Mark } from "../components/Mark";
import { palette, theme } from "../theme";
import { CUTS, local } from "../timeline";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
/** Visible ring diameter is 39.4/48 of the box: a 195px box gives a ~160px mark. */
const LOGO_BOX = 195;

const Logo: React.FC<{ at: number }> = ({ at }) => {
  const frame = useCurrentFrame();
  // Draw each ring on over ~1 s, inner ring first.
  const draw = [0, 1, 2, 3].map((i) =>
    interpolate(frame, [at + i * 5, at + i * 5 + 60], [0, 1], { ...clamp, easing: Easing.bezier(0.65, 0, 0.35, 1) }),
  );
  // The final hit: the mark flares and gives a small kick, then settles.
  const hit = local("end", CUTS.final);
  const flare = frame < hit ? 0 : Math.exp(-(frame - hit) / 22);
  return (
    <div
      style={{
        opacity: interpolate(frame, [at, at + 12], [0, 1], clamp),
        height: LOGO_BOX,
        scale: String(1 + 0.08 * flare),
        filter: `drop-shadow(0 0 ${10 + 40 * flare}px ${palette.orchid}) brightness(${1 + 0.6 * flare})`,
      }}
    >
      <Mark
        size={LOGO_BOX}
        draw={draw}
        open={interpolate(frame, [at + 48, at + 110], [0, 1], { ...clamp, easing: Easing.spring({ damping: 200 }) })}
      />
    </div>
  );
};

const FadeUp: React.FC<{ at: number; to?: number; children: React.ReactNode; style: React.CSSProperties }> = ({
  at,
  to = 1,
  children,
  style,
}) => {
  const frame = useCurrentFrame();
  return (
    <div
      style={{
        ...style,
        opacity: interpolate(frame, [at, at + 42], [0, to], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) }),
        filter: `blur(${interpolate(frame, [at, at + 48], [10, 0], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) })}px)`,
        translate: interpolate(frame, [at, at + 54], ["0px 12px", "0px 0px"], {
          ...clamp,
          easing: Easing.spring({ damping: 200 }),
        }),
      }}
    >
      {children}
    </div>
  );
};

/** Logo on the outro's first hit, the name two beats later, then the tagline and the credit; the mark flares on the final hit. */
export const EndCard: React.FC<{ tagline: string }> = ({ tagline }) => (
  <AbsoluteFill>
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", flexDirection: "column" }}>
      <Logo at={local("end", 100)} />
      <FadeUp
        at={local("end", 102)}
        style={{
          marginTop: 30,
          fontFamily: theme.serif,
          fontSize: 104,
          lineHeight: 1,
          letterSpacing: "-0.015em",
          color: theme.foreground,
        }}
      >
        Sonoscope
      </FadeUp>
      {/* The tagline holds, then blurs away and becomes the credit, in the same place. */}
      <div
        style={{
          position: "relative",
          marginTop: 24,
          fontFamily: theme.sans,
          fontWeight: 400,
          fontSize: 34,
          letterSpacing: "-0.01em",
        }}
      >
        <AnimatedText
          text={tagline}
          at={local("end", 104)}
          out={local("end", 110)}
          color="rgba(244, 241, 234, 0.62)"
        />
        <div style={{ position: "absolute", inset: 0, display: "flex", justifyContent: "center" }}>
          <AnimatedText text="by *NeoCode*" at={local("end", 110)} color="rgba(244, 241, 234, 0.62)" />
        </div>
      </div>
    </AbsoluteFill>
  </AbsoluteFill>
);
