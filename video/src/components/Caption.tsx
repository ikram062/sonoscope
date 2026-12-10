import type React from "react";
import { Easing, interpolate, useCurrentFrame } from "remotion";
import { layout, palette, theme } from "../theme";

/**
 * How a line arrives:
 * - "blur": word by word, each one resolving out of a soft blur as it rises.
 * - "type": character by character behind a caret, like typing into the app.
 */
export type TextEffect = "blur" | "type";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const EXPO_OUT = Easing.bezier(0.16, 1, 0.3, 1);
const EXIT = Easing.bezier(0.7, 0, 0.84, 0);

/** Frames between words (blur) and per character (type). */
const WORD_STAGGER = 6;
const CHAR_FRAMES = 2.2;

/** A word wrapped in *asterisks* is the accent word: Instrument Serif italic, in the app's spectrum. */
const parse = (text: string) =>
  text.split(" ").map((w) => {
    const accent = w.startsWith("*") && w.endsWith("*") && w.length > 2;
    return { word: accent ? w.slice(1, -1) : w, accent };
  });

/** Serif italic in a slow, seamless orchid → peach → iris shimmer, sized to sit level with Geist. */
const accentStyle = (frame: number): React.CSSProperties => ({
  fontFamily: theme.serif,
  fontStyle: "italic",
  fontWeight: 400,
  fontSize: "1.2em",
  letterSpacing: "-0.005em",
  lineHeight: 1,
  paddingRight: "0.06em",
  backgroundImage: `linear-gradient(100deg, ${palette.orchid}, ${palette.peach}, ${palette.iris}, ${palette.orchid})`,
  backgroundSize: "520px 100%",
  backgroundRepeat: "repeat-x",
  backgroundPosition: `${-frame * 1.6}px 0px`,
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
});

/**
 * A line of text that animates in on frame `at` and, with `out`, blurs away
 * in the 18 frames before `out`. Inline: position it with the wrapper.
 */
export const AnimatedText: React.FC<{
  text: string;
  at: number;
  out?: number;
  effect?: TextEffect;
  color?: string;
  style?: React.CSSProperties;
}> = ({ text, at, out, effect = "blur", color = theme.foreground, style }) => {
  const frame = useCurrentFrame();
  const words = parse(text);
  const exit = out === undefined ? 0 : interpolate(frame, [out - 18, out], [0, 1], { ...clamp, easing: EXIT });

  // Typing: characters reveal in place over the full, invisible line, so nothing shifts as it types.
  const typed = Math.floor(Math.max(0, frame - at) / CHAR_FRAMES);
  const starts: number[] = [];
  words.reduce((c, w, i) => ((starts[i] = c), c + w.word.length + 1), 0);
  const totalChars = starts[words.length - 1] + words[words.length - 1].word.length;
  const doneAt = at + totalChars * CHAR_FRAMES;
  const caretWord = Math.max(0, starts.filter((c) => c <= Math.min(typed, totalChars)).length - 1);

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "baseline",
        justifyContent: "center",
        gap: "0.26em",
        color,
        opacity: 1 - exit,
        filter: exit > 0 ? `blur(${exit * 10}px)` : undefined,
        translate: `0px ${-exit * 10}px`,
        ...style,
      }}
    >
      {words.map(({ word, accent }, i) => {
        const base: React.CSSProperties = accent ? accentStyle(frame) : {};
        if (effect === "type") {
          if (frame < at) return <span key={i} style={{ ...base, visibility: "hidden" }}>{word}</span>;
          const n = Math.max(0, Math.min(word.length, typed - starts[i]));
          return (
            <span key={i} style={{ ...base, display: "inline-block" }}>
              <span>{word.slice(0, n)}</span>
              {i === caretWord ? <Caret frame={frame} doneAt={doneAt} /> : null}
              <span style={{ visibility: "hidden" }}>{word.slice(n)}</span>
            </span>
          );
        }
        const start = at + i * WORD_STAGGER;
        return (
          <span
            key={i}
            style={{
              ...base,
              display: "inline-block",
              opacity: interpolate(frame, [start, start + 30], [0, 1], { ...clamp, easing: EXPO_OUT }),
              filter: `blur(${interpolate(frame, [start, start + 34], [14, 0], { ...clamp, easing: EXPO_OUT })}px)`,
              translate: interpolate(frame, [start, start + 48], ["0px 16px", "0px 0px"], {
                ...clamp,
                easing: Easing.spring({ damping: 200 }),
              }),
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

/** The typing caret: solid while typing, then two soft blinks, then gone. */
const Caret: React.FC<{ frame: number; doneAt: number }> = ({ frame, doneAt }) => {
  const after = frame - doneAt;
  const blink = after <= 0 ? 1 : 0.5 + 0.5 * Math.cos((after / 34) * 2 * Math.PI);
  const fade = interpolate(after, [50, 74], [1, 0], clamp);
  return (
    <span style={{ display: "inline-block", position: "relative", width: 0, height: "1em", verticalAlign: "-0.12em" }}>
      <span
        style={{
          position: "absolute",
          left: "0.04em",
          top: 0,
          width: "0.07em",
          height: "1em",
          borderRadius: 2,
          background: `linear-gradient(180deg, ${palette.orchid}, ${palette.peach})`,
          opacity: (frame < 0 ? 0 : 1) * blink * fade,
        }}
      />
    </span>
  );
};

/** A caption under the window: Geist 500, with the app's serif-italic accent word. */
export const Caption: React.FC<{ text: string; at: number; out?: number; effect?: TextEffect }> = ({
  text,
  at,
  out,
  effect,
}) => (
  <div
    style={{
      position: "absolute",
      top: layout.captionTop - 6,
      left: 0,
      right: 0,
      display: "flex",
      justifyContent: "center",
      fontFamily: theme.sans,
      fontWeight: 500,
      fontSize: layout.captionSize,
      lineHeight: 1.25,
      letterSpacing: "-0.025em",
    }}
  >
    <AnimatedText text={text} at={at} out={out} effect={effect} />
  </div>
);
