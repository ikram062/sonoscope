/**
 * Planning a mix of two songs: which bar of the first to leave from, which bar of the
 * second to come in on, how, and for how long. Every way is tried (each transition,
 * each length that fits, each bar of the one against each bar of the other) and scored
 * on what makes a mix work:
 *
 * - the keys (with key lock, the incoming song keeps its own) and the speed change;
 * - the energy carrying on, or building, across the hand-over, never dropping off;
 * - no two singers at once, and the vocal blend's singer over a stretch without one;
 * - both beats there to lock together while they play over each other (blends);
 * - the hand-over on the bars where the songs change section (phrases, drops);
 * - a blend long enough to be smooth rather than rushed;
 * - what each transition is for: a long blend for songs that fit, a short one (an echo
 *   out, a brake, a cut) for songs that don't, a cut or a brake into a drop.
 *
 * The best way for each transition, and the best of them: the one to recommend.
 */
import type { BarInfo } from "./sections";
import type { Track, TransitionStyle } from "./blend";
import { keyAfter, keyMatch, parseCamelot, type Match } from "./camelot";

/** What the planner needs of a song. */
export type PlanTrack = {
  full: boolean;
  bpm: number | null;
  camelot: string | null;
  bars: BarInfo[];
  /** Where it can start (s): the first bar with sound, or a preview's first full bar. */
  cue: number;
  /** Where its music ends (s). */
  end: number;
  /** Where an 8-bar phrase starts (s): songs change section on these. */
  phrase0: number;
  /** 0–1: how surely its beat grid sits on the beat (0: no grid). */
  grid: number;
};

/** What the planner needs of a loaded song. */
export const planTrack = (t: Track): PlanTrack => ({
  full: t.full,
  bpm: t.bpm,
  camelot: t.camelot,
  bars: t.bars,
  cue: t.full ? t.cue : t.loopStart,
  end: t.full ? t.end : t.loopEnd,
  phrase0: t.phrase0,
  grid: t.grid,
});

export type MixPlan = {
  style: TransitionStyle;
  /** How many bars the transition takes (blends), or the echo out's (echo); 0 for a cut or a brake. */
  bars: number;
  /** The first song's bar the transition starts on, and when (s, in the song). */
  outBar: number;
  outAt: number;
  /** The second song's bar it comes in on, and where (s, in the song). */
  inBar: number;
  inAt: number;
  /** 0–100. */
  score: number;
  /** The score before it's put on 0–100: breaks ties between plans that both round to 100. */
  raw: number;
  /** Why this way, in a few words each, best first. */
  why: string[];
  /** What's happening in each song where they meet, in a few words. */
  outLabel: string;
  inLabel: string;
};

export type PairPlan = {
  /** The best way to mix with each transition (best first), and some others. */
  styles: Record<TransitionStyle, MixPlan[]>;
  /** The transition to recommend. */
  best: TransitionStyle;
  /** 0–100: how well the two songs go together, at best. */
  match: number;
  key: Match;
  /** The speed the second song plays at to sit at the first's tempo. */
  rate: number;
  /** About the pair, in a few words each. */
  about: string[];
  /** How many ways were tried. */
  tried: number;
};

/** Each transition's lengths to try (bars), longest (its own) first; null: none (a cut, a brake). */
const LENGTHS: Record<TransitionStyle, number[]> = {
  vocal: [32, 24, 16, 12, 8],
  eq: [16, 12, 8],
  filter: [16, 12, 8],
  smooth: [16, 12, 8],
  echo: [4, 2],
  brake: [0],
  cut: [0],
};

const STYLES = Object.keys(LENGTHS) as TransitionStyle[];

/** How much each transition plays the two songs over each other (0–1). */
/**
 * Past this change of speed, a style that doesn't play the songs together (echo, brake,
 * cut) brings the second song in at its own tempo instead of stretching it to the first's.
 */
export const OWN_TEMPO = 0.03;

