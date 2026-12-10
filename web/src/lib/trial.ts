/**
 * The one free analysis a visitor gets without an account (server/src/services/trial.services.ts).
 * The server decides; this keeps the id it counts by and remembers that it was used,
 * so the upload page can offer sign-up up front instead of failing after the upload.
 */

const ID_KEY = "sonoscope:trial";
const USED_KEY = "sonoscope:trial-used";

export function trialId(): string {
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) localStorage.setItem(ID_KEY, (id = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`.replace(".", "")));
    return id;
  } catch {
    return "";
  }
}

export function trialUsed(): boolean {
  try {
    return localStorage.getItem(USED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markTrialUsed() {
  try {
    localStorage.setItem(USED_KEY, "1");
  } catch {
    /* ignore */
  }
}
