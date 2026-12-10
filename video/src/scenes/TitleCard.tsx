import type React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { Mark } from "../components/Mark";
import { palette, theme } from "../theme";
import { f } from "../timeline";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const EXPO_OUT = Easing.bezier(0.16, 1, 0.3, 1);
const SMOOTH = Easing.bezier(0.65, 0, 0.35, 1);

const LOGO_BOX = 176;
/** Width of "Sonoscope" at 196px Instrument Serif. The slot eases from the logo's width to this. */
const WORD_WIDTH = 650;
const WORD_SIZE = 196;

/** The app's warm end of the spectrum: orchid into peach, with a touch of iris. */
const STOPS = [palette.orchid, palette.peach, palette.orchid, palette.iris];

/**
 * "Meet" arrives, the mark draws itself beside it, then the mark spins down and
 * dissolves into the word "Sonoscope", which unfolds from where the mark was:
 * "Meet Sonoscope", in the app's gradient.
 */
export const TitleCard: React.FC = () => {
  const frame = useCurrentFrame();
  const meetAt = f(0);
  const logoAt = f(1);
  const morphAt = f(3.5);
  const angle = 15 + frame * 0.45;

  const draw = [0, 1, 2, 3].map((i) =>
    interpolate(frame, [logoAt + i * 7, logoAt + i * 7 + 66], [0, 1], { ...clamp, easing: SMOOTH }),
  );
  // 0 → 1 across the morph: the mark leaves, the word arrives.
  const m = interpolate(frame, [morphAt, morphAt + 66], [0, 1], { ...clamp, easing: SMOOTH });
  const slot = interpolate(frame, [morphAt, morphAt + 80], [LOGO_BOX, WORD_WIDTH], {
    ...clamp,
    easing: Easing.spring({ damping: 200 }),
  });
  // The word opens outward from its centre, through a soft-edged mask.
  const r = interpolate(m, [0.15, 1], [0, 75], clamp);
  const mask = `linear-gradient(90deg, rgba(0,0,0,0) ${50 - r - 14}%, #000 ${50 - r}%, #000 ${50 + r}%, rgba(0,0,0,0) ${50 + r + 14}%)`;
  const sweep = ((frame * 0.25) % 300) - 100;

  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center" }}>
      {/* A soft orchid glow that blooms with the mark and stays under the name. */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(620px 360px at 50% 50%, rgba(230,168,255,0.2), rgba(255,194,154,0.07) 45%, rgba(0,0,0,0) 75%)`,
          opacity: interpolate(frame, [logoAt, logoAt + 120], [0, 1], { ...clamp, easing: EXPO_OUT }),
        }}
      />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 46,
          scale: String(interpolate(frame, [0, 300], [0.96, 1.02], { ...clamp, easing: Easing.bezier(0.33, 0, 0.67, 1) })),
        }}
      >
        <div
          style={{
            fontFamily: theme.sans,
            fontWeight: 500,
            fontSize: 150,
            letterSpacing: "-0.04em",
            lineHeight: 1,
            color: theme.foreground,
            paddingBottom: 6,
            opacity: interpolate(frame, [meetAt, meetAt + 40], [0, 1], { ...clamp, easing: EXPO_OUT }),
            filter: `blur(${interpolate(frame, [meetAt, meetAt + 46], [16, 0], { ...clamp, easing: EXPO_OUT })}px)`,
            translate: interpolate(frame, [meetAt, meetAt + 70], ["0px 22px", "0px 0px"], {
              ...clamp,
              easing: Easing.spring({ damping: 200 }),
            }),
          }}
        >
          Meet
        </div>
        <div style={{ position: "relative", width: slot, height: 240 }}>
          {/* The mark: draws on, opens, then spins down and dissolves into the word. */}
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: "50%",
              width: LOGO_BOX,
              height: LOGO_BOX,
              marginLeft: -LOGO_BOX / 2,
              marginTop: -LOGO_BOX / 2,
              opacity: interpolate(frame, [logoAt, logoAt + 12], [0, 1], clamp) * (1 - interpolate(m, [0.1, 0.75], [0, 1], clamp)),
              rotate: `${interpolate(frame, [logoAt, logoAt + 150], [-40, 0], { ...clamp, easing: Easing.spring({ damping: 200 }) }) + m * 160}deg`,
              scale: String(1 - 0.55 * m),
              filter: m > 0 ? `blur(${m * 14}px)` : undefined,
            }}
          >
            <Mark
              size={LOGO_BOX}
              draw={draw}
              open={interpolate(frame, [logoAt + 50, logoAt + 120], [0, 1], { ...clamp, easing: Easing.spring({ damping: 200 }) })}
              gradient={{ stops: STOPS, angle }}
            />
          </div>
          {/* The word, unfolding from the mark's centre. */}
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: "50%",
              translate: "-50% -54%",
              whiteSpace: "nowrap",
              fontFamily: theme.serif,
              fontSize: WORD_SIZE,
              lineHeight: 1.1,
              letterSpacing: `${interpolate(m, [0, 1], [0.12, -0.02])}em`,
              paddingBottom: 18,
              paddingRight: 8,
              backgroundImage: `linear-gradient(${angle + 90}deg, ${STOPS.join(", ")}), linear-gradient(100deg, rgba(255,255,255,0) ${sweep}%, rgba(255,255,255,0.55) ${sweep + 12}%, rgba(255,255,255,0) ${sweep + 24}%)`,
              backgroundBlendMode: "screen",
              backgroundClip: "text",
              WebkitBackgroundClip: "text",
              color: "transparent",
              WebkitMaskImage: mask,
              maskImage: mask,
              opacity: interpolate(m, [0.1, 0.5], [0, 1], clamp),
              scale: String(interpolate(m, [0, 1], [0.82, 1])),
              filter: `blur(${interpolate(m, [0.1, 1], [14, 0], clamp)}px)`,
            }}
          >
            Sonoscope
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
