/**
 * Mix suggestions: near-perfect partners for the song on a deck, from the crate (a few
 * hundred songs DJs reach for, each measured ahead of time: lib/crate-data). A partner
 * has to fit on all three counts, the way a DJ would want it:
 *
 * - the key: the same, or one that sits next to it on the Camelot wheel (one step round
 *   it, or the relative major/minor). With key lock a speed change leaves the key alone;
 *   without, it moves it, and the key that counts is the one it lands in;
 * - the tempo: at most a few percent of speed change (or half or double time);
 * - the style: the same, or one that sits next to it on a dance floor.
 *
 * Among those, the same key, the least speed change, the same style and the same era
 * come first. Where the analyser wasn't sure of a key (either song's), its runner-up
 * reading counts too: near-perfect has to hold whichever is right. Failing that, a
 * "very close" one (right with the likelier reading), and failing that, the closest
 * the crate has: there's always a song, marked for what it is.
 */
import { searchSongs, type SongHit } from "./lyrics-api";
import { loadTrack, semitones, type Track } from "./blend";
import { planMix, planTrack } from "./mixplan";
import { keyAfter, keyMatch, parseCamelot, type Match } from "./camelot";
import { CRATE, type Crated, type Style } from "./crate-data";

/** The most speed change a near-perfect partner takes (4%: inaudible with key lock). */
const MAX_STRETCH = 0.04;
/** A key reading this sure or more is taken as it is (the crate keeps only these). */
const KEY_SURE = 0.45;

/** Styles that sit well next to each other on a dance floor. */
const NEAR: Record<Style, Style[]> = {
  disco: ["funk", "house", "pop"],
  funk: ["disco", "pop", "rnb", "hiphop"],
  house: ["disco", "edm", "pop"],
  edm: ["house", "pop"],
  pop: ["funk", "house", "edm", "rnb", "hiphop"],
  hiphop: ["rnb", "funk", "afro", "pop"],
  rnb: ["hiphop", "pop", "funk", "afro"],
  latin: ["afro", "pop", "hiphop"],
  afro: ["latin", "rnb", "hiphop", "pop"],
  rock: ["pop"],
};

