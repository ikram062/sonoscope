import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Mic2, Repeat } from "lucide-react";
import type { LyricLine, Lyrics } from "../lib/lyrics-api";

/**
 * Lyrics, the way streaming apps show them: big lines over the blurred cover, the
 * sung line bright and the rest faded, scrolling on their own as the song plays.
 * With word timings, each word fills in as it is sung. Lines inside the loop are
 * marked, so a producer sees at a glance whether the sample has words in it.
 *
 * Without `getTime` (no song playing, or no timings) it is a calm, scrollable page.
 *
 * With `color` (a colour taken from the cover, see useCoverColor) it takes the look
 * of Spotify's lyrics: the panel is that colour, the sung line white, the lines to
 * come dark and the ones already sung a soft white.
 */

/** Text colours for each line state, over the default dark panel or a cover colour. */
const PALETTE = {
  dark: {
    now: "var(--color-paper)",
    past: "color-mix(in srgb, var(--color-paper) 28%, transparent)",
    next: "color-mix(in srgb, var(--color-paper) 42%, transparent)",
    plain: "color-mix(in srgb, var(--color-paper) 75%, transparent)",
  },
  color: {
    now: "#ffffff",
    past: "rgba(255,255,255,.62)",
    next: "rgba(0,0,0,.58)",
    plain: "rgba(255,255,255,.9)",
  },
};
export function LyricsView({
  lyrics,
  getTime,
  playing = false,
  offset = 0,
  loop,
  onSeek,
  artwork,
  credit = true,
  className = "h-[420px]",
  note,
  action,
  color,
}: {
  lyrics: Lyrics;
  /** The song position in seconds. */
  getTime?: () => number;
  playing?: boolean;
  /** Add to a lyric time to get the song time (see alignLyrics). */
  offset?: number;
  /** The loop, in song seconds. */
  loop?: [number, number] | null;
  onSeek?: (songSeconds: number) => void;
  artwork?: string | null;
  credit?: boolean;
  className?: string;
  /** A line under the header, e.g. "Synced to your track". */
  note?: ReactNode;
  /** A control in the header, e.g. a play button. */
  action?: ReactNode;
  /** The panel colour (from the cover): switches to the Spotify-style look. */
  color?: string | null;
}) {
  const ink = color ? PALETTE.color : PALETTE.dark;
  const timed = !!getTime && !!lyrics.lines && lyrics.sync !== "none";
  const lines: LyricLine[] = useMemo(
    () =>
      lyrics.lines ??
      (lyrics.plain ?? "").split("\n").map((text, i) => ({ start: i, end: null, text: text.trim() })),
    [lyrics],
  );

  const box = useRef<HTMLDivElement>(null);
  const rows = useRef<(HTMLParagraphElement | null)[]>([]);
  const [active, setActive] = useState(-1);
  const [word, setWord] = useState(-1);
  // The reader scrolled by hand: stop following (and un-blur) for a few seconds.
  const [browsing, setBrowsing] = useState(false);
  const browseTimer = useRef(0);
  const glideRaf = useRef(0);

  /** Scrolls the box to `top` along an ease-out glide (the browser's smooth scroll restarts abruptly). */
  const glide = (top: number) => {
    const c = box.current;
    if (!c) return;
    cancelAnimationFrame(glideRaf.current);
    const target = Math.max(0, Math.min(c.scrollHeight - c.clientHeight, top));
    let y = c.scrollTop;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      y += (target - y) * (1 - Math.exp(-dt / 140));
      if (Math.abs(target - y) < 0.5) y = target;
      c.scrollTop = y;
      if (y !== target) glideRaf.current = requestAnimationFrame(step);
    };
    glideRaf.current = requestAnimationFrame(step);
  };
  useEffect(
    () => () => {
      cancelAnimationFrame(glideRaf.current);
      clearTimeout(browseTimer.current);
    },
    [],
  );
  const browse = () => {
    cancelAnimationFrame(glideRaf.current);
    setBrowsing(true);
    clearTimeout(browseTimer.current);
    browseTimer.current = window.setTimeout(() => setBrowsing(false), 3500);
  };

  // Follow the song: which line (and word) is being sung, from the playhead.
  useEffect(() => {
    if (!timed) return;
    let raf = 0;
    const tick = () => {
      const t = getTime!() - offset;
      let i = -1;
      for (let k = 0; k < lines.length; k++) if (lines[k].start <= t + 0.05) i = k;
      setActive(i);
      const words = i >= 0 ? lines[i].words : undefined;
      if (words?.length) {
        let w = -1;
        for (let k = 0; k < words.length; k++) if (words[k].start <= t + 0.03) w = k;
        setWord(w);
        // Fill of the current word, for the karaoke sweep.
        const el = rows.current[i];
        if (el && w >= 0) {
          const next = words[w + 1]?.start ?? lines[i].end ?? words[w].start + 0.6;
          const p = Math.max(0, Math.min(1, (t - words[w].start) / Math.max(0.08, next - words[w].start)));
          el.style.setProperty("--fill", `${Math.round(p * 100)}%`);
        }
      } else setWord(-1);
      // Every frame while playing; a few times a second when paused, so a seek shows too.
      raf = playing ? requestAnimationFrame(tick) : window.setTimeout(tick, 250);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(raf);
    };
  }, [timed, getTime, playing, offset, lines]);

  const inLoop = (l: LyricLine) => !!loop && !!l.text && l.start + offset >= loop[0] - 0.05 && l.start + offset < loop[1] - 0.05;
  const firstInLoop = loop ? lines.findIndex(inLoop) : -1;
  const loopHasWords = firstInLoop >= 0;

  // Before anything plays, show the loop's lines (or the first ones) rather than empty space.
  useEffect(() => {
    const c = box.current;
    if (!c || active >= 0) return;
    const el = rows.current[Math.max(0, firstInLoop)];
    if (el) c.scrollTo({ top: Math.max(0, el.offsetTop - c.clientHeight * 0.3) });
  }, [firstInLoop, active, lines]);

  // Keep the sung line a little above the middle, unless the reader is scrolling.
  useEffect(() => {
    const el = rows.current[active];
    const c = box.current;
    if (!el || !c || browsing) return;
    glide(el.offsetTop - c.clientHeight * 0.42 + el.clientHeight / 2);
  }, [active, browsing]);

  // While it plays, lines further from the sung one soften (as Apple Music does).
  const soft = timed && playing && !browsing && active >= 0;

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-white/[.08] bg-ink transition-colors duration-700 ${className}`}
      style={color ? { backgroundColor: color } : undefined}
    >
      {color ? (
        <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-white/[.06] via-transparent to-black/25" />
      ) : artwork && (
        <div
          aria-hidden
          className="absolute inset-0 scale-125 bg-cover bg-center opacity-40 blur-3xl saturate-150"
          style={{ backgroundImage: `url(${artwork})` }}
        />
      )}
      {!color && <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-ink/30 via-ink/55 to-ink/85" />}

      <div className="relative flex h-full flex-col">
        <div className="flex items-center justify-between gap-3 px-6 pt-5">
          <p className={`flex shrink-0 items-center gap-1.5 ${color ? "text-[13px] font-bold tracking-[-.01em] text-white" : "label-mono"}`}>
            <Mic2 size={13} /> Lyrics
          </p>
          <div className={`flex min-w-0 items-center gap-2 whitespace-nowrap text-[11px] ${color ? "text-white/80" : "text-paper/50"}`}>
            {loop && lyrics.lines && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${loopHasWords ? "bg-peach/15 text-peach" : "bg-mint/15 text-mint"}`}
              >
                <Repeat size={11} /> {loopHasWords ? "Words in your loop" : "No words in your loop"}
              </span>
            )}
            {note && <span className="min-w-0 truncate">{note}</span>}
            {action}
          </div>
        </div>

        {lyrics.instrumental ? (
          <p className="m-auto font-serif text-3xl italic text-paper/60">Instrumental</p>
        ) : (
          <div
            ref={box}
            onWheel={browse}
            onTouchMove={browse}
            className="relative min-h-0 flex-1 overflow-y-auto px-6 pb-48 pt-14 [scrollbar-width:none] [mask-image:linear-gradient(to_bottom,transparent,transparent_4%,black_20%,black_80%,transparent)]"
          >
            {lines.map((l, i) => {
              const state = !timed ? "plain" : i === active ? "now" : i < active ? "past" : "next";
              const loopy = inLoop(l);
              const canSeek = timed && !!onSeek && !!l.text;
              const blur = soft ? Math.min(2, Math.max(0, Math.abs(i - active) - 1) * 0.6) : 0;
              return (
                <p
                  key={i}
                  ref={(el) => {
                    rows.current[i] = el;
                  }}
                  onClick={canSeek ? () => onSeek!(l.start + offset) : undefined}
                  style={{
                    transformOrigin: "left center",
                    color: ink[state],
                    opacity: l.text ? 1 : 0.6,
                    // Plain CSS transitions: the browser animates them off the main thread.
                    transform: `scale(${state === "now" || !timed ? 1 : 0.965})`,
                    filter: blur ? `blur(${blur}px)` : "blur(0px)",
                    transition:
                      "color .35s ease-out, filter .6s cubic-bezier(.22,1,.36,1), transform .6s cubic-bezier(.22,1,.36,1)",
                  }}
                  className={[
                    "relative rounded-lg pl-3 pr-2 tracking-[-.02em]",
                    color
                      ? "my-2 py-1 text-[24px] font-bold leading-[1.22] sm:text-[30px]"
                      : "my-1.5 py-1 text-[22px] font-semibold leading-snug sm:text-[26px]",
                    canSeek ? (color ? "cursor-pointer hover:underline decoration-2 underline-offset-4" : "cursor-pointer hover:bg-white/[.04]") : "",
                    !l.text ? "text-base" : "",
                  ].join(" ")}
                >
                  {loopy && (
                    <span
                      aria-hidden
                      className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full ${state === "now" ? "bg-mint" : "bg-mint/45"}`}
                    />
                  )}
                  {i === firstInLoop && (
                    <span className="mb-1 block font-mono text-[10px] font-normal uppercase tracking-[.14em] text-mint/80">
                      Your loop
                    </span>
                  )}
                  {!l.text ? (
                    <span className="tracking-[.4em]">• • •</span>
                  ) : state === "now" && l.words?.length ? (
                    l.words.map((w, k) => (
                      <span
                        key={k}
                        className={k === word ? "bg-clip-text text-transparent" : ""}
                        style={
                          k === word
                            ? { backgroundImage: `linear-gradient(90deg, ${ink.now} var(--fill, 0%), ${ink.next} var(--fill, 0%))` }
                            : { color: k < word ? ink.now : ink.next }
                        }
                      >
                        {w.text}
                      </span>
                    ))
                  ) : (
                    l.text
                  )}
                </p>
              );
            })}
          </div>
        )}

        {credit && (
          <p className={`px-6 pb-4 text-[10px] ${color ? "text-white/55" : "text-paper/30"}`}>
            Lyrics from {lyrics.source === "lyrica" ? "Lyrica" : "LRCLIB"}
            {lyrics.sync === "word" ? " · word by word" : lyrics.sync === "line" ? " · line by line" : ""}
          </p>
        )}
      </div>
    </div>
  );
}
