import { useCallback, useSyncExternalStore } from "react";

/** Per-browser preferences, set on the account page and read across the app. */
export type Preferences = {
  /** Genre pre-selected on the Analyze page. */
  defaultGenre: string;
  /** Start every result with the vocal stem muted, ready for drums. */
  muteVocals: boolean;
  /** Start playing the loop as soon as an analysis opens. */
  autoplay: boolean;
  /** Let the background mist and the home page field drift. */
  animatedBackground: boolean;
  /** Turn interface animations down to simple fades. */
  reduceMotion: boolean;
};

export const defaultPreferences: Preferences = {
  defaultGenre: "Hip-Hop",
  muteVocals: true,
  autoplay: false,
  animatedBackground: true,
  reduceMotion: false,
};

const KEY = "sonoscope:preferences";
const listeners = new Set<() => void>();
let cache: Preferences | null = null;

function read(): Preferences {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = { ...defaultPreferences, ...(raw ? (JSON.parse(raw) as Partial<Preferences>) : {}) };
  } catch {
    cache = defaultPreferences;
  }
  return cache;
}

function write(next: Preferences) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode or full storage: keep the in-memory value */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Keep other tabs in sync.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    cache = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function usePreferences() {
  const prefs = useSyncExternalStore(subscribe, read, () => defaultPreferences);
  const update = useCallback((patch: Partial<Preferences>) => write({ ...read(), ...patch }), []);
  const reset = useCallback(() => write(defaultPreferences), []);
  return { prefs, update, reset };
}