const OVERLAP: Record<TransitionStyle, number> = {
  vocal: 1,
  eq: 0.85,
  filter: 0.7,
  smooth: 1,
  echo: 0.25,
  brake: 0,
  cut: 0,
};

/** A small lean towards the smoother transitions when they're as good. */
const PRIOR: Record<TransitionStyle, number> = {
  vocal: 0.02,
  eq: 0.03,
  filter: 0,
  smooth: 0.04,
  echo: -0.01,
  brake: -0.05,
  cut: -0.04,
};

/** A mix's quality to 0–100: 0.6 and up is about as good as a mix gets. */
const toScore = (q: number) =>
  Math.round(100 * Math.min(1, Math.max(0, (q + 0.1) / 0.7)));

const mean = (bars: BarInfo[], a: number, b: number, k: keyof BarInfo) => {
  let s = 0;
  let n = 0;
  for (let i = Math.max(0, a); i < Math.min(bars.length, b); i++, n++)
    s += bars[i][k];
  return n ? s / n : 0;
};

/** A bar's length (s) at the song's tempo. */
const barLen = (t: PlanTrack) => (4 * 60) / t.bpm!;

/** Bar `i` of a song on its phrases: 1 where an 8-bar one starts, 0.5 a 4-bar one, else 0. */
function onPhrase(t: PlanTrack, i: number) {
  const at =
    i < t.bars.length
      ? t.bars[i].t
      : t.bars[t.bars.length - 1].t + (i - t.bars.length + 1) * barLen(t);
  const n = Math.round((at - t.phrase0) / barLen(t));
  const m = ((n % 8) + 8) % 8;
  return m === 0 ? 1 : m === 4 ? 0.5 : 0;
}

/** The bars a song can use: from its cue to the end of its music. */
function usable(t: PlanTrack) {
  let first = t.bars.findIndex((b) => b.t >= t.cue - 0.05);
  if (first < 0) first = 0;
  let last = t.bars.length;
  while (last > first && t.bars[last - 1].t + barLen(t) > t.end + 0.05) last--;
  return { first, last };
}

/**
 * Everything the planner weighs for a pair, and `score`: how good one way of mixing
 * them is (a transition, its length, the first song's bar and the second's).
 */
