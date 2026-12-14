import { useSyncExternalStore } from "react";

/**
 * The upload agreement: before their first upload anywhere in the app (Sample Finder,
 * Stem Separator, batch, Blend, BPM & key), a person ticks a box agreeing to it. The
 * agreement shows once per browser and again whenever UPLOAD_TERMS_VERSION changes.
 * The dialog itself is <UploadConsentDialog />, mounted once in the app frame.
 */

/** Bump this when the agreement's text changes, so everyone is asked again. */
export const UPLOAD_TERMS_VERSION = "2026-12-14";

/** The upload agreement's points, shown in the dialog and on the Terms page. */
export const UPLOAD_TERMS: string[] = [
  "You own the audio you upload, or you have permission from whoever owns it to upload it and have it processed (split into stems, measured, looped and mixed).",
  "What you make here (stems, loops, mixes) is for your own practice, study and production work. Before you release, sell or publish anything that uses someone else's music, you clear the sample with its rights holders. Sonoscope gives you no rights in any song.",
  "You won't upload anything illegal, or anything that infringes someone else's rights. We may remove files and close accounts after a valid copyright complaint.",
  "Audio sent to our servers is used only to run the feature you chose. Files you don't save are deleted within an hour. Loops you save stay in your library until you delete them.",
  "Sonoscope is a free beta. Results can be wrong and features may change or stop.",
];

const KEY = "sonoscope:upload-consent";

type Stored = { version: string; acceptedAt: string };

const listeners = new Set<() => void>();
let agreedThisVisit = false; // for browsers that refuse storage
let pending: { promise: Promise<boolean>; resolve: (ok: boolean) => void } | null = null;

const emit = () => listeners.forEach((l) => l());

/** Whether this browser has agreed to the current version of the agreement. */
export function hasUploadConsent(): boolean {
  if (agreedThisVisit) return true;
  try {
    const raw = localStorage.getItem(KEY);
    return !!raw && (JSON.parse(raw) as Stored).version === UPLOAD_TERMS_VERSION;
  } catch {
    return false;
  }
}

/**
 * Resolves true once the person has agreed (at once if they already have), false if
 * they close the dialog. Several asks at once share one dialog.
 */
export function askUploadConsent(): Promise<boolean> {
  if (hasUploadConsent()) return Promise.resolve(true);
  if (!pending) {
    let resolve!: (ok: boolean) => void;
    const promise = new Promise<boolean>((r) => (resolve = r));
    pending = { promise, resolve };
    emit();
  }
  return pending.promise;
}

/** For handlers that aren't async: runs `go` now if agreed, else after the person agrees. */
export function afterUploadConsent(go: () => void) {
  if (hasUploadConsent()) go();
  else void askUploadConsent().then((ok) => ok && go());
}

/** The dialog's answer. */
export function answerUploadConsent(ok: boolean) {
  if (ok) {
    agreedThisVisit = true;
    const stored: Stored = { version: UPLOAD_TERMS_VERSION, acceptedAt: new Date().toISOString() };
    try {
      localStorage.setItem(KEY, JSON.stringify(stored));
    } catch {
      // No storage (some private modes): agreed for this visit only.
    }
  }
  const p = pending;
  pending = null;
  emit();
  p?.resolve(ok);
}

/** Whether the dialog should be open, for React. */
export function useUploadConsentAsked() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => pending !== null,
  );
}
