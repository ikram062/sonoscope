import { useEffect, useRef } from "react";

/**
 * Hero backdrop: a few thin oscilloscope traces drifting across a canvas.
 * Mostly neutral, one trace in the brand colour. Pauses when off-screen and
 * holds still for prefers-reduced-motion.
 */
export function ScopeField({ className = "" }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = el.clientWidth;
      h = el.clientHeight;
      el.width = w * dpr;
      el.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    const traces = [
      { amp: 0.16, freq: 2.1, speed: 0.22, phase: 0, color: "rgba(237,237,239,.07)", width: 1 },
      { amp: 0.11, freq: 3.4, speed: -0.3, phase: 1.7, color: "rgba(237,237,239,.06)", width: 1 },
      { amp: 0.2, freq: 1.6, speed: 0.16, phase: 3.1, color: "rgba(237,237,239,.05)", width: 1 },
      { amp: 0.07, freq: 5.2, speed: 0.42, phase: 0.6, color: "rgba(237,237,239,.05)", width: 1 },
      { amp: 0.13, freq: 2.7, speed: 0.26, phase: 2.2, color: "rgba(110,142,251,.38)", width: 1.25 },
    ];

    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(el);

    let raf = 0;
    let t = 4;
    let last = performance.now();
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible || document.hidden) return;
      if (!reduce) t += dt;

      ctx.clearRect(0, 0, w, h);
      const mid = h * 0.55;
      for (const tr of traces) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 4) {
          const u = x / w;
          // Gaussian envelope: traces swell in the middle and settle at the edges.
          const env = Math.exp(-(((u - 0.5) / 0.32) ** 2));
          const y =
            mid +
            h *
              env *
              (tr.amp * Math.sin(u * tr.freq * Math.PI * 2 + t * tr.speed * 2 + tr.phase) +
                tr.amp * 0.35 * Math.sin(u * tr.freq * 5.3 + t * tr.speed * 3.1));
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = tr.color;
        ctx.lineWidth = tr.width;
        ctx.stroke();
      }
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, []);

  return <canvas ref={canvas} aria-hidden className={`pointer-events-none ${className}`} />;
}
