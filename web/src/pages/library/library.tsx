import { useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useAnimationFrame, useMotionValue, type MotionValue, type Variants } from "motion/react";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import { ArrowDownWideNarrow, Check, Plus, Search, SearchX, X } from "lucide-react";
import { Waveform } from "../../components/waveform";
import { Footer } from "../../components/shell";
import { EqBars, Eyebrow, PlayButton } from "../../components/ui";
import { btn } from "../../lib/styles";
import { demoWave, fakeLibrary, formatTime, type LibraryItem } from "../../lib/sonoscope";
import { ease, fadeUp, stagger } from "../../lib/motion";

const card: Variants = {
  hidden: { opacity: 0 },
  show: (i: number = 0) => ({ opacity: 1, transition: { duration: 0.25, ease, delay: i * 0.03 } }),
  exit: { opacity: 0, transition: { duration: 0.12 } },
};

const sorts: { id: string; label: string; fn: (a: LibraryItem, b: LibraryItem) => number }[] = [
  { id: "recent", label: "Recently added", fn: (a, b) => a.age - b.age },
  { id: "bpm", label: "Tempo (BPM)", fn: (a, b) => a.bpm - b.bpm },
  { id: "title", label: "Title A–Z", fn: (a, b) => a.title.localeCompare(b.title) },
];

function LoopCard({
  item,
  playing,
  pos,
  onToggle,
}: {
  item: LibraryItem;
  playing: boolean;
  pos: MotionValue<number>;
  onToggle: () => void;
}) {
  const i = fakeLibrary.indexOf(item);
  const start = (item.start / item.duration) * 100;
  const end = (item.end / item.duration) * 100;
  const c = item.color;

  return (
    <div className="surface group h-full rounded-xl p-4 transition-colors hover:border-white/15">
      <div className="relative rounded-lg bg-ink px-3 pb-3 pt-6">
        <Waveform
          compact
          framed={false}
          bars={demoWave(i + 3, 56)}
          start={start}
          end={end}
          color={c}
          playhead={playing ? pos : null}
        />
        <div className="mt-3 flex items-center justify-between">
          <span className="flex items-center gap-2 font-mono text-[11px] text-paper/50">
            {playing && (
              <span style={{ color: c }}>
                <EqBars count={3} className="h-2" barClassName="w-[2px]" />
              </span>
            )}
            {formatTime(item.start)}–{formatTime(item.end)}
          </span>
          <PlayButton
            playing={playing}
            onClick={onToggle}
            label={`${playing ? "Pause" : "Play"} ${item.title}`}
            size={32}
          />
        </div>
      </div>
      <div className="pt-4">
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 truncate text-sm font-medium text-paper/90">
            <Link
              to={`/result/${item.id}`}
              className="outline-none after:absolute after:inset-0 after:content-['']"
            >
              {item.title}
            </Link>
          </h2>
          <span className="shrink-0 text-xs text-paper/40">{item.added}</span>
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs text-paper/50">
          <span className="flex items-center gap-1.5">
            <span className="size-1.5 rounded-full" style={{ background: c }} />
            {item.genre}
          </span>
          <span className="text-paper/25">·</span>
          <span>{item.bpm} BPM</span>
          <span className="text-paper/25">·</span>
          <span>{item.musicalKey}</span>
        </div>
      </div>
    </div>
  );
}

export default function LibraryPage() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [sort, setSort] = useState(sorts[0]);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const pos = useMotionValue(0);

  const filters = ["All", ...new Set(fakeLibrary.map((x) => x.genre))];
  const items = fakeLibrary
    .filter(
      (x) =>
        (filter === "All" || x.genre === filter) &&
        x.title.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort(sort.fn);

  // Simulated preview: the playhead sweeps the saved region of the playing card.
  const current = fakeLibrary.find((x) => x.id === playing);
  useAnimationFrame((_, delta) => {
    if (!current) return;
    const s = (current.start / current.duration) * 100;
    const e = (current.end / current.duration) * 100;
    const next = pos.get() + (delta / 1000 / current.duration) * 100;
    pos.set(next > e || next < s ? s : next);
  });

  return (
    <>
      <section className="container-app pb-16 pt-12 sm:pt-16">
        <motion.div variants={stagger(0.05)} className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <motion.div variants={fadeUp}>
              <Eyebrow>Library</Eyebrow>
            </motion.div>
            <motion.h1 variants={fadeUp} className="mt-3 text-3xl font-semibold tracking-[-.02em] sm:text-4xl">
              Saved loops
            </motion.h1>
          </div>
          <motion.p variants={fadeUp} className="text-sm text-paper/50">
            {items.length} {items.length === 1 ? "loop" : "loops"}
          </motion.p>
        </motion.div>

        <motion.div variants={fadeUp} className="mt-8 flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="relative block flex-1 sm:max-w-xs">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-paper/40" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search loops"
              aria-label="Search loops"
              className="h-9 w-full rounded-lg border border-white/10 bg-ink-2 pl-9 pr-9 text-sm text-paper outline-none transition-colors placeholder:text-paper/35 focus:border-brand/60"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className={`${btn.icon} absolute right-1 top-1/2 size-7 -translate-y-1/2`}
              >
                <X size={13} />
              </button>
            )}
          </label>
          <div className="flex flex-1 gap-1 overflow-x-auto">
            {filters.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={`h-9 shrink-0 rounded-lg px-3 text-sm transition-colors ${filter === f ? "bg-white/[.09] text-paper" : "text-paper/55 hover:text-paper"}`}
              >
                {f}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={(e) => setMenu(e.currentTarget)}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            className={`${btn.ghost} shrink-0`}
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
                {s.id === sort.id && <Check size={14} className="text-paper/70" />}
              </MenuItem>
            ))}
          </Menu>
        </motion.div>

        <motion.div layout className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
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
                  pos={pos}
                  onToggle={() => {
                    pos.set((item.start / item.duration) * 100);
                    setPlaying(playing === item.id ? null : item.id);
                  }}
                />
              </motion.article>
            ))}
            {items.length > 0 && (
              <motion.div key="new" layout custom={items.length} variants={card} initial="hidden" animate="show" exit="exit">
                <Link
                  to="/upload"
                  className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-white/12 text-center transition-colors hover:border-white/25 hover:bg-white/[.02]"
                >
                  <span className="grid size-10 place-items-center rounded-lg bg-white/[.06] text-paper/70">
                    <Plus size={18} />
                  </span>
                  <span className="mt-4 text-sm font-medium text-paper/85">Analyze a new track</span>
                  <span className="mt-1 text-sm text-paper/45">Find your next loop</span>
                </Link>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>

        <AnimatePresence>
          {items.length === 0 && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="surface flex flex-col items-center rounded-xl px-6 py-16 text-center"
            >
              <SearchX size={24} className="text-paper/35" />
              <p className="mt-4 font-medium text-paper/85">No loops found</p>
              <p className="mt-1 text-sm text-paper/45">No loops match that search.</p>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setFilter("All");
                }}
                className={`${btn.secondary} mt-5 h-9`}
              >
                Clear filters
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
      <Footer />
    </>
  );
}