function scorer(A: PlanTrack, B: PlanTrack, keylock: boolean) {
  if (!A.bpm || !B.bpm || A.bars.length < 6 || B.bars.length < 6) return null;
  // The second song at the first's tempo (its own, or half or double it).
  const own = [B.bpm, B.bpm * 2, B.bpm / 2].reduce((x, y) =>
    Math.abs(Math.log(A.bpm! / y)) < Math.abs(Math.log(A.bpm! / x)) ? y : x,
  );
  const rate = A.bpm / own;
  const stretch = Math.abs(rate - 1);
  const semis = keylock ? 0 : 12 * Math.log2(rate);
  const key = keyMatch(
    parseCamelot(A.camelot),
    keyAfter(B.camelot, Math.round(semis)),
  );
  const keyFit = {
    perfect: 1,
    good: 0.85,
    boost: 0.7,
    unknown: 0.6,
    clash: 0.1,
  }[key.level];

  /** Where bar `i` starts (s), past the last one measured too. */
  const timeOf = (t: PlanTrack, i: number) =>
    i < t.bars.length
      ? t.bars[i].t
      : t.bars[t.bars.length - 1].t + (i - t.bars.length + 1) * barLen(t);
  const ua = usable(A);
  const ub = usable(B);
  // A whole song plays a while first, and is left in its second half; a preview has a
  // few bars to itself first. The second song comes in by its middle.
  const aMin =
    ua.first +
    (A.full ? Math.max(8, Math.floor((ua.last - ua.first) * 0.45)) : 4);
  const bMax = B.full
    ? ub.first + Math.floor((ub.last - ub.first) * 0.5)
    : ub.last;
  const tailB = B.full ? 16 : 4; // bars the second song still has after the hand-over
  /** The longest a transition can be here, with the room both songs have. */
  const longest = (style: TransitionStyle) => {
    const roomA = ua.last - aMin;
    const roomB = ub.last - ub.first - tailB;
    const ls = LENGTHS[style];
    return (
      ls.find((l) => l <= roomA && (OVERLAP[style] < 0.7 || l <= roomB)) ??
      ls[ls.length - 1]
    );
  };

  function score(
    style: TransitionStyle,
    len: number,
    k: number,
    j: number,
  ): (MixPlan & { raw: number }) | null {
    const a = A.bars;
    const b = B.bars;
    const ov = OVERLAP[style];
    const blend = ov >= 0.7;
    const why: [number, string][] = [];
    let s = 0;

    // The keys and the speed: more the longer they play together.
    const keyW = 0.12 + 0.3 * ov;
    s += keyW * (keyFit - 0.6);
    if (key.level === "clash" && ov < 0.5)
      why.push([0.3, "short, so the clashing keys barely meet"]);
    // Key lock takes a few percent in its stride; past that a long blend starts to show it.
    // A quick style is stretched a little, or past OWN_TEMPO jumps to song 2's own tempo,
    // which is heard too.
    s -= blend
      ? Math.max(0, stretch - 0.05) * 3 + stretch * 0.4
      : stretch * 0.5;

    // Energy across the hand-over: what the first song is doing as it goes, against
    // what the second does once it's in.
    const handOver = blend ? k + len : k + Math.max(len, 0);
    const eOut = mean(a, handOver - 4, handOver, "energy");
    const eIn = mean(
      b,
      j + (blend ? len : 0),
      j + (blend ? len : 0) + 4,
      "energy",
    );
    const drop = Math.max(0, eOut - eIn);
    const lift = Math.max(0, eIn - eOut);
    s -= drop * 0.5;
    s += Math.min(lift, 0.3) * 0.2;
    if (lift > 0.12) why.push([lift, "the energy builds into song 2"]);
    else if (drop < 0.06) why.push([0.15, "the energy carries straight on"]);

    if (blend) {
      // Two at once: both beats there to lock together, no two singers at once, no two
      // basslines at once (the EQ swap and the vocal blend take care of the bass).
      const beats = Math.min(
        mean(a, k, k + len, "beat"),
        mean(b, j, j + len, "beat"),
      );
      s += 0.18 * beats * ov;
      if (beats > 0.45)
        why.push([beats * 0.4, "both beats hit clearly while they overlap"]);
      // Two singers at once is what gives a mix away most: weighed by how loud each
      // song is at that point of the blend (the new one rising, the old one going).
      let clash = 0;
      for (let i = 0; i < len; i++) {
        const q = (i + 0.5) / len;
        const va = (a[k + i]?.vocal ?? 0) * Math.min(1, 2 - 2 * q);
        const vb = (b[j + i]?.vocal ?? 0) * Math.min(1, 2 * q);
        clash += Math.max(0, va - 0.42) * Math.max(0, vb - 0.42);
      }
      clash = (5 * clash) / Math.max(1, len);
      s -= 0.6 * clash;
      if (clash < 0.015) why.push([0.22, "no two singers at once"]);
      // The new song's big moment right as it takes over (the bass changes hands
      // halfway): that's the lift that makes a blend sound planned.
      const take = j + Math.round(len / 2);
      const lift2 =
        mean(b, take, take + 2, "energy") - mean(b, take - 2, take, "energy");
      s += 0.12 * Math.min(1, Math.max(0, lift2) * 3);
      if (lift2 > 0.12)
        why.push([lift2 + 0.1, "song 2's big moment lands as it takes over"]);
      // A beat grid that isn't sure drifts and flams over a long blend.
      const sure = Math.min(A.grid, B.grid);
      s -= ov * 0.45 * Math.max(0, 0.35 - sure);
      if (style === "smooth" || style === "filter") {
        const bass = mean(a, k, k + len, "low") * mean(b, j, j + len, "low");
        s -= 0.1 * bass;
      }
      if (style === "vocal") {
        // The second song's singer over the first's beat: singing early in its part,
        // little in the first song's.
        const vIn = mean(b, j, j + Math.ceil(len / 2), "vocal");
        const vOut = mean(a, k, k + len, "vocal");
        s += 0.15 * (vIn - 0.5) - 0.12 * (vOut - 0.5);
        if (vIn > 0.55 && vOut < 0.5)
          why.push([0.5, "song 2's vocals come in over song 1's instrumental"]);
      }
      // Long enough not to be rushed: against the longest these two have room for (a
      // preview has no room for 32 bars, and isn't marked down for it).
      const own = longest(style);
      s -= 0.12 * (1 - len / own);
      if (len >= 16)
        why.push([0.12, `a long ${len}-bar blend, nothing rushed`]);
    } else {
      // Over to the second song in one go: best into a big moment (a drop, a chorus)
      // with the beat right there.
      const into = j + 0;
      // (At its very start there's nothing before to jump from.)
      const jump =
        into >= 2
          ? mean(b, into, into + 2, "energy") -
            mean(b, into - 2, into, "energy")
          : 0;
      const hit = mean(b, into, into + 2, "beat");
      const startsHere = into <= ub.first + 1 ? 0.1 : 0;
      s += 0.15 * Math.max(0, jump) + 0.08 * hit + startsHere * 0.3;
      if (jump > 0.15 && into > ub.first)
        why.push([jump, "song 2 lands right on a drop"]);
      // ...and out of the first where it ends a section, not mid-line.
      const tail = mean(a, k - 2, k, "vocal");
      s -= 0.06 * Math.max(0, tail - 0.5);
      // When the two don't fit for a long blend, a quick one is the better choice.
      const unfit =
        (key.level === "clash" ? 0.6 : 0) + Math.min(1, stretch / 0.08) * 0.4;
      // A quick hand-over is abrupt next to a blend: worth it when the songs don't fit.
      s += -0.1 + 0.3 * unfit;
      if (stretch > 0.06)
        why.push([
          0.25,
          `song 2 lands on the beat at its own tempo, unstretched (${Math.round(stretch * 100)}% apart)`,
        ]);
    }

    // On the bars where the songs change section: phrases (every 8 bars from a whole
    // song's first), or where the energy changes most.
    const change = (bars: BarInfo[], i: number) =>
      i < 2
        ? 0.1 // a song's own start is a fair place to come in, no more
        : Math.abs(
            mean(bars, i, i + 2, "energy") - mean(bars, i - 2, i, "energy"),
          ) +
          Math.abs(mean(bars, i, i + 2, "low") - mean(bars, i - 2, i, "low")) *
            0.5;
    const outEdge = blend ? k + len : k; // where the first song's part ends
    const cA = change(a, outEdge);
    const cB = change(b, j);
    s += 0.08 * Math.min(1, cA * 3) + 0.08 * Math.min(1, cB * 3);
    // On the songs' own phrases (from the beat grid): a section of the one handing
    // over to a section of the other, 4 and 8 bars lining up, so the music's sentences
    // run on across the switch as if it were one song.
    const phraseA = onPhrase(A, k);
    const phraseB = onPhrase(B, j);
    s += 0.07 * phraseA + 0.07 * phraseB;
    if (phraseA >= 0.5 && phraseB >= 0.5) {
      s += 0.05;
      if (phraseA === 1 && phraseB === 1)
        why.push([0.2, "both songs' phrases line up"]);
    }
    if (cB > 0.12 && j >= 2)
      why.push([cB, "song 2 comes in where its section starts"]);

    // How well the songs fit for playing over each other: keys that sit together, a
    // small change of speed, and beat grids sure enough not to drift. When they do, a
    // long blend is what makes it seamless (and a quick hand-over gives the switch away).
    const suits =
      (Math.max(0, keyFit - 0.6) / 0.4) *
      Math.max(0, 1 - stretch / 0.05) *
      Math.min(1, Math.min(A.grid, B.grid) / 0.35);
    s += (blend ? 0.14 : -0.06) * suits;
    if (blend && suits > 0.7)
      why.push([0.21, "the two fit well enough to blend seamlessly"]);

    // Everything from here is a preference among spots that sound as good, not how good
    // the mix sounds: it orders the plans but stays out of the score.
    let pref = 0;
    // A whole song: leave it late rather than early; come into the other early.
    if (A.full) pref += 0.04 * ((k - aMin) / Math.max(1, ua.last - aMin));
    if (B.full) pref -= 0.04 * ((j - ub.first) / Math.max(1, bMax - ub.first));
    // A preview has 30 s to give: as little of either left unheard as can be (the
    // first's end after it's gone, the second's start before it comes in).
    const gone = blend || style === "echo" ? k + len : k;
    const waste =
      (A.full ? 0 : Math.max(0, A.end - timeOf(A, gone))) +
      (B.full ? 0 : Math.max(0, b[j].t - B.cue) / rate);
    pref -= 0.006 * waste;
    // ...and each one heard on its own for a while too, not only blended (a preview's
    // whole length is barely more than a long blend).
    if (!A.full || !B.full) {
      const soloA = timeOf(A, k) - A.cue;
      const soloB = (B.end - timeOf(B, j + (blend ? len : 0))) / rate;
      pref += 0.01 * (Math.min(soloA, soloB, 10) - 6);
    }
    if (!A.full && !B.full && waste < 4)
      why.push([0.18, "nearly all of both previews is heard"]);

    const raw = s + pref + PRIOR[style];
    why.sort((x, y) => y[0] - x[0]);
    const words = [...new Set(why.map((w) => w[1]))].slice(0, 3);
    return {
      style,
      bars: len,
      outBar: k,
      outAt: a[k].t,
      inBar: j,
      inAt: b[j].t,
      score: toScore(s),
      why: words,
      outLabel: describe(a, blend ? k : k - 2, blend ? k + len : k, "out"),
      inLabel: describe(b, j, j + Math.max(2, blend ? len : 4), "in"),
      raw,
    };
  }

  return { score, ua, ub, aMin, bMax, tailB, key, keyFit, rate, stretch };
}

