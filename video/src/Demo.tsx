import { Audio } from "@remotion/media";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import type React from "react";
import { AbsoluteFill, Easing, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "./components/Backdrop";
import { Burst, LightSweep, NowPlaying, Ripples, Sparkles } from "./components/Effects";
import { type Kind, transition3D } from "./components/Transitions3D";
import { EndCard } from "./scenes/EndCard";
import { FlowScene, type Key } from "./scenes/FlowScene";
import { PlansScene } from "./scenes/PlansScene";
import { TitleCard } from "./scenes/TitleCard";
import { theme } from "./theme";
import { CUTS, f, FPS, local, sceneDuration, XF } from "./timeline";

/** The move into scene `into`, centred on its cut. */
const transition = (into: keyof typeof XF, kind: Kind) => (
  <TransitionSeries.Transition
    presentation={transition3D(kind)}
    timing={linearTiming({ durationInFrames: XF[into], easing: Easing.bezier(0.65, 0, 0.35, 1) })}
  />
);

/** The final frames dip to black as the last hit rings out to silence. */
const FadeToBlack: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#000",
        opacity: interpolate(frame, [durationInFrames - 60, durationInFrames - 1], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.bezier(0.45, 0, 0.55, 1),
        }),
      }}
    />
  );
};

/** The result page in depth (the "details" take): why the AI chose the loop, A/B, re-score, adjust, download. */
const DETAILS: { clipStart: number; captions: [string, number, ("blur" | "type")?][]; camera: Key[] } = {
  clipStart: 0,
  captions: [
    ["Compare it with the *original.*", 61],
    ["Know *why* it works.", 64, "type"],
    ["Re-pick for any *genre.*", 69],
  ],
  // details-cut.mp4: the A/B (0–2.6 s), why and what was weighed (2.25–5.05 s), re-scoring (4.7 s on).
  camera: [
    [0, 1.5, 0.5, 0.28],
    [2.1, 1.5, 0.5, 0.28],
    [2.7, 1.5, 0.3, 0.45],
    [4.5, 1.5, 0.3, 0.45],
    [5.2, 1.7, 0.28, 0.62],
    [9, 1.7, 0.28, 0.62],
  ],
};

/** City Stroll's loop, as the app picked it: 4 bars at 90 BPM from 0:42. */
const LOOP_BPM = 89.8;

