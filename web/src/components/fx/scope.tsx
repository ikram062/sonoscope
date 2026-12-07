/**
 * The "scope" language: instrument-panel details that make sonoscope feel like
 * an oscilloscope rather than a web page. Everything here animates transforms
 * and opacity only, so it stays on the compositor.
 */

/** Four reticle brackets pinned to the corners of the nearest positioned parent. */
export function ScopeCorners({ inset = 10, size = 12 }: { inset?: number; size?: number }) {
  const corners = [
    "left-0 top-0 border-l border-t",
    "right-0 top-0 border-r border-t",
    "bottom-0 left-0 border-b border-l",
    "bottom-0 right-0 border-b border-r",
  ];
  return (
    <span aria-hidden className="pointer-events-none absolute" style={{ inset }}>
      {corners.map((c) => (
        <span key={c} className={`absolute border-paper/25 ${c}`} style={{ width: size, height: size }} />
      ))}
    </span>
  );
}