export function planMix(
  A: PlanTrack,
  B: PlanTrack,
  keylock: boolean,
): PairPlan | null {
  const sc = scorer(A, B, keylock);
  if (!sc) return null;
  const { score, ua, ub, aMin, bMax, tailB, key, keyFit, rate, stretch } = sc;
  const styles = {} as Record<TransitionStyle, MixPlan[]>;
  let tried = 0;
  for (const style of STYLES) {
    const found: (MixPlan & { raw: number })[] = [];
    for (const len of LENGTHS[style]) {
      // The first song plays `len` bars from the start of the transition (a blend, an
      // echo out), or up to it (a cut, a brake); the second comes in at the start (a
      // blend) or after (the rest).
      const blend = OVERLAP[style] >= 0.7;
      for (let k = aMin; k + Math.max(1, len) <= ua.last; k++) {
        for (let j = ub.first; j <= bMax; j++) {
          const bLen = blend ? len : 0; // the second song's bars during the transition
          if (j + bLen + tailB > ub.last) continue;
          tried++;
          const r = score(style, len, k, j);
          if (r) found.push(r);
        }
      }
    }
    found.sort((x, y) => y.raw - x.raw);
    // The best, and a few other spots that aren't the same one moved a bar.
    const picks: MixPlan[] = [];
    for (const f of found) {
      if (picks.length >= 4) break;
      if (
        picks.some(
          (p) =>
            Math.abs(p.outBar - f.outBar) < 4 &&
            Math.abs(p.inBar - f.inBar) < 4,
        )
      )
        continue;
      picks.push(f);
    }
    styles[style] = picks;
  }

  const order = [...STYLES]
    .filter((id) => styles[id].length)
    .sort((x, y) => styles[y][0].raw - styles[x][0].raw);
  const best = order[0];
  const about: string[] = [];
  about.push(
    key.level === "unknown"
      ? "key not known yet"
      : `${key.label.toLowerCase()} (${A.camelot} → ${B.camelot}${keylock ? ", key held" : ""})`,
  );
  about.push(
    stretch < 0.005
      ? "same tempo"
      : OVERLAP[best] < 0.7 && stretch > OWN_TEMPO
        ? `${Math.round(A.bpm!)} → ${Math.round(B.bpm!)} BPM, each at its own tempo`
        : `song 2 at ${(rate * 100).toFixed(1)}% speed`,
  );
  return {
    styles,
    best,
    // How well the songs go together: the best way's score, held back by keys that
    // clash and a big change of speed, however well the mix copes with them.
    match: Math.round(
      styles[best][0].score *
        (0.55 + 0.45 * keyFit) *
        (1 - Math.min(0.5, Math.max(0, stretch - 0.03) * 4)),
    ),
    key,
    rate,
    about,
    tried,
  };
}

