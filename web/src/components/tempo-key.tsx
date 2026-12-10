import { useEffect, useState, type CSSProperties } from "react";
import { Gauge } from "lucide-react";
import { previewTempoKey, type SongHit, type SongTempoKey } from "../lib/lyrics-api";
import { camelotCode, camelotKey, mixesWith, parseCamelot, type Camelot } from "../lib/camelot";

/** Below this, the runner-up key is shown too ("or E♭ minor"). */
const SURE = 0.35;

/**
 * The song page's tempo and key: measured on the 30 s preview by the same finder as
 * /tools/bpm-key, with the keys that mix cleanly with it and where they sit on the
 * Camelot wheel.
 */
export function TempoKey({ song, className = "", style }: { song: SongHit; className?: string; style?: CSSProperties }) {
  const id = song.preview ?? "";
  const [state, setState] = useState<{ id: string; value: SongTempoKey | null } | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    previewTempoKey(song)
      .then((value) => alive && setState({ id, value }))
      .catch(() => alive && setState({ id, value: null }));
    return () => {
      alive = false;
    };
  }, [song, id]);

  if (!id) return null;
  const result = state?.id === id ? state.value : undefined;
  const cam = parseCamelot(result?.camelot);
  const unsure = !!result && result.keyConfidence < SURE && !!result.altKey;

  return (
    <div className={`glass rounded-2xl p-5 ${className}`} style={style}>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-medium text-paper/85">
          <Gauge size={15} className="text-iris" /> Tempo & key
        </span>
        <span className="truncate text-[11px] text-paper/35">
          {result?.tempoFrom === "catalogue" ? "Tempo from Deezer · key from the preview" : "Measured on the preview"}
        </span>
      </div>

      {result === undefined ? (
        <div className="mt-4 flex items-center gap-6" aria-label="Measuring tempo and key">
          <div className="grid flex-1 grid-cols-2 gap-5">
            <div>
              <div className="shimmer h-9 w-20 rounded-lg bg-white/[.1]" />
              <div className="shimmer mt-2 h-3 w-28 rounded bg-white/[.07]" />
            </div>
            <div>
              <div className="shimmer h-9 w-32 rounded-lg bg-white/[.1]" />
              <div className="shimmer mt-2 h-3 w-16 rounded bg-white/[.07]" />
            </div>
          </div>
          <div className="shimmer hidden size-[104px] shrink-0 rounded-full bg-white/[.07] sm:block" />
        </div>
      ) : !result || (!result.bpm && !cam) ? (
        <p className="mt-3 text-sm text-paper/45">Couldn't measure this preview's tempo and key.</p>
      ) : (
        <div style={{ animation: "rise .5s cubic-bezier(.22,1,.36,1) backwards" }}>
          <div className="mt-4 flex items-center gap-6">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-5">
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl font-semibold tabular-nums tracking-[-.04em] text-paper sm:text-4xl">
                    {result.bpm ? Math.round(result.bpm) : "–"}
                  </span>
                  <span className="text-sm text-paper/45">BPM</span>
                </div>
                {(result.half || result.double) && (
                  <p className="mt-1.5 text-[11px] tabular-nums text-paper/40">
                    {[result.half && `half-time ${result.half}`, result.double && `double ${result.double}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-3xl font-semibold tracking-[-.04em] text-paper sm:text-4xl">
                    {result.key ?? "–"}
                  </span>
                  {cam && <span className="font-mono text-sm text-mint">{camelotCode(cam)}</span>}
                </div>
                <p className="mt-1.5 truncate text-[11px] text-paper/40">
                  {unsure ? (
                    <>
                      or {result.altKey}
                      {result.altCamelot && <span className="ml-1 font-mono">{result.altCamelot}</span>}
                    </>
                  ) : result.key ? (
                    "Key"
                  ) : (
                    "No clear key: mostly drums?"
                  )}
                </p>
              </div>
            </div>
            {cam && <Wheel at={cam} alt={unsure ? parseCamelot(result.altCamelot) : null} />}
          </div>

          {cam && (
            <div className="mt-5">
              <p className="text-[11px] text-paper/40">Mixes with</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {mixesWith(cam).map((m) => (
                  <span
                    key={camelotCode(m.key)}
                    title={m.why}
                    className="inline-flex items-center gap-2 rounded-full border border-white/[.1] bg-white/[.03] px-3 py-1 text-xs"
                  >
                    <span className="font-mono text-mint/90">{camelotCode(m.key)}</span>
                    <span className="text-paper/70">{camelotKey(m.key)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A ring sector between radii r0 and r1, around Camelot position n (12 at the top, clockwise). */
function sector(n: number, r0: number, r1: number) {
  const gap = 1.6;
  const a0 = ((n * 30 - 15 + gap) * Math.PI) / 180;
  const a1 = ((n * 30 + 15 - gap) * Math.PI) / 180;
  const p = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
  return `M${p(r1, a0)} A${r1} ${r1} 0 0 1 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 0 0 ${p(r0, a0)} Z`;
}

/** The Camelot wheel: majors (B) outside, minors (A) inside; the key lit, its mixes softer. */
function Wheel({ at, alt }: { at: Camelot; alt: Camelot | null }) {
  const near = new Set(mixesWith(at).map((m) => camelotCode(m.key)));
  const fill = (c: Camelot) => {
    const code = camelotCode(c);
    if (code === camelotCode(at)) return { fill: "var(--color-mint)", opacity: 1 };
    if (near.has(code)) return { fill: "var(--color-mint)", opacity: 0.32 };
    if (alt && code === camelotCode(alt)) return { fill: "var(--color-iris)", opacity: 0.35 };
    return { fill: "white", opacity: 0.06 };
  };
  return (
    <svg viewBox="-50 -50 100 100" aria-hidden className="hidden size-[104px] shrink-0 sm:block">
      {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
        <g key={n}>
          <path d={sector(n, 35, 48)} style={{ transition: "fill .4s, opacity .4s", ...fill({ n, letter: "B" }) }} />
          <path d={sector(n, 21, 34)} style={{ transition: "fill .4s, opacity .4s", ...fill({ n, letter: "A" }) }} />
        </g>
      ))}
      <text
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-paper font-mono"
        style={{ fontSize: 13, fontWeight: 600 }}
      >
        {camelotCode(at)}
      </text>
    </svg>
  );
}
