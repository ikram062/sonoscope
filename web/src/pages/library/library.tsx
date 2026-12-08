import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useAnimationFrame, useMotionValue, type MotionValue, type Variants } from "motion/react";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Tooltip from "@mui/material/Tooltip";
import { ArrowDownWideNarrow, ArrowUpRight, Check, CircleAlert, Download, Library, Plus, Search, SearchX, Trash2, X } from "lucide-react";
import { Waveform } from "../../components/waveform";
import { Footer } from "../../components/shell";
import { EqBars, Eyebrow, KeyName, Num, PlayButton, Serif } from "../../components/ui";
import { btn } from "../../lib/styles";
import { demoWave, formatTime, genreColor, palette } from "../../lib/sonoscope";
import { fadeUp, press, spring, stagger } from "../../lib/motion";
import { deleteLoop, genreLabel, listLoops, type SavedLoop } from "../../lib/library-api";
import { wavRate } from "../../lib/use-stem-player";
import { PLAN_NAME, refreshBilling, useBilling } from "../../lib/billing-api";

/** A saved loop as the cards show it. */
type Item = SavedLoop & { genreName: string; color: string; added: string; savedAt: number };

function toItem(x: SavedLoop): Item {
  const genreName = genreLabel(x.genre);
  const savedAt = new Date(x.createdAt).getTime();
  return { ...x, genreName, color: genreColor[genreName] ?? palette.mint, added: ago(savedAt), savedAt };
}

