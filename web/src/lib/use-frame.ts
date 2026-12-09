import { useEffect, useRef } from "react";

/**
 * Runs `cb` on every animation frame while the component is mounted, with the time
 * since the last frame in ms (capped, so a background tab doesn't jump). For
 * visuals that follow audio: they write styles directly instead of re-rendering.
 */
export function useFrame(cb: (dt: number, now: number) => void) {
  const latest = useRef(cb);
  useEffect(() => {
    latest.current = cb;
  });
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      latest.current(Math.min(100, now - last), now);
      last = now;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
}

/** Eases `from` toward `to` over a frame of `dt` ms; `ms` is the time to cover ~63%. */
export const approach = (from: number, to: number, dt: number, ms: number) => from + (to - from) * (1 - Math.exp(-dt / ms));
