// Mirrors web/src/index.css and web/src/lib/sonoscope.ts so the video matches the app.
// loadFont() blocks rendering until the font is ready, so frames never
// get captured with a fallback font.
import { loadFont as loadGeist } from "@remotion/google-fonts/Geist";
import { loadFont as loadGeistMono } from "@remotion/google-fonts/GeistMono";
import { loadFont as loadInstrumentSerif } from "@remotion/google-fonts/InstrumentSerif";

const { fontFamily: sans } = loadGeist("normal", { weights: ["400", "500"], subsets: ["latin"] });
const { fontFamily: mono } = loadGeistMono("normal", { weights: ["400"], subsets: ["latin"] });
const { fontFamily: serif } = loadInstrumentSerif("normal", { weights: ["400"], subsets: ["latin"] });
// The app's signature: one word per headline in Instrument Serif italic ("worth *looping.*").
loadInstrumentSerif("italic", { weights: ["400"], subsets: ["latin"] });

export const theme = {
  background: "#07070a",
  foreground: "#f4f1ea",
  hairline: "rgba(244, 241, 234, 0.08)",
  muted: "rgba(244, 241, 234, 0.55)",
  serif,
  sans,
  mono,
};

/** The four spectrum stops of the app. */
export const palette = {
  mint: "#8ef0c9",
  iris: "#9fb4ff",
  orchid: "#e6a8ff",
  peach: "#ffc29a",
} as const;

/** Layout, in 1920x1080 composition pixels. Safe area: 8% = 154 px / 86 px. */
export const layout = {
  windowWidth: 1200,
  barHeight: 40,
  windowTop: 112,
  /** Captions sit under the window, clear of the 1.06 push-in. */
  captionTop: 906,
  captionSize: 48,
} as const;

export const EXPO_OUT = [0.16, 1, 0.3, 1] as const;
