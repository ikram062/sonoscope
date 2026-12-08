import { type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useTransform, type MotionValue } from "motion/react";
import NumberFlow, { type Format } from "@number-flow/react";
import { Check, Drum, Guitar, Mic2, Music2, Pause, Piano, Play } from "lucide-react";

/* ---------- Typography ---------- */

/** Section label: small mono caps, optionally led by an icon. */
export function Eyebrow({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <p className="label-mono flex items-center gap-2">
      {icon}
      {children}
    </p>
  );
}

/** Instrument Serif italic accent: the one decorative flourish in headings. */
export function Serif({ children }: { children: ReactNode; spectrum?: boolean }) {
  return <span className="font-serif font-normal italic tracking-[-.01em]">{children}</span>;
}

export function IconFor({ stem, size = 16 }: { stem: string; size?: number }) {
  const Icon =
    stem === "Vocals"
      ? Mic2
      : stem === "Drums"
        ? Drum
        : stem === "Guitar"
          ? Guitar
          : stem === "Piano"
            ? Piano
            : Music2;
  return <Icon size={size} />;
}

/**
 * A musical key ("D♭ major") in the serif italic. Instrument Serif has no
 * ♭/♯ glyphs, so the fallback font set them loose and low; draw the
 * accidental ourselves, raised and tucked against the note.
 */
export function KeyName({ value, className = "" }: { value: string; className?: string }) {
  const m = /^([A-G])([♭♯b#]?)\s*(.*)$/.exec(value.trim());
  if (!m) return <span className={`font-serif font-normal italic ${className}`}>{value}</span>;
  const [, note, acc, rest] = m;
  const sign = acc === "b" ? "♭" : acc === "#" ? "♯" : acc;
  return (
    <span className={`font-serif font-normal italic whitespace-nowrap ${className}`}>
      {note}
      {sign && (
        <span className="relative -top-[.3em] ml-[.04em] mr-[.14em] font-sans text-[.7em] font-light not-italic">
          {sign}
        </span>
      )}
      {rest && <> {rest}</>}
    </span>
  );
}

/* ---------- Numbers ---------- */

/** Rolling-digit number (NumberFlow) in the mono face. */
export function Num({
  value,
  format,
  suffix,
  prefix,
  className = "",
}: {
  value: number;
  format?: Format;
  suffix?: string;
  prefix?: string;
  className?: string;
}) {
  return (
    <NumberFlow
      value={value}
      format={format}
      suffix={suffix}
      prefix={prefix}
      className={`font-mono tabular-nums ${className}`}
      willChange
    />
  );
}

/* ---------- Playback ---------- */

/**
 * A channel's live level (0-1) as a thin bar under its fader. Put it inside a
 * relative wrapper around the slider.
 */
export function Meter({ level, color }: { level: MotionValue<number>; color: string }) {
  const scaleX = useTransform(level, (v) => v);
  const opacity = useTransform(level, (v) => 0.25 + 0.75 * v);
  return (
    <span aria-hidden className="pointer-events-none absolute inset-x-0 top-[calc(50%+6px)] h-[2px] overflow-hidden rounded-full">
      <motion.span className="block h-full origin-left rounded-full" style={{ scaleX, opacity, background: color }} />
    </span>
  );
}

/** Small animated equaliser used for "playing" / "listening" indicators. */
export function EqBars({
  className = "",
  count = 4,
  barClassName = "w-[3px]",
}: {
  className?: string;
  count?: number;
  barClassName?: string;
}) {
  return (
    <span aria-hidden className={`flex h-3.5 items-end gap-[2px] ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <motion.span
          key={i}
          className={`h-full origin-bottom rounded-full bg-current ${barClassName}`}
          animate={{ scaleY: [0.3, 1, 0.45, 0.85, 0.3] }}
          transition={{
            duration: 1.1 + (i % 3) * 0.15,
            repeat: Infinity,
            ease: "easeInOut",
            delay: i * 0.12,
          }}
        />
      ))}
    </span>
  );
}

/** Round play/pause button. */
export function PlayButton({
  playing,
  onClick,
  size = 48,
  label,
  color,
  disabled,
}: {
  playing: boolean;
  onClick: () => void;
  size?: number;
  label: string;
  /** Solid colour instead of paper (e.g. a library item's hue). */
  color?: string;
  disabled?: boolean;
}) {
  const icon = Math.round(size * 0.38);
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.95 }}
      transition={{ duration: 0.1 }}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="relative z-10 grid shrink-0 place-items-center rounded-full text-on-accent transition-[filter] duration-150 hover:brightness-110 disabled:opacity-40"
      style={{ width: size, height: size, background: color ?? "#f4f1ea" }}
    >
      {playing ? (
        <Pause size={icon} fill="currentColor" strokeWidth={0} />
      ) : (
        <Play size={icon} fill="currentColor" strokeWidth={0} className="ml-[8%]" />
      )}
    </motion.button>
  );
}

/* ---------- Portaled bars & toasts (escape the page's transform) ---------- */

/**
 * Bottom bar pinned to the viewport for a page's main actions. Rendered in a
 * portal so page transforms don't break `position: fixed`; it still follows the
 * page's hidden/show/exit variants. Pages leave room for it with bottom padding.
 */
export function ActionBar({ children }: { children: ReactNode; width?: string }) {
  return createPortal(
    <motion.div
      variants={{
        hidden: { y: "100%" },
        show: { y: "0%", transition: { duration: 0.3, ease: [0.16, 1, 0.3, 1], delay: 0.15 } },
        exit: { y: "100%", transition: { duration: 0.15 } },
      }}
      className="frost fixed inset-x-0 bottom-0 z-40 border-t border-white/[.08] bg-ink/70"
    >
      <div className="container-wide">{children}</div>
    </motion.div>,
    document.body,
  );
}

export function Toast({ message }: { message: string | null }) {
  return createPortal(
    <AnimatePresence>
      {message && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-x-0 top-20 z-[70] mx-auto flex w-fit items-center gap-2.5 rounded-[10px] border border-white/10 bg-ink-3 py-2.5 pl-3 pr-4 text-sm shadow-[0_12px_32px_-12px_rgba(0,0,0,.8)]"
        >
          <span className="grid size-5 place-items-center rounded-full bg-mint text-on-accent">
            <Check size={12} strokeWidth={3} />
          </span>
          {message}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** On/off switch. */
export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 shrink-0 rounded-full border transition-colors duration-200 ${checked ? "border-mint/40 bg-mint/85" : "border-white/[.12] bg-white/[.06] hover:bg-white/[.1]"}`}
    >
      <span
        className={`absolute top-[2px] size-[18px] rounded-full transition-[left,background-color] duration-200 ${checked ? "left-[18px] bg-ink" : "left-[2px] bg-paper/75"}`}
      />
    </button>
  );
}
