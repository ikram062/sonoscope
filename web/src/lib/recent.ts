import { useSyncExternalStore } from "react";
import type { SongHit } from "./lyrics-api";

/**
 * Song Search's history: the searches that led somewhere (a song was opened from
 * them) and the songs opened, newest first. Kept in this browser only.
 */
export type Recent = { searches: string[]; songs: SongHit[] };

const KEY = "sonoscope.recent.v1";
const MAX_SEARCHES = 6;
const MAX_SONGS = 8;
const EMPTY: Recent = { searches: [], songs: [] };

let cache: Recent | null = null;
const listeners = new Set<() => void>();

function read(): Recent {
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Recent | null;
    cache = v && Array.isArray(v.searches) && Array.isArray(v.songs) ? v : EMPTY;
  } catch {
    cache = EMPTY;
  }
  return cache;
}

function write(next: Recent) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode or full: still kept for this visit */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed it.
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

export const useRecent = () => useSyncExternalStore(subscribe, read, () => EMPTY);

const songId = (s: SongHit) => `${s.artist}|${s.title}`;

export function rememberSearch(q: string) {
  const t = q.trim();
  if (t.length < 2) return;
  const r = read();
  if (r.searches[0]?.toLowerCase() === t.toLowerCase()) return;
  write({ ...r, searches: [t, ...r.searches.filter((s) => s.toLowerCase() !== t.toLowerCase())].slice(0, MAX_SEARCHES) });
}

export function rememberSong(song: SongHit) {
  const r = read();
  if (r.songs[0] && songId(r.songs[0]) === songId(song)) return;
  write({ ...r, songs: [song, ...r.songs.filter((s) => songId(s) !== songId(song))].slice(0, MAX_SONGS) });
}

export function forgetSearch(q: string) {
  const r = read();
  write({ ...r, searches: r.searches.filter((s) => s !== q) });
}

export function clearRecent() {
  write(EMPTY);
}
