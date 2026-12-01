/** Deterministic, instrument-like waveform shapes for the landing-page demos. */

export const N = 280; // samples per lane
export const LANES = ["Vocals", "Drums", "Bass", "Guitar", "Piano", "Other"] as const;

/** Deterministic pseudo-random in [0, 1). */
function rand(i: number, seed: number) {
  const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** A plausible amplitude envelope for each instrument, 0–1. */
export function envelope(stem: (typeof LANES)[number]): number[] {
  return Array.from({ length: N }, (_, i) => {
    const u = i / N;
    const section = u < 0.12 ? 0.35 : u > 0.88 ? 0.55 : 1; // quieter intro/outro
    const r = rand(i, stem.length);
    switch (stem) {
      case "Drums": {
        const beat = i % 8;
        const hit = beat === 0 ? 1 : beat === 4 ? 0.85 : beat % 2 === 0 ? 0.42 : 0.18;
        return u < 0.12 ? 0.05 : hit * (0.75 + r * 0.25) * section;
      }
      case "Bass": {
        const note = Math.floor(i / 16);
        const gap = i % 16 > 13 ? 0.15 : 1;
        return u < 0.12 ? 0.04 : (0.45 + 0.2 * rand(note, 9)) * gap * section;
      }
      case "Vocals": {
        const phrase = Math.floor(i / 36);
        const inPhrase = i % 36 < 26 && phrase % 3 !== 2;
        return inPhrase ? (0.3 + 0.45 * Math.sin(((i % 36) / 26) * Math.PI)) * (0.7 + r * 0.3) : 0.03;
      }
      case "Guitar":
        return (0.22 + 0.16 * Math.abs(Math.sin(i * 0.9)) + r * 0.08) * (u > 0.4 ? 1 : 0.6);
      case "Piano":
        return u > 0.25 && u < 0.7 ? 0.1 + r * 0.12 : 0.03;
      default:
        return (0.18 + 0.12 * Math.sin(u * 9) + r * 0.06) * section;
    }
  });
}

/** Mirrored area path in a 1000×100 box, for amplitudes 0–1. */
export function areaPath(env: number[]) {
  const last = Math.max(1, env.length - 1);
  const top = env.map((a, i) => `${((i / last) * 1000).toFixed(1)},${(50 - a * 46).toFixed(1)}`);
  const bottom = env.map((a, i) => `${((i / last) * 1000).toFixed(1)},${(50 + a * 46).toFixed(1)}`).reverse();
  return `M${top.join("L")}L${bottom.join("L")}Z`;
}
