import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { ShieldCheck } from "lucide-react";
import {
  UPLOAD_TERMS,
  answerUploadConsent,
  useUploadConsentAsked,
} from "../lib/upload-consent";

/** The one-time agreement before a first upload. Mounted once, in the app frame. */
export function UploadConsentDialog() {
  const open = useUploadConsentAsked();
  return createPortal(
    <AnimatePresence>{open && <ConsentPanel />}</AnimatePresence>,
    document.body,
  );
}

/** The dialog while open: mounted fresh each time, so the box always starts unticked. */
function ConsentPanel() {
  const [checked, setChecked] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") answerUploadConsent(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <motion.div
      className="fixed inset-0 z-[80] grid place-items-center bg-ink/70 p-4 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={(e) =>
        e.target === e.currentTarget && answerUploadConsent(false)
      }
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-ink-3 p-6 shadow-[0_24px_64px_-16px_rgba(0,0,0,.9)]"
      >
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-mint/10 text-mint ring-1 ring-mint/20">
            <ShieldCheck size={18} />
          </span>
          <div>
            <h2
              id={titleId}
              className="text-lg font-medium tracking-[-.02em] text-paper"
            >
              Before your first upload
            </h2>
            <p className="text-xs text-paper/45">
              Upload agreement · asked once
            </p>
          </div>
        </div>

        <p className="mt-5 text-sm text-paper/70">
          By uploading audio to Sonoscope, you agree that:
        </p>
        <ol className="mt-3 list-decimal space-y-2.5 pl-5 text-sm leading-6 text-paper/65 marker:text-paper/35">
          {UPLOAD_TERMS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>

        <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl border border-white/[.08] bg-white/[.02] p-3 text-sm text-paper/80">
          <input
            ref={box}
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-[var(--color-mint)]"
          />
          <span>
            I have read and accept this upload agreement, the{" "}
            <Link
              to="/terms"
              target="_blank"
              className="underline decoration-white/30 underline-offset-4 hover:text-paper"
            >
              Terms of use
            </Link>{" "}
            and the{" "}
            <Link
              to="/privacy"
              target="_blank"
              className="underline decoration-white/30 underline-offset-4 hover:text-paper"
            >
              Privacy policy
            </Link>
            .
          </span>
        </label>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => answerUploadConsent(false)}
            className="rounded-xl px-4 py-2 text-sm text-paper/60 transition-colors hover:bg-white/[.05] hover:text-paper"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!checked}
            onClick={() => answerUploadConsent(true)}
            className="rounded-xl bg-mint px-4 py-2 text-sm font-medium text-on-accent transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
          >
            Agree and upload
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
