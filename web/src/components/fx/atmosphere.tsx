import { usePreferences } from "../../lib/preferences";

/**
 * The app's backdrop: a few large, heavily blurred washes of the palette that
 * drift very slowly, a soft light from the top, and fine film grain on top so
 * the gradients read as atmosphere rather than as flat CSS gradients.
 * Fixed behind everything, transforms only, still under reduced motion.
 */
export function Atmosphere() {
  const { prefs } = usePreferences();
  const still = !prefs.animatedBackground || prefs.reduceMotion;
  return (
    <div aria-hidden className={`pointer-events-none fixed inset-0 -z-0 overflow-hidden ${still ? "atmosphere-still" : ""}`}>
      <div className="mist mist-a" />
      <div className="mist mist-b" />
      <div className="mist mist-c" />
      <div className="absolute inset-x-0 top-0 h-[60vh] bg-[radial-gradient(60%_100%_at_50%_0%,rgb(244_241_234/.06),transparent_70%)]" />
      <div className="grain absolute inset-0" />
    </div>
  );
}
