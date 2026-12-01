export const genres = ["Hip-Hop", "R&B", "Lo-Fi", "Pop", "Electronic", "Other"];
export const stems = ["Vocals", "Drums", "Bass", "Guitar", "Piano", "Other"];

/** Brand colours, mirrored from index.css for places that need hex values. */
export const palette = {
  brand: "#6e8efb",
  success: "#4cc38a",
  paper: "#ededef",
} as const;

/** Muted category colours. Used to tell genres and stems apart, never as decoration. */
const hue = {
  violet: "#a594f9",
  orange: "#e8a26a",
  blue: "#6ea8f5",
  yellow: "#d9bd5f",
  green: "#64c79a",
  rose: "#e48bae",
  gray: "#a1a1aa",
} as const;

export const genreColor: Record<string, string> = {
  "Hip-Hop": hue.orange,
  "R&B": hue.violet,
  "Lo-Fi": hue.blue,
  Pop: hue.rose,
  Electronic: hue.green,
  Other: hue.gray,
};

export const stemColor: Record<string, string> = {
  Vocals: hue.violet,
  Drums: hue.orange,
  Bass: hue.blue,
  Guitar: hue.yellow,
  Piano: hue.green,
  Other: hue.gray,
};

export type LibraryItem = {
  id: string;
  title: string;
  genre: string;
  start: number;
  end: number;
  duration: number;
  bpm: number;
  musicalKey: string;
  added: string;
  /** Days since it was saved, for sorting. */
  age: number;
  color: string;
};

export const fakeLibrary: LibraryItem[] = [
  {
    id: "midnight-drive",
    title: "midnight-drive.wav",
    genre: "Hip-Hop",
    start: 42,
    end: 84,
    duration: 272,
    bpm: 92,
    musicalKey: "F minor",
    added: "Today",
    age: 0,
    color: genreColor["Hip-Hop"],
  },
  {
    id: "velvet-room",
    title: "velvet-room.mp3",
    genre: "R&B",
    start: 78,
    end: 130,
    duration: 241,
    bpm: 74,
    musicalKey: "A♭ major",
    added: "Yesterday",
    age: 1,
    color: genreColor["R&B"],
  },
  {
    id: "rainy-window",
    title: "rainy-window.aiff",
    genre: "Lo-Fi",
    start: 24,
    end: 72,
    duration: 188,
    bpm: 80,
    musicalKey: "D minor",
    added: "3 days ago",
    age: 3,
    color: genreColor["Lo-Fi"],
  },
  {
    id: "neon-signal",
    title: "neon-signal.wav",
    genre: "Electronic",
    start: 122,
    end: 153,
    duration: 314,
    bpm: 124,
    musicalKey: "G minor",
    added: "Last week",
    age: 7,
    color: genreColor.Electronic,
  },
];

/** Deterministic, musical-looking waveform for demo tracks. */
export function demoWave(seed = 1, length = 96) {
  return Array.from({ length }, (_, i) => {
    const t = i / length;
    const env = 0.55 + 0.45 * Math.sin(Math.PI * t);
    const beat = (i + seed) % 4 === 0 ? 1 : 0.62;
    const noise = ((i * 37 + seed * 53) % 29) / 29;
    return Math.round(Math.max(10, Math.min(100, env * beat * (55 + noise * 45))));
  });
}
export const fallbackWave = demoWave(1);

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** `#rrggbb` + alpha (0–1) → `#rrggbbaa`. */
export function alpha(hex: string, a: number) {
  return hex + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
}