/** "Today", "Yesterday", "3 days ago", "2 weeks ago", or the date. */
function ago(t: number) {
  const days = Math.floor((Date.now() - t) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 28) return `${Math.floor(days / 7)} week${days < 14 ? "" : "s"} ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** Bars on a card's waveform: more and the 2 px gaps leave them no width. */
const CARD_BARS = 56;

/** Resample a waveform to n bars, keeping each slice's peak. */
function fit(peaks: number[], n: number) {
  if (peaks.length <= n) return peaks;
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor((i / n) * peaks.length);
    const b = Math.max(a + 1, Math.floor(((i + 1) / n) * peaks.length));
    return Math.max(...peaks.slice(a, b));
  });
}

/** Cloudinary serves a file as a download with fl_attachment. */
const downloadUrl = (url: string, name: string) =>
  url.replace("/upload/", `/upload/fl_attachment:${encodeURIComponent(name.replace(/[^\w -]+/g, "").trim() || "loop")}/`);

/**
 * Gapless looped preview of saved samples: each is decoded once, then played
 * by a looping AudioBufferSourceNode (an <audio loop> leaves a gap at the seam).
 */
function usePreview() {
  const ctx = useRef<AudioContext | null>(null);
  const cache = useRef(new Map<string, Promise<ArrayBuffer>>());
  const node = useRef<{ src: AudioBufferSourceNode; at: number; length: number } | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  const seq = useRef(0); // the latest play/stop: a slow load mustn't start after a newer click
  const stop = useCallback(() => {
    seq.current++;
    node.current?.src.stop();
    node.current = null;
  }, []);

  const play = useCallback(
    async (id: string, url: string) => {
      stop();
      const token = seq.current;
      setLoading(id);
      try {
        let bytes = cache.current.get(id);
        if (!bytes) {
          bytes = fetch(url).then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.arrayBuffer();
          });
          cache.current.set(id, bytes);
          bytes.catch(() => cache.current.delete(id));
        }
        const data = await bytes;
        // Decode at the file's own rate: resampling a standalone loop smears
        // its first and last samples, and that smear is a tick at every wrap.
        // (The context resamples the output stream instead, continuously.)
        const rate = wavRate(data);
        if (!ctx.current || (rate && ctx.current.sampleRate !== rate)) {
          void ctx.current?.close();
          ctx.current = rate ? new AudioContext({ sampleRate: rate }) : new AudioContext();
        }
        const ac = ctx.current;
        if (ac.state === "suspended") await ac.resume();
        const buffer = await ac.decodeAudioData(data.slice(0));
        if (token !== seq.current) return false;
        const src = ac.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        src.connect(ac.destination);
        src.start();
        node.current = { src, at: ac.currentTime, length: buffer.duration };
        return true;
      } catch {
        return false;
      } finally {
        setLoading((l) => (l === id ? null : l));
      }
    },
    [stop],
  );

  /** How far into the loop playback is, 0-1. */
  const progress = useCallback(() => {
    const n = node.current;
    const ac = ctx.current;
    if (!n || !ac || !n.length) return 0;
    return ((ac.currentTime - n.at) % n.length) / n.length;
  }, []);

  useEffect(() => () => {
    stop();
    void ctx.current?.close();
  }, [stop]);

  return { play, stop, progress, loading };
}

const card: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: (i: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1], delay: 0.1 + i * 0.04 },
  }),
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

const sorts: { id: string; label: string; fn: (a: Item, b: Item) => number }[] = [
  { id: "recent", label: "Recently added", fn: (a, b) => b.savedAt - a.savedAt },
  { id: "bpm", label: "Tempo (BPM)", fn: (a, b) => a.bpm - b.bpm },
  { id: "title", label: "Title A–Z", fn: (a, b) => a.title.localeCompare(b.title) },
];

function LoopCard({
  item,
  playing,
  loading,
  pos,
  onToggle,
  onDelete,
}: {
  item: Item;
  playing: boolean;
  loading: boolean;
  pos: MotionValue<number>;
  onToggle: () => void;
  onDelete: () => Promise<void>;
}) {
  const start = (item.start / item.duration) * 100;
  const end = (item.end / item.duration) * 100;
  const c = item.color;
  const bars = useMemo(() => (item.peaks.length ? fit(item.peaks, CARD_BARS) : demoWave(item.title.length, CARD_BARS)), [item]);
  // Delete asks once: the first click arms it, the second (within 3 s) deletes.
  const [armed, setArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  const name = `${item.title.replace(/\.[^.]+$/, "")} - ${item.bars}-bar loop`;

  return (
    <motion.div
      animate={{ opacity: deleting ? 0.4 : 1 }}
      className="glass group relative flex h-full flex-col overflow-hidden rounded-2xl transition-colors hover:border-white/[.14]"
    >
      <div className="relative border-b border-white/[.06] bg-white/[.015] px-4 pb-14 pt-6">
        <Waveform
          compact
          framed={false}
          bars={bars}
          start={start}
          end={end}
          color={c}
          playhead={playing ? pos : null}
        />
        <span className="absolute bottom-4 left-4 flex items-center gap-2 font-mono text-[11px] text-paper/50">
          {playing && (
            <span style={{ color: c }}>
              <EqBars count={3} className="h-2" barClassName="w-[2px]" />
            </span>
          )}
          {formatTime(item.start)} – {formatTime(item.end)}
        </span>
        <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1.5">
          <Tooltip title="Download WAV">
            <a
              href={downloadUrl(item.sample, name)}
              aria-label={`Download ${item.title}`}
              className="grid size-8 place-items-center rounded-full text-paper/45 opacity-0 transition-[opacity,color,background-color] hover:bg-white/[.08] hover:text-paper focus-visible:opacity-100 group-hover:opacity-100"
            >
              <Download size={14} />
            </a>
          </Tooltip>
          <Tooltip title={armed ? "Click again to delete" : "Delete"}>
            <motion.button
              type="button"
              disabled={deleting}
              aria-label={armed ? `Confirm delete ${item.title}` : `Delete ${item.title}`}
              onClick={async () => {
                if (!armed) return setArmed(true);
                setDeleting(true);
                try {
                  await onDelete();
                } catch {
                  setDeleting(false);
                  setArmed(false);
                }
              }}
              animate={{
                width: armed ? 70 : 32,
                backgroundColor: armed ? "rgba(255,138,138,.16)" : "rgba(255,255,255,0)",
                color: armed ? "#ff8a8a" : "rgba(244,241,234,.45)",
              }}
              transition={spring}
              className={`flex h-8 items-center justify-center gap-1.5 overflow-hidden rounded-full text-xs transition-opacity hover:text-paper focus-visible:opacity-100 group-hover:opacity-100 ${armed ? "opacity-100" : "opacity-0"}`}
            >
              <Trash2 size={14} className="shrink-0" />
              {armed && <span>Sure?</span>}
            </motion.button>
          </Tooltip>
          <span className="relative">
            <PlayButton
              playing={playing}
              onClick={onToggle}
              label={`${playing ? "Pause" : "Play"} ${item.title}`}
              size={38}
              color={c}
            />
            {loading && (
              <span
                aria-hidden
                className="pointer-events-none absolute -inset-1 animate-spin rounded-full border-2 border-transparent"
                style={{ borderTopColor: c }}
              />
            )}
          </span>
        </div>
      </div>
      <div className="flex flex-1 flex-col px-4 py-4">
        <div className="flex items-start justify-between gap-3">
          <h2 className="flex min-w-0 items-center gap-1 font-medium tracking-[-.01em] text-paper/90" title={item.title}>
            {/* The whole card opens the loop's page; its buttons sit above this link. */}
            <Link
              to={`/library/${item.id}`}
              className="truncate rounded-sm after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-white/40"
            >
              {item.title}
            </Link>
            <ArrowUpRight
              aria-hidden
              size={15}
              className="shrink-0 -translate-x-1 text-paper/60 opacity-0 transition-[opacity,translate] duration-200 group-hover:translate-x-0 group-hover:opacity-100"
            />
          </h2>
          <span className="mt-0.5 shrink-0 text-xs text-paper/40">{item.added}</span>
        </div>
        <div className="mt-3 flex items-center gap-2.5 text-xs">
          <span className="flex items-center gap-1.5 text-paper/70">
            <span className="size-1.5 rounded-full" style={{ background: c }} />
            {item.genreName}
          </span>
          <span className="size-0.5 rounded-full bg-paper/25" />
          <span className="font-mono text-[11px] text-paper/50">{Math.round(item.bpm)} BPM</span>
          {item.key && item.key !== "unknown" && (
            <>
              <span className="size-0.5 rounded-full bg-paper/25" />
              <KeyName value={item.key} className="text-sm text-paper/65" />
            </>
          )}
          <span className="size-0.5 rounded-full bg-paper/25" />
          <span className="font-mono text-[11px] text-paper/50">{item.bars} bars</span>
        </div>
      </div>
    </motion.div>
  );
}

export default function LibraryPage() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [sort, setSort] = useState(sorts[0]);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const pos = useMotionValue(0);
  const preview = usePreview();

  const [loops, setLoops] = useState<Item[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fetchLoops = useCallback(
    () =>
      listLoops()
        .then((xs) => setLoops(xs.map(toItem)))
        .catch((e: Error) => setLoadError(e.message || "Couldn't load your library")),
    [],
  );
  useEffect(() => void fetchLoops(), [fetchLoops]);
  const load = () => {
    setLoadError(null);
    void fetchLoops();
  };

  const all = loops ?? [];
  const filters = ["All", ...new Set(all.map((x) => x.genreName))];
  const items = all
    .filter(
      (x) =>
        (filter === "All" || x.genreName === filter) &&
        x.title.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort(sort.fn);

  // The playhead sweeps the saved region of the playing card, from the audio clock.
  const current = all.find((x) => x.id === playing);
  useAnimationFrame(() => {
    if (!current || preview.loading === current.id) return;
    pos.set(((current.start + preview.progress() * (current.end - current.start)) / current.duration) * 100);
  });

  const toggle = async (item: Item) => {
    if (playing === item.id) {
      preview.stop();
      setPlaying(null);
      return;
    }
    pos.set((item.start / item.duration) * 100);
    setPlaying(item.id);
    if (!(await preview.play(item.id, item.sample))) setPlaying((p) => (p === item.id ? null : p));
  };

  // Room left on the plan's library.
  const billing = useBilling().billing;
  const limit = billing?.usage.savedLoops.limit ?? null;
  const room = limit !== null && loops ? Math.max(0, limit - loops.length) : null;

  const remove = async (item: Item) => {
    await deleteLoop(item.id);
    void refreshBilling();
    if (playing === item.id) {
      preview.stop();
      setPlaying(null);
    }
    setLoops((xs) => xs?.filter((x) => x.id !== item.id) ?? xs);
  };

  return (
    <>
      <section className="container-page pb-16 pt-10 sm:pt-14">
        <motion.div variants={stagger(0.06)} className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <motion.div variants={fadeUp}>
              <Eyebrow>Library</Eyebrow>
            </motion.div>
            <motion.h1 variants={fadeUp} className="mt-4 text-4xl font-medium leading-[1.02] tracking-[-.035em] sm:text-5xl">
              Saved <Serif>loops.</Serif>
            </motion.h1>
            <motion.p variants={fadeUp} className="mt-3 text-paper/50">
              <span className="text-paper/85">
                <Num value={items.length} />
              </span>{" "}
              {items.length === 1 ? "loop" : "loops"} saved from your analyses.
              {room !== null && billing && (
                <>
                  {" "}
                  <Link
                    to={room === 0 ? "/pricing" : "/account/plan"}
                    className={`transition-colors ${room === 0 ? "text-danger hover:text-danger/80" : "text-paper/40 hover:text-paper/70"}`}
                  >
                    {room === 0
                      ? `Your library is full on ${PLAN_NAME[billing.plan]}.`
                      : `Room for ${room} more on ${PLAN_NAME[billing.plan]}.`}
                  </Link>
                </>
              )}
            </motion.p>
          </div>
        </motion.div>

        <motion.div
          variants={fadeUp}
          className="mt-10 flex flex-col gap-3 border-b border-white/[.07] pb-5 sm:flex-row sm:items-center"
        >
          <label className="relative block flex-1 sm:max-w-xs">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-paper/35" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search loops"
              aria-label="Search loops"
              className="h-10 w-full rounded-[10px] border border-white/[.1] bg-white/[.03] pl-10 pr-10 text-sm text-paper outline-none transition-colors placeholder:text-paper/35 focus:border-white/25"
            />
            <AnimatePresence>
              {query && (
                <motion.button
                  type="button"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -mt-3 grid size-6 place-items-center rounded-md text-paper/40 hover:bg-white/10 hover:text-paper"
                >
                  <X size={13} />
                </motion.button>
              )}
            </AnimatePresence>
          </label>
          <div className="flex flex-1 gap-1 overflow-x-auto">
            {filters.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={`relative h-9 shrink-0 rounded-lg px-3.5 text-sm transition-colors ${filter === f ? "text-paper" : "text-paper/55 hover:text-paper"}`}
              >
                {filter === f && (
                  <motion.span layoutId="lib-filter" transition={spring} className="absolute inset-0 rounded-lg bg-white/[.08]" />
                )}
                <span className="relative">{f}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={(e) => setMenu(e.currentTarget)}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            className="flex h-10 shrink-0 items-center gap-2 rounded-[10px] border border-white/[.1] px-3.5 text-sm text-paper/70 transition-colors hover:bg-white/[.05] hover:text-paper"
          >
            <ArrowDownWideNarrow size={15} />
            {sort.label}
          </button>
          <Menu
            anchorEl={menu}
            open={!!menu}
            onClose={() => setMenu(null)}
            anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
            transformOrigin={{ vertical: "top", horizontal: "right" }}
          >
            {sorts.map((s) => (
              <MenuItem
                key={s.id}
                selected={s.id === sort.id}
                onClick={() => {
                  setSort(s);
                  setMenu(null);
                }}
              >
                <span className="flex-1">{s.label}</span>
                {s.id === sort.id && <Check size={14} className="text-mint" />}
              </MenuItem>
            ))}
          </Menu>
        </motion.div>

        {loadError && (
          <div role="alert" className="mt-8 flex flex-wrap items-center gap-3 rounded-2xl border border-danger/25 bg-danger/[.06] px-5 py-4 text-sm text-paper/80">
            <CircleAlert size={16} className="text-danger" />
            <span className="flex-1">{loadError}</span>
            <button type="button" onClick={load} className={`${btn.secondary} h-9`}>
              Retry
            </button>
          </div>
        )}

        {!loops && !loadError && (
          <div aria-busy className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <motion.div
                key={i}
                animate={{ opacity: [0.35, 0.7, 0.35] }}
                transition={{ duration: 1.6, repeat: Infinity, delay: i * 0.12 }}
                className="glass h-[232px] rounded-2xl"
              />
            ))}
          </div>
        )}

        <motion.div layout className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <AnimatePresence mode="popLayout">
            {items.map((item, idx) => (
              <motion.article
                key={item.id}
                layout
                custom={idx}
                variants={card}
                initial="hidden"
                animate="show"
                exit="exit"
                className="relative"
              >
                <LoopCard
                  item={item}
                  playing={playing === item.id}
                  loading={preview.loading === item.id}
                  pos={pos}
                  onToggle={() => void toggle(item)}
                  onDelete={() => remove(item)}
                />
              </motion.article>
            ))}
            {items.length > 0 && (
              <motion.div key="new" layout custom={items.length} variants={card} initial="hidden" animate="show" exit="exit">
                <Link
                  to="/upload"
                  className="group flex h-full min-h-[240px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/[.14] text-center transition-colors hover:border-white/[.28] hover:bg-white/[.02]"
                >
                  <span className="grid size-11 place-items-center rounded-xl border border-white/[.1] bg-white/[.04] text-paper/65 transition-colors group-hover:text-paper">
                    <Plus size={20} />
                  </span>
                  <span className="mt-4 text-sm font-medium text-paper/85">Analyze a new track</span>
                  <span className="mt-1 text-sm text-paper/40">
                    Find your next <Serif>loop</Serif>
                  </span>
                </Link>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>

        <AnimatePresence>
          {loops && loops.length === 0 && (
            <motion.div
              key="empty"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
              className="glass flex flex-col items-center rounded-2xl px-6 py-20 text-center"
            >
              <motion.span
                initial={{ rotate: -8, scale: 0.8 }}
                animate={{ rotate: 0, scale: 1 }}
                transition={spring}
                className="grid size-14 place-items-center rounded-2xl border border-white/[.1] bg-white/[.04] text-paper/50"
              >
                <Library size={24} />
              </motion.span>
              <p className="mt-5 text-lg text-paper/75">
                No saved <Serif>loops</Serif> yet.
              </p>
              <p className="mt-1 max-w-sm text-sm text-paper/40">
                Analyze a track, shape the loop, then hit Save to library: it lands here, ready to play and download.
              </p>
              <motion.div {...press} className="mt-6">
                <Link to="/upload" className={`${btn.primary} h-10`}>
                  <Plus size={16} /> Analyze a track
                </Link>
              </motion.div>
            </motion.div>
          )}
          {loops && loops.length > 0 && items.length === 0 && (
            <motion.div
              key="nomatch"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="glass flex flex-col items-center rounded-2xl px-6 py-20 text-center"
            >
              <span className="inline-flex text-paper/30">
                <SearchX size={28} />
              </span>
              <p className="mt-5 text-lg text-paper/75">
                Nothing <Serif>here</Serif>.
              </p>
              <p className="mt-1 text-sm text-paper/40">No loops match that search.</p>
              <motion.button
                {...press}
                type="button"
                onClick={() => {
                  setQuery("");
                  setFilter("All");
                }}
                className={`${btn.secondary} mt-6 h-10`}
              >
                Clear filters
              </motion.button>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
      <Footer />
    </>
  );
}
