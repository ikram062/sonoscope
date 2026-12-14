import { useEffect, useRef } from "react";

type FrameFn = (dt: number, now: number) => void;

// One clock for every moving thing on the page: they all advance on the same frame,
// with the same dt, so nothing drifts against anything else and one busy callback
// doesn't stall another's loop.
const subscribers = new Set<{ current: FrameFn }>();
let raf = 0;
let last = 0;

function tick(now: number) {
  // Capped: after a hitch or a background tab, things carry on instead of jumping.
  const dt = Math.min(50, Math.max(0, now - last));
  last = now;
  for (const s of subscribers) {
    try {
      s.current(dt, now);
    } catch (err) {
      console.error(err);
    }
  }
  raf = subscribers.size ? requestAnimationFrame(tick) : 0;
}

/**
 * Runs `cb` on every animation frame while the component is mounted, with the time
 * since the last frame in ms (capped, so a background tab doesn't jump). For
 * visuals that follow audio: they write styles directly instead of re-rendering.
 */
export function useFrame(cb: FrameFn) {
  const latest = useRef(cb);
  useEffect(() => {
    latest.current = cb;
  });
  useEffect(() => {
    const sub = latest;
    subscribers.add(sub);
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
    return () => {
      subscribers.delete(sub);
    };
  }, []);
}

/** Eases `from` toward `to` over a frame of `dt` ms; `ms` is the time to cover ~63%. */
export const approach = (from: number, to: number, dt: number, ms: number) => from + (to - from) * (1 - Math.exp(-dt / ms));
