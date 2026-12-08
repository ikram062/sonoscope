// Mirrors web/src/index.css so the video matches the app.
// loadFont() blocks rendering until the font is ready, so frames never
// get captured with a fallback font.
import { loadFont as loadGeist } from "@remotion/google-fonts/Geist";
import { loadFont as loadInstrumentSerif } from "@remotion/google-fonts/InstrumentSerif";

const { fontFamily: sans } = loadGeist("normal", {
  weights: ["400", "500", "600"],
  subsets: ["latin"],
});
const { fontFamily: serif } = loadInstrumentSerif("normal", {
  weights: ["400"],
  subsets: ["latin"],
});

export const theme = {
  background: "#07070a",
  foreground: "#f4f1ea",
  muted: "rgba(244, 241, 234, 0.55)",
  serif,
  sans,
};
