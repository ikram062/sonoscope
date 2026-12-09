import { Composition, Still } from "remotion";
import { Demo } from "./Demo";
import { DURATION, FPS } from "./timeline";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="Demo"
        component={Demo}
        durationInFrames={DURATION}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={{ tagline: "Find the moment worth *looping.*" }}
      />
      <Still id="Logo" component={LogoStill} width={480} height={480} />
    </>
  );
};

import { Mark } from "./components/Mark";
const LogoStill: React.FC = () => (
  <div style={{ width: 480, height: 480, background: "#07070a", display: "grid", placeItems: "center" }}>
    <Mark size={400} draw={[1, 1, 1, 1]} open={1} />
  </div>
);
