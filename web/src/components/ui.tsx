import { type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import NumberFlow, { type Format } from "@number-flow/react";
import { Check, Drum, Guitar, Mic2, Music2, Pause, Piano, Play } from "lucide-react";
import { ease } from "../lib/motion";

/* ---------- Typography ---------- */

/** Small label above a heading or panel. */
export function Eyebrow({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-[.08em] text-paper/45">
      {icon}
      {children}
    </p>
  );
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

/* ---------- Numbers ---------- */

/** Rolling-digit number (NumberFlow) with tabular figures. */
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
      className={`tabular-nums ${className}`}
      willChange
    />
  );
}

/* ---------- Playback ---------- */

/** Small equaliser used as a "playing" indicator. */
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
  size = 40,
  label,
  color,
  disabled,
}: {
  playing: boolean;
  onClick: () => void;
  size?: number;
  label: string;
  /** Fill colour instead of paper (e.g. a library item's genre colour). */
  color?: string;
  disabled?: boolean;
}) {
  const icon = Math.round(size * 0.38);
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="relative z-10 grid shrink-0 place-items-center rounded-full text-on-accent transition-[filter,transform] duration-150 hover:brightness-90 active:scale-95 disabled:opacity-40"
      style={{ width: size, height: size, background: color ?? "var(--color-paper)" }}
    >
      {playing ? (
        <Pause size={icon} fill="currentColor" strokeWidth={0} />
      ) : (
        <Play size={icon} fill="currentColor" strokeWidth={0} className="ml-[8%]" />
      )}
    </button>
  );
}

/* ---------- Portaled bars & toasts (escape the page's transform) ---------- */

/**
 * Bottom bar for a page's main actions. Rendered in a portal so page
 * transforms don't break `position: fixed`.
 */
export function ActionBar({ children, width = "max-w-3xl" }: { children: ReactNode; width?: string }) {
  return createPortal(
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease, delay: 0.1 }}
      className="pointer-events-none fixed bottom-0 left-0 right-0 z-40 px-3 pb-3 sm:px-6 sm:pb-5 lg:left-[var(--sidebar-w,0px)]"
    >
      <div
        className={`surface pointer-events-auto mx-auto rounded-xl bg-ink-2/95 shadow-[0_8px_30px_rgba(0,0,0,.45)] backdrop-blur ${width}`}
      >
        {children}
      </div>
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
          transition={{ duration: 0.2, ease }}
          className="surface fixed inset-x-0 top-4 z-[70] mx-auto flex w-fit items-center gap-2 rounded-lg bg-ink-3 px-3.5 py-2 text-sm shadow-lg"
        >
          <Check size={15} className="text-success" />
          {message}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
