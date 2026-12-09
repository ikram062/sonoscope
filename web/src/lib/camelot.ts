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
    { key: { n: c.n, letter: c.letter === "A" ? "B" : "A" }, why: c.letter === "A" ? "Relative major" : "Relative minor" },
    { key: { n: wrap(c.n - 1), letter: c.letter }, why: "One step down" },
    { key: { n: wrap(c.n + 1), letter: c.letter }, why: "One step up" },
  ];
}