/** A way of mixing picked by hand: the first song's bar, the second's, and how many bars. */
export type Spot = { outBar: number; inBar: number; bars: number };

/** The lengths (bars) a transition can be set to by hand; [0, 0] for none (a cut, a brake). */
export const SPOT_LENGTHS: Record<TransitionStyle, [number, number]> = {
  vocal: [4, 32],
  eq: [4, 32],
  filter: [4, 32],
  smooth: [4, 32],
  echo: [1, 8],
  brake: [0, 0],
  cut: [0, 0],
};

/** Whether a transition plays the two songs over each other (so both have its length). */
export const blends = (style: TransitionStyle) => OVERLAP[style] >= 0.7;

/**
 * The nearest spot that can play: the first song a bar on its own at least and the
 * transition over before its music ends; the second in before its end, with 2 bars
 * of it left after; the length one the transition takes.
 */
export function clampSpot(
  A: PlanTrack,
  B: PlanTrack,
  style: TransitionStyle,
  spot: Spot,
): Spot {
  const ua = usable(A);
  const ub = usable(B);
  const blend = blends(style);
  const [lo, hi] = SPOT_LENGTHS[style];
  const room = Math.min(
    ua.last - ua.first - 1,
    blend ? ub.last - ub.first - 2 : Infinity,
  );
  // Its own range, then what both songs have room for (a short preview fits less).
  const bars =
    hi === 0
      ? 0
      : Math.max(1, Math.min(Math.max(Math.round(spot.bars), lo), hi, room));
  const outBar = Math.min(
    Math.max(Math.round(spot.outBar), ua.first + 1),
    ua.last - Math.max(1, bars),
  );
  const inBar = Math.min(
    Math.max(Math.round(spot.inBar), ub.first),
    ub.last - (blend ? bars : 0) - 2,
  );
  return { outBar, inBar, bars };
}

