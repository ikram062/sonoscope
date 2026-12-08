import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { theme } from "./theme";

// Starter scene: title card. Add screen recordings to public/ and
// play them with <OffthreadVideo src={staticFile("clip.mp4")} />.
export const Demo: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({ frame, fps, config: { damping: 200 } });
  const subtitleOpacity = interpolate(frame, [20, 40], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: theme.background,
        color: theme.foreground,
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      <div
        style={{
          fontFamily: theme.serif,
          fontSize: 180,
          opacity: enter,
          transform: `translateY(${(1 - enter) * 40}px)`,
        }}
      >
        Sonoscope
      </div>
      <div
        style={{
          fontFamily: theme.sans,
          fontSize: 40,
          color: theme.muted,
          opacity: subtitleOpacity,
        }}
      >
        Live demo
      </div>
    </AbsoluteFill>
  );
};
