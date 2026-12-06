import { useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useAnimationFrame, useMotionValue, type MotionValue, type Variants } from "motion/react";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import { ArrowDownWideNarrow, Check, Plus, Search, SearchX, X } from "lucide-react";
import { Waveform } from "../../components/waveform";
import { Footer } from "../../components/shell";
import { EqBars, Eyebrow, Num, PlayButton, Serif } from "../../components/ui";
import { btn } from "../../lib/styles";
import { demoWave, fakeLibrary, formatTime, type LibraryItem } from "../../lib/sonoscope";
import { fadeUp, press, spring, stagger } from "../../lib/motion";

const card: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: (i: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1], delay: 0.1 + i * 0.04 },
  }),
  exit: { opacity: 0, transition: { duration: 0.15 } },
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
    <div className="glass group flex h-full flex-col overflow-hidden rounded-2xl transition-colors hover:border-white/[.14]">
      <div className="relative border-b border-white/[.06] bg-white/[.015] px-4 pb-14 pt-6">
        <Waveform
          compact
          framed={false}
          bars={demoWave(i + 3, 56)}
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
        <div className="absolute bottom-3 right-3 z-10">
          <PlayButton
            playing={playing}
            onClick={onToggle}
            label={`${playing ? "Pause" : "Play"} ${item.title}`}
            size={38}
            color={c}
          />
        </div>
      </div>
      <div className="flex flex-1 flex-col px-4 py-4">
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 truncate font-medium tracking-[-.01em] text-paper/90">
            <Link
              to={`/result/${item.id}`}
              className="outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline"
            >
              {item.title}
            </Link>
          </h2>
          <span className="shrink-0 text-xs text-paper/40">{item.added}</span>
        </div>
        <div className="mt-3 flex items-center gap-2.5 text-xs">
          <span className="flex items-center gap-1.5 text-paper/70">
            <span className="size-1.5 rounded-full" style={{ background: c }} />
            {item.genre}
          </span>
          <span className="size-0.5 rounded-full bg-paper/25" />
          <span className="font-mono text-[11px] text-paper/50">{item.bpm} BPM</span>
          <span className="size-0.5 rounded-full bg-paper/25" />
          <span className="font-serif text-sm italic text-paper/65">{item.musicalKey}</span>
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
              {items.length === 1 ? "loop" : "loops"} from your past analyses.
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
          {items.length === 0 && (
            <motion.div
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
                Nothing <Serif>here</Serif> yet.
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
