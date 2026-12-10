import { useState } from "react";
import Tooltip from "@mui/material/Tooltip";
import { AnimatePresence, motion } from "motion/react";
import { Check, KeyboardMusic } from "lucide-react";
import { downloadBlob, stemToMidi } from "../lib/midi";
import { track } from "../lib/analytics";

/**
 * Turn one stem into a .mid file (Basic Pitch, in the browser) and download it. A ring
 * fills while it listens; `onResult` gets a line for the page's toast.
 */
export function MidiButton({
  stem,
  ready,
  buffer,
  start,
  end,
  bpm,
  fileName,
  where,
  onResult,
  className = "",
}: {
  stem: string;
  /** The stem's audio has loaded. */
  ready: boolean;
  /** The stem's decoded audio. */
  buffer: () => AudioBuffer | null;
  start?: number;
  end?: number;
  bpm?: number;
  /** Without .mid. */
  fileName: string;
  where: "loop" | "stems";
  onResult?: (message: string) => void;
  className?: string;
}) {
  const [busy, setBusy] = useState<number | null>(null); // progress 0-1 while converting
  const [done, setDone] = useState(false);

  const run = async () => {
    const audio = buffer();
    if (!audio || busy !== null) return;
    setBusy(0);
    const t0 = performance.now();
    try {
      const { blob, notes } = await stemToMidi(audio, { stem, start, end, bpm, name: fileName, onProgress: setBusy });
      track("midi_exported", { stem, where, notes, seconds: Math.round((performance.now() - t0) / 100) / 10 });
      if (!notes) {
        onResult?.(`No notes heard in the ${stem}`);
        return;
      }
      downloadBlob(blob, `${fileName}.mid`);
      onResult?.(`${notes} notes from the ${stem}, saved as MIDI`);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch {
      onResult?.(`Couldn't turn the ${stem} into MIDI`);
    } finally {
      setBusy(null);
    }
  };

  const r = 13;
  const around = 2 * Math.PI * r;
  return (
    <Tooltip title={busy !== null ? `Listening for notes… ${Math.round(busy * 100)}%` : `${stem} to MIDI`}>
      <span className={className}>
        <motion.button
          type="button"
          whileTap={{ scale: 0.85 }}
          onClick={run}
          disabled={busy !== null || !ready}
          aria-label={`Download the ${stem} as MIDI`}
          aria-busy={busy !== null}
          className="relative grid size-8 place-items-center rounded-full text-paper/40 transition-colors hover:bg-white/[.06] hover:text-paper disabled:cursor-default disabled:hover:bg-transparent"
        >
          {busy !== null && (
            <svg viewBox="0 0 32 32" aria-hidden className="absolute inset-0 -rotate-90">
              <circle cx="16" cy="16" r={r} fill="none" stroke="rgb(255 255 255 / .1)" strokeWidth="2" />
              <circle
                cx="16"
                cy="16"
                r={r}
                fill="none"
                stroke="var(--color-mint)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={around}
                strokeDashoffset={around * (1 - Math.max(0.04, busy))}
                style={{ transition: "stroke-dashoffset .25s ease-out" }}
              />
            </svg>
          )}
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={done ? "done" : "midi"}
              initial={{ scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.5, opacity: 0 }}
              transition={{ duration: 0.15 }}
              className={done ? "text-mint" : busy !== null ? "text-paper/70" : ""}
            >
              {done ? <Check size={14} /> : <KeyboardMusic size={14} />}
            </motion.span>
          </AnimatePresence>
        </motion.button>
      </span>
    </Tooltip>
  );
}
