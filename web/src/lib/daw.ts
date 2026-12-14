/**
 * Loops out of the browser and into a DAW:
 * - names producers sort by: "Song - 4 bars 92 BPM Am.wav";
 * - drag and drop (Chrome and Edge): dropping on the desktop, a folder or a DAW that
 *   takes dropped files writes the WAV there;
 * - a sample folder: pick one once (your DAW's user library, say) and each loop is
 *   written straight into it, where the DAW's browser shows it (File System Access
 *   API, Chrome and Edge; the folder is remembered in IndexedDB).
 */

const PITCH: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** The key's tonic as a pitch class (C = 0), from "E♭ minor", "F# major", "Am"… */
export function keyRoot(key: string | null | undefined): number | null {
  const m = /^\s*([A-G])([♯#♭b]?)/.exec(key ?? "");
  if (!m) return null;
  const shift = m[2] === "♯" || m[2] === "#" ? 1 : m[2] === "♭" || m[2] === "b" ? -1 : 0;
  return (PITCH[m[1]] + shift + 12) % 12;
}

/** "E♭ minor" → "Ebm", "F♯ major" → "F#": how sample packs write keys. */
export function shortKey(key: string | null | undefined) {
  const m = /^\s*([A-G])([♯#♭b]?)\s*(minor|major|m)?/i.exec(key ?? "");
  if (!m) return "";
  const acc = m[2] === "♯" || m[2] === "#" ? "#" : m[2] ? "b" : "";
  return `${m[1]}${acc}${m[3] && m[3].toLowerCase() !== "major" ? "m" : ""}`;
}

/** Safe on every OS, and in a drag's "type:name:url" (no colons). */
const safe = (s: string) =>
  s
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);

/** "Song - vocals - 4 bars 92 BPM Am.wav" (`part` is a stem, or nothing for the mix). */
export function loopName(o: {
  title: string;
  bars: number;
  bpm: number;
  key?: string | null;
  part?: string;
  ext?: string;
}) {
  const tag = [`${o.bars} bars`, o.bpm > 0 ? `${Math.round(o.bpm)} BPM` : "", shortKey(o.key)]
    .filter(Boolean)
    .join(" ");
  return `${[safe(o.title) || "Loop", o.part, tag].filter(Boolean).join(" - ")}.${o.ext ?? "wav"}`;
}

/** Chrome and Edge write a dragged file where it's dropped; other browsers don't. */
export const canDragOut =
  typeof navigator !== "undefined" &&
  /Chrome\/|Edg\//.test(navigator.userAgent) &&
  !/Firefox\//.test(navigator.userAgent);

/**
 * Starts dragging `blob` out of the page as the file `name`. Call it from onDragStart,
 * with the blob made right there (the drag needs it now).
 */
export function dragOut(e: React.DragEvent, blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  e.dataTransfer.effectAllowed = "copy";
  e.dataTransfer.setData("DownloadURL", `${blob.type || "application/octet-stream"}:${name}:${url}`);
  e.dataTransfer.setData("text/plain", name);
  // The file is written after the drop, so the URL has to outlive the drag a while.
  e.currentTarget.addEventListener("dragend", () => setTimeout(() => URL.revokeObjectURL(url), 60_000), {
    once: true,
  });
}

export function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- the sample folder ---------- */

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?(o: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(o: { mode: "readwrite" }): Promise<PermissionState>;
};
declare global {
  interface Window {
    showDirectoryPicker?: (o?: { id?: string; mode?: "readwrite"; startIn?: string }) => Promise<DirHandle>;
  }
}

export const canUseFolder = typeof window !== "undefined" && !!window.showDirectoryPicker;

const DB = "sonoscope";
const STORE = "handles";
const KEY = "sample-folder";

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => open.result.close();
    };
  });
}

/** The folder picked before, if any (its name, for the button). */
export async function sampleFolder(): Promise<DirHandle | null> {
  if (!canUseFolder) return null;
  return (await idb<DirHandle | undefined>("readonly", (s) => s.get(KEY)).catch(() => undefined)) ?? null;
}

/** Asks for a folder and remembers it. Null when the picker is closed. */
export async function pickSampleFolder(): Promise<DirHandle | null> {
  try {
    const dir = await window.showDirectoryPicker!({ id: "sonoscope-samples", mode: "readwrite", startIn: "music" });
    await idb("readwrite", (s) => s.put(dir, KEY));
    return dir;
  } catch {
    return null;
  }
}

/**
 * Writes `blob` into the sample folder as `name` (" 2", " 3"… when taken), picking
 * the folder first if there's none. Call it from a click: the browser may ask again
 * for permission to write. Resolves to the folder and the name written, or null.
 */
export async function saveToFolder(blob: Blob, name: string) {
  let dir = await sampleFolder();
  if (dir) {
    const ok =
      (await dir.queryPermission?.({ mode: "readwrite" })) === "granted" ||
      (await dir.requestPermission?.({ mode: "readwrite" })) === "granted";
    if (!ok) dir = null;
  }
  dir ??= await pickSampleFolder();
  if (!dir) return null;
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let file = name;
  for (let n = 2; n < 100; n++) {
    const taken = await dir.getFileHandle(file).then(
      () => true,
      () => false,
    );
    if (!taken) break;
    file = `${stem} ${n}${ext}`;
  }
  const handle = await dir.getFileHandle(file, { create: true });
  const out = await handle.createWritable();
  await out.write(blob);
  await out.close();
  return { folder: dir.name || "your folder", file };
}
