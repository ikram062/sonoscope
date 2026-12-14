/**
 * The Camelot wheel: DJs' numbering of the 24 keys so that neighbours mix without
 * clashing. Each number is a position on the wheel (1-12, a fifth apart), A the minor
 * key and B its relative major. Spellings match stems/find_loop.py's KEY_SPELLING.
 */
const MINOR = ["G♯", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯"];
const MAJOR = ["B", "F♯", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E"];

export type Camelot = { n: number; letter: "A" | "B" };

export function parseCamelot(code: string | null | undefined): Camelot | null {
  const m = /^(1[0-2]|[1-9])([AB])$/.exec(code ?? "");
  return m ? { n: Number(m[1]), letter: m[2] as "A" | "B" } : null;
}

export const camelotCode = (c: Camelot) => `${c.n}${c.letter}`;

/** "E♭ minor" for 2A. */
export const camelotKey = (c: Camelot) =>
  c.letter === "A" ? `${MINOR[c.n - 1]} minor` : `${MAJOR[c.n - 1]} major`;

const wrap = (n: number) => ((n + 11) % 12) + 1;

/** The keys that mix cleanly with this one: its relative, and one step either way. */
export function mixesWith(c: Camelot): { key: Camelot; why: string }[] {
  return [
    {
      key: { n: c.n, letter: c.letter === "A" ? "B" : "A" },
      why: c.letter === "A" ? "Relative major" : "Relative minor",
    },
    { key: { n: wrap(c.n - 1), letter: c.letter }, why: "One step down" },
    { key: { n: wrap(c.n + 1), letter: c.letter }, why: "One step up" },
  ];
}

/** The key a deck sounds in after moving `semis` semitones (Camelot moves 7 per semitone). */
export function keyAfter(code: string | null, semis: number): Camelot | null {
  const c = parseCamelot(code);
  if (!c) return null;
  const s = Math.round(semis);
  return { n: ((((c.n - 1 + 7 * s) % 12) + 12) % 12) + 1, letter: c.letter };
}

export type Match = {
  level: "perfect" | "good" | "boost" | "clash" | "unknown";
  label: string;
};

/** How well two keys sit together, the way DJs read the Camelot wheel. */
export function keyMatch(a: Camelot | null, b: Camelot | null): Match {
  if (!a || !b) return { level: "unknown", label: "Key unknown" };
  if (a.n === b.n && a.letter === b.letter)
    return { level: "perfect", label: "Same key" };
  const near = mixesWith(a).find((m) => camelotCode(m.key) === camelotCode(b));
  if (near) return { level: "good", label: near.why };
  if (
    a.letter === b.letter &&
    (Math.abs(a.n - b.n) === 2 || Math.abs(a.n - b.n) === 10)
  )
    return { level: "boost", label: "Energy boost" };
  return { level: "clash", label: "Keys clash" };
}