/** How good a spot picked by hand is, scored just as the planner scores its own (0–100). */
export function rateMix(
  A: PlanTrack,
  B: PlanTrack,
  keylock: boolean,
  style: TransitionStyle,
  spot: Spot,
): MixPlan | null {
  const sc = scorer(A, B, keylock);
  if (!sc) return null;
  const c = clampSpot(A, B, style, spot);
  const r = sc.score(style, c.bars, c.outBar, c.inBar);
  if (!r) return null;
  return r;
}

/** What a stretch of a song is like, in a few words. */
function describe(bars: BarInfo[], a: number, b: number, side: "in" | "out") {
  const e = mean(bars, a, b, "energy");
  const v = mean(bars, a, b, "vocal");
  const beat = mean(bars, a, b, "beat");
  const before = mean(bars, a - 2, a, "energy");
  if (side === "in" && a >= 2 && mean(bars, a, a + 2, "energy") - before > 0.15)
    return "where it kicks in";
  if (beat < 0.25 && e < 0.6) return "a quiet, beatless stretch";
  if (v > 0.6) return side === "in" ? "with its vocals" : "over its vocals";
  if (v < 0.42) return "an instrumental stretch";
  if (e > 0.85) return "its loudest part";
  return side === "in" ? "a steady groove" : "as its section winds down";
}