const STYLE_NAME: Record<Style, string> = {
  disco: "disco",
  funk: "funk",
  house: "house",
  edm: "dance",
  pop: "pop",
  hiphop: "hip-hop",
  rnb: "R&B",
  latin: "Latin",
  afro: "Afrobeats",
  rock: "rock",
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");
/** A title without what's in brackets ("Le Freak (2018 Remaster)" → "lefreak"). */
const bare = (title: string) => norm(title.replace(/\s*[([].*?[)\]]/g, ""));

/** The crate's entry for a song, if it's in there. */
function crated(song: SongHit) {
  const t = bare(song.title);
  const a = norm(song.artist);
  return t.length >= 2
    ? CRATE.find((c) => bare(c.t) === t && a.includes(norm(c.a).slice(0, 6)))
    : undefined;
}

/** A song's style: the crate's word for it, else read from the catalogue's genre. */
function styleOf(song: SongHit): Style | null {
  const c = crated(song);
  if (c) return c.g;
  const g = (song.genre ?? "").toLowerCase();
  if (/disco/.test(g)) return "disco";
  if (/house|techno/.test(g)) return "house";
  if (/dance|electronic|edm/.test(g)) return "edm";
  if (/hip.?hop|rap/.test(g)) return "hiphop";
  if (/latin|reggaeton|urbano/.test(g)) return "latin";
  if (/afro/.test(g)) return "afro";
  if (/r&b|soul/.test(g)) return "rnb";
  if (/funk/.test(g)) return "funk";
  if (/rock|alternative|indie/.test(g)) return "rock";
  if (/pop/.test(g)) return "pop";
  return null;
}

const yearOf = (song: SongHit) => {
  const y = Number(song.released?.slice(0, 4));
  return Number.isFinite(y) && y > 1900 ? y : (crated(song)?.y ?? null);
};

export type Suggestion = {
  song: SongHit;
  bpm: number;
  camelot: string | null;
  /** The runner-up reading of an unsure key. */
  alt: string | null;
  match: Match;
  /** The speed it would play at to sit at the deck's tempo. */
  rate: number;
  /** Why it fits, in a few words each. */
  reasons: string[];
  score: number;
  /**
   * near: right on all three counts, whichever reading of an unsure key is right;
   * likely: right on all three with the likelier reading; closest: the best the crate
   * has otherwise.
   */
  fit: "near" | "likely" | "closest";
};

/** The speed `bpm` (or half or double it) needs to reach `tempo`. */
function rateTo(tempo: number, bpm: number) {
  const own = [bpm, bpm * 2, bpm / 2].reduce((a, b) =>
    Math.abs(Math.log(tempo / b)) < Math.abs(Math.log(tempo / a)) ? b : a,
  );
  return tempo / own;
}

/** The first search hit with a preview, preferring one whose words are in the query. */
export async function findSong(q: string) {
  const hits = (await searchSongs(q)).filter((s) => s.preview);
  const lower = q.toLowerCase();
  return (
    hits.find((s) =>
      lower.includes(s.title.toLowerCase().replace(/\s*\(.*\)$/, "")),
    ) ??
    hits[0] ??
    null
  );
}

/** The catalogue's copy of a crate song (the one measured: same title and artist). */
async function findCrated(c: Crated) {
  const hits = (await searchSongs(`${c.a} ${c.t}`)).filter((s) => s.preview);
  const a = norm(c.a.split(/[,&]/)[0]);
  return (
    hits.find(
      (s) => bare(s.title) === bare(c.t) && norm(s.artist).includes(a),
    ) ??
    hits.find(
      (s) => bare(s.title).startsWith(bare(c.t)) && norm(s.artist).includes(a),
    ) ??
    null
  );
}

type Lead = {
  bpm: number;
  camelot: string | null;
  /** The runner-up reading of an unsure key: a match has to fit it as well. */
  alt: string | null;
  style: Style | null;
  year: number | null;
};

const KEY_SCORE: Record<Match["level"], number> = {
  perfect: 3,
  good: 2.4,
  boost: 1.2,
  unknown: 0.6,
  clash: -1.5,
};

/**
 * How well `c` goes with `lead` (higher is better), and whether it's near-perfect: a key
 * that fits (both readings of an unsure one), at most MAX_STRETCH of speed change, and a
 * style that fits.
 */
function judge(lead: Lead, c: Crated, keylock: boolean) {
  const rate = rateTo(lead.bpm, c.bpm);
  const stretch = Math.abs(rate - 1);
  const shift = keylock ? 0 : semitones(rate);
  const fits = (m: Match) => m.level === "perfect" || m.level === "good";
  const match = keyMatch(parseCamelot(lead.camelot), keyAfter(c.k, shift));
  // An unsure reading (of either song) brings its runner-up: every pair has to fit.
  const ours = [lead.camelot, lead.alt].filter((k) => k !== null);
  const theirs = [c.k, c.alt].filter((k) => k !== null);
  const keyFits =
    fits(match) &&
    ours.every((x) =>
      theirs.every((y) => fits(keyMatch(parseCamelot(x), keyAfter(y, shift)))),
    );
  const mine = lead.style;
  const style = !mine
    ? "unknown"
    : c.g === mine
      ? "same"
      : NEAR[mine].includes(c.g)
        ? "near"
        : "other";
  const close = stretch <= MAX_STRETCH && style !== "other";
  const fit: Suggestion["fit"] =
    close && keyFits ? "near" : close && fits(match) ? "likely" : "closest";
  const reasons = [match.level === "unknown" ? "Key not known" : match.label];
  let score = KEY_SCORE[match.level] - (keyFits ? 0 : 0.5) - stretch * 30;
  const pct = stretch * 100;
  reasons.push(pct < 0.5 ? "Same tempo" : `${pct.toFixed(1)}% speed change`);
  if (mine && style === "same") {
    score += 1;
    reasons.push(`Both ${STYLE_NAME[mine]}`);
  } else if (mine) {
    score += style === "near" ? 0.5 : -0.7;
    reasons.push(
      `${STYLE_NAME[mine][0].toUpperCase()}${STYLE_NAME[mine].slice(1)} into ${STYLE_NAME[c.g]}`,
    );
  }
  if (lead.year && Math.abs(lead.year - c.y) <= 6) {
    score += 0.3;
    reasons.push(`Same era (${c.y})`);
  }
  if (fit === "likely") reasons.push("Key reading less certain");
  return { c, rate, match, reasons, score, fit };
}

/**
 * Partners for `track`, best first: the near-perfect ones, or when the crate has none
 * for it, the closest it has (marked `near: false`). `skip` leaves out songs already
 * suggested or on the decks.
 */
export async function suggestFor(
  track: Track,
  skip: string[] = [],
  keylock = true,
): Promise<Suggestion[]> {
  if (!track.bpm) return [];
  const avoid = new Set([bare(track.song.title), ...skip.map(bare)]);
  // Its key: the crate's sure reading if it's in there; else the deck's, and with an
  // unsure one, its runner-up too.
  const own = crated(track.song);
  const lead: Lead = {
    bpm: track.bpm,
    camelot: own?.k ?? track.camelot,
    alt: own
      ? own.alt
      : track.keyConfidence >= KEY_SURE
        ? null
        : track.altCamelot,
    style: styleOf(track.song),
    year: yearOf(track.song),
  };
  const all = CRATE.filter((c) => !avoid.has(bare(c.t)))
    .map((c) => judge(lead, c, keylock))
    .sort((x, y) => y.score - x.score);
  // The near-perfect ones, then the very close; the closest only when there are none.
  const tier = (f: Suggestion["fit"]) => all.filter((x) => x.fit === f);
  const fit = [...tier("near"), ...tier("likely")];
  const ranked = (fit.length ? fit : all).slice(0, 8);
  // The catalogue's copies of the best few (a search now and then comes back empty).
  const songs = await Promise.all(
    ranked.map((r) => findCrated(r.c).catch(() => null)),
  );
  return ranked.flatMap((r, i) => {
    const song = songs[i];
    if (!song || avoid.has(bare(song.title))) return [];
    return [
      {
        song,
        bpm: r.c.bpm,
        camelot: r.c.k,
        alt: r.c.alt,
        match: r.match,
        rate: r.rate,
        reasons: r.reasons,
        score: r.score,
        fit: r.fit,
      },
    ];
  });
}

/** A mix score (0–100, lib/mixplan) this high is as good as it gets: no need to look on. */
export const GREAT_MIX = 90;

export type Audition = { s: Suggestion; track: Track; match: number };

/**
 * The partner that makes the best mix, heard rather than guessed. Key, tempo and style
 * only say a song could fit; how well the two actually mix (the energy carrying on, no
 * two singers at once, both beats clear, the hand-over on a section change) shows only
 * in the audio. So the best few on paper are loaded, four at a time, each pair planned
 * the way it will be mixed, and the highest mix score wins; it stops at a near-perfect one.
 * `still()` false (a newer request) stops it early.
 */
export async function bestMix(
  ctx: BaseAudioContext,
  lead: Track,
  list: Suggestion[],
  keylock: boolean,
  still: () => boolean = () => true,
  onTried?: (tried: number, best: Audition | null) => void,
): Promise<Audition | null> {
  let best: Audition | null = null;
  let tried = 0;
  for (let i = 0; i < list.length; i += 4) {
    const got = await Promise.all(
      list.slice(i, i + 4).map(async (s) => {
        try {
          const track = await loadTrack(ctx, s.song, {
            bpm: s.bpm,
            camelot: s.camelot,
            alt: s.alt,
          });
          const p = planMix(planTrack(lead), planTrack(track), keylock);
          return p ? { s, track, match: p.match } : null;
        } catch {
          return null;
        }
      }),
    );
    if (!still()) return null;
    tried += got.length;
    for (const g of got) if (g && (!best || g.match > best.match)) best = g;
    onTried?.(tried, best);
    if (best && best.match >= GREAT_MIX) break;
  }
  return best;
}

/** A song from the crate to start a mix from: one with near-perfect partners in it. */
export function randomCrated(): { q: string } {
  const lead = (c: Crated): Lead => ({
    bpm: c.bpm,
    camelot: c.k,
    alt: c.alt,
    style: c.g,
    year: c.y,
  });
  const good = CRATE.filter(
    (c) =>
      c.k &&
      CRATE.some(
        (o) =>
          o !== c &&
          bare(o.t) !== bare(c.t) &&
          judge(lead(c), o, true).fit === "near",
      ),
  );
  const c = good[Math.floor(Math.random() * good.length)] ?? CRATE[0];
  return { q: `${c.a} ${c.t}` };
}
