import { Link } from "react-router-dom";

/**
 * The sonoscope mark: a scope reticle (a ring broken at the four cardinal
 * points) with a sound-wave packet passing through its centre.
 */

const R = 19;
const CIRC = 2 * Math.PI * R;
const GAP = 4.6;
const DASH = CIRC / 4 - GAP;

/** Gaussian-enveloped sine, i.e. a single "packet" of sound. */
function wavePath(amp = 9.5) {
  const pts: string[] = [];
  for (let x = 9; x <= 39; x += 0.75) {
    const u = x - 24;
    const y = 24 - amp * Math.exp(-((u / 6.6) ** 2)) * Math.sin(u * 0.86);
    pts.push(`${pts.length ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return pts.join("");
}

const WAVE = wavePath();

export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden className={className}>
      <circle
        cx="24"
        cy="24"
        r={R}
        stroke="currentColor"
        strokeOpacity=".45"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={`${DASH} ${GAP}`}
        strokeDashoffset={DASH + GAP / 2}
        transform="rotate(-45 24 24)"
      />
      <path d={WAVE} stroke="var(--color-brand)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Mark + wordmark, linking home. */
export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" aria-label="sonoscope home" className="flex items-center gap-2 text-paper">
      <Mark size={26} />
      {!compact && <span className="text-[15px] font-semibold tracking-[-.02em]">sonoscope</span>}
    </Link>
  );
}