export const Demo: React.FC<{ tagline: string }> = ({ tagline }) => {
  return (
    <AbsoluteFill style={{ backgroundColor: theme.background }}>
      <Backdrop />
      <Sparkles />
      <TransitionSeries name="Scenes">
        <TransitionSeries.Sequence name="Title" durationInFrames={sceneDuration("title")}>
          <TitleCard />
        </TransitionSeries.Sequence>
        {transition("landing", "rise")}
        <TransitionSeries.Sequence name="Landing" durationInFrames={sceneDuration("landing")}>
          <FlowScene
            scene="landing"
            clip="landing"
            label="sonoscope"
            clipStart={1.0}
            captions={[["Loop discovery for *producers.*", 9, "type"]]}
            camera={[
              [1.0, 1, 0.5, 0.5],
              [1.7, 1, 0.5, 0.5],
              [3.1, 1.85, 0.7, 0.41],
              [9, 1.85, 0.7, 0.41],
            ]}
          />
        </TransitionSeries.Sequence>
        {transition("signin", "glide")}
        <TransitionSeries.Sequence name="Sign in" durationInFrames={sceneDuration("signin")}>
          <FlowScene
            scene="signin"
            clip="signin"
            label="sonoscope / sign in"
            clipStart={3.3}
            captions={[["Sign in. Start *digging.*", 17]]}
            camera={[
              [3.3, 1.35, 0.5, 0.42],
              [4.6, 1.75, 0.74, 0.47],
              [9.7, 1.75, 0.74, 0.47],
            ]}
          />
        </TransitionSeries.Sequence>
        {transition("upload", "glide")}
        <TransitionSeries.Sequence name="Upload" durationInFrames={sceneDuration("upload")}>
          <FlowScene
            scene="upload"
            clip="upload"
            label="sonoscope / upload"
            clipStart={1.0}
            speed={0.94}
            captions={[
              ["Drop in *any* track.", 25],
              ["Its genre, detected *instantly.*", 29, "type"],
            ]}
            camera={[
              [1.0, 1.3, 0.4, 0.62],
              [1.8, 1.6, 0.32, 0.8],
              [3.4, 1.6, 0.32, 0.8],
              [4.4, 1.6, 0.36, 0.55],
              [6.4, 1.6, 0.36, 0.55],
              [7.4, 1, 0.5, 0.5],
            ]}
          />
        </TransitionSeries.Sequence>
        {transition("analysis", "warp")}
        <TransitionSeries.Sequence name="Analysis" durationInFrames={sceneDuration("analysis")}>
          <FlowScene
            scene="analysis"
            clip="analysis"
            label="sonoscope / analyze"
            clipStart={1.4}
            captions={[
              ["AI finds the *pocket.*", 37],
              ["Six stems, every bar *measured.*", 41, "type"],
              ["The loop, chosen by *AI.*", 45],
            ]}
            camera={[
              [1.4, 1.3, 0.5, 0.55],
              [2.2, 1.7, 0.5, 0.62],
              [4.1, 1.7, 0.5, 0.62],
              [5.0, 1.8, 0.5, 0.45],
              [6.9, 1.8, 0.5, 0.45],
              [7.8, 1.25, 0.5, 0.4],
              [10, 1.25, 0.5, 0.4],
            ]}
          />
        </TransitionSeries.Sequence>
        {transition("sample", "glide")}
        <TransitionSeries.Sequence name="Sample" durationInFrames={sceneDuration("sample")}>
          <FlowScene
            scene="sample"
            clip="sample"
            label="sonoscope / loop"
            // "Play loop" is clicked 2.5 s into the clip: put the click on beat 50, where the loop's audio starts.
            clipStart={2.5 - local("sample", 50) / FPS}
            captions={[
              ["Press *play.*", 49],
              ["Hear the loop, *instantly.*", 53, "type"],
            ]}
            camera={[
              [1.2, 1.3, 0.6, 0.35],
              [2.1, 1.6, 0.62, 0.3],
              [3.3, 1.6, 0.62, 0.3],
              [4.4, 2.3, 0.43, 0.4],
              [11, 2.3, 0.43, 0.4],
            ]}
            overlay={<Ripples x={498} y={283} from={local("sample", 50)} to={local("sample", 60) - 24} bpm={LOOP_BPM} />}
            extra={
              <NowPlaying
                from={local("sample", 50)}
                to={local("sample", 59.5)}
                bpm={LOOP_BPM}
                title="Playing the loop"
                detail="city-stroll.mp3 · 0:42 – 0:53 · 90 BPM"
              />
            }
            audioLine
          />
        </TransitionSeries.Sequence>
        {transition("details", "glide")}
        <TransitionSeries.Sequence name="Details" durationInFrames={sceneDuration("details")}>
          <FlowScene
            scene="details"
            clip="details-cut"
            label="sonoscope / loop"
            clipStart={DETAILS.clipStart}
            captions={DETAILS.captions}
            camera={DETAILS.camera}
          />
        </TransitionSeries.Sequence>
        {transition("stems", "warp")}
        <TransitionSeries.Sequence name="Stems" durationInFrames={sceneDuration("stems")}>
          <FlowScene
            scene="stems"
            clip="stems"
            label="sonoscope / stem separator"
            clipStart={3.0}
            speed={1.3}
            captions={[
              ["Split any track into *stems.*", 73],
              ["Solo the *drums.*", 81],
            ]}
            camera={[
              [3.0, 1.2, 0.5, 0.55],
              [4.5, 1.5, 0.47, 0.64],
              [9.9, 1.5, 0.47, 0.64],
              [10.9, 1.8, 0.5, 0.56],
              [16, 1.8, 0.5, 0.56],
            ]}
            audioLine
          />
        </TransitionSeries.Sequence>
        {transition("library", "glide")}
        <TransitionSeries.Sequence name="Library" durationInFrames={sceneDuration("library")}>
          <FlowScene
            scene="library"
            clip="library"
            label="sonoscope / library"
            clipStart={0.8}
            speed={1.2}
            captions={[["Every loop, *saved.*", 85]]}
            camera={[
              [0.8, 1, 0.5, 0.5],
              [1.3, 1, 0.5, 0.5],
              [2.5, 1.9, 0.3, 0.52],
              [4.6, 1.9, 0.3, 0.52],
              [5.9, 1.9, 0.66, 0.52],
              [10, 1.9, 0.66, 0.52],
            ]}
          />
        </TransitionSeries.Sequence>
        {transition("plans", "glide")}
        <TransitionSeries.Sequence name="Plans" durationInFrames={sceneDuration("plans")}>
          <PlansScene />
        </TransitionSeries.Sequence>
        {transition("end", "recede")}
        <TransitionSeries.Sequence name="End card" durationInFrames={sceneDuration("end")}>
          <EndCard tagline={tagline} />
        </TransitionSeries.Sequence>
      </TransitionSeries>
      <LightSweep />
      <Burst at={f(CUTS.final)} y={428} />
      {/* Mixed, ducked under the sample and normalised to -14 LUFS by capture/soundtrack.ts. */}
      <Audio name="Soundtrack" src={staticFile("soundtrack.wav")} />
      <FadeToBlack />
    </AbsoluteFill>
  );
};
