import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { motion, useAnimationFrame, useInView, useMotionValue } from "motion/react";
import { ArrowRight, AudioLines, FileAudio, Sparkles, Upload } from "lucide-react";
import { Footer } from "../../components/shell";
import { SoundField } from "../../components/fx/sound-field";
import { usePreferences } from "../../lib/preferences";
import { Waveform } from "../../components/waveform";
import { Eyebrow, IconFor, Num, PlayButton, Serif, Toast } from "../../components/ui";
import { btn } from "../../lib/styles";
import { alpha, demoWave, genreColor, genres, palette, stemColor } from "../../lib/sonoscope";
import { easeOutExpo, fadeUp, stagger } from "../../lib/motion";
import { PlanCards, PlanCardsSkeleton } from "../../components/plans";
import { loadPlans, type Catalogue } from "../../lib/billing-api";
import { usePlanChange } from "../../lib/use-plan-change";

const LOOP = { start: 30, end: 47 };
const HERO_WAVE = demoWave(1, 88);

const reveal = { initial: "hidden", whileInView: "show", viewport: { once: true, amount: 0.3 } } as const;

/* ---------- Hero ---------- */

function StemMeter({ stem, playing, i }: { stem: string; playing: boolean; i: number }) {
  return (
    <div className="flex items-center gap-3">
      <span className="inline-flex w-4" style={{ color: stemColor[stem] }}>
        <IconFor stem={stem} size={14} />
      </span>
      <span className="w-14 text-xs text-paper/55">{stem}</span>
      <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/[.06]">
        <motion.div
          className="absolute inset-y-0 left-0 w-full origin-left rounded-full"
          style={{ background: stemColor[stem] }}
          animate={
            playing
              ? { scaleX: [0.35, 0.85, 0.5, 0.95, 0.4].map((v) => v * (1 - i * 0.12)) }
              : { scaleX: 0.25 * (1 - i * 0.1) }
          }
          transition={playing ? { duration: 1.4 + i * 0.2, repeat: Infinity, ease: "easeInOut" } : { duration: 0.3 }}
        />
      </div>
    </div>
  );
}

/** A live-looking product panel: the loop plays, the stem meters move. */
function ProductPanel() {
  const ref = useRef<HTMLDivElement>(null);
  const onScreen = useInView(ref);
  const [playing, setPlaying] = useState(true);
  const pos = useMotionValue(LOOP.start);
  useAnimationFrame((_, delta) => {
    if (!playing || !onScreen) return;
    const next = pos.get() + (delta / 1000) * 4.2;
    pos.set(next > LOOP.end ? LOOP.start : next);
  });

  return (
    <div ref={ref} className="glass overflow-hidden rounded-2xl shadow-[0_40px_80px_-40px_rgba(0,0,0,.9)]">
      <div className="flex items-center gap-2 border-b border-white/[.06] px-4 py-3">
        <span className="size-2.5 rounded-full bg-white/10" />
        <span className="size-2.5 rounded-full bg-white/10" />
        <span className="size-2.5 rounded-full bg-white/10" />
        <span className="ml-3 font-mono text-[11px] text-paper/35">sonoscope / result</span>
      </div>
      <div className="p-5 sm:p-6">
        <div className="flex items-center gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-[10px] bg-peach/12 text-peach">
            <FileAudio size={19} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-paper/90">midnight-drive.wav</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 font-mono text-[11px] text-paper/40">
              <span>Hip-Hop</span>
              <span>92 BPM</span>
              <span>F minor</span>
            </p>
          </div>
          <PlayButton
            playing={playing}
            onClick={() => setPlaying((v) => !v)}
            label={playing ? "Pause demo" : "Play demo"}
            size={44}
          />
        </div>

        <div className="mt-6">
          <Waveform {...LOOP} bars={HERO_WAVE} playhead={pos} framed={false} label="midnight-drive.wav" duration={272} />
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-[1.2fr_1fr]">
          <div className="rounded-xl border border-white/[.07] bg-white/[.02] p-4">
            <div className="flex items-center justify-between">
              <span className="label-mono flex items-center gap-2 text-paper/60">
                <Sparkles size={12} className="text-orchid" /> Why this loop
              </span>
              <span className="rounded-md bg-mint/10 px-2 py-0.5 text-xs text-mint">94% match</span>
            </div>
            <p className="mt-3 text-sm leading-6 text-paper/75">
              An 8-bar chord cycle on keys and bass that comes back in every chorus, with the
              vocals muted <Serif>for your drums.</Serif>
            </p>
          </div>
          <div className="space-y-3 rounded-xl border border-white/[.07] bg-white/[.02] p-4">
            {["Piano", "Bass", "Drums", "Vocals"].map((s, i) => (
              <StemMeter key={s} stem={s} playing={playing} i={i} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Hero() {
  const { prefs } = usePreferences();
  const still = !prefs.animatedBackground || prefs.reduceMotion;
  return (
    <section className="relative overflow-hidden border-b border-white/[.06]">
      <div
        aria-hidden
        className="absolute inset-0 opacity-60 [mask-image:radial-gradient(70%_80%_at_50%_35%,#000_30%,transparent_100%)]"
      >
        <SoundField className="absolute inset-0" intensity={0.5} speed={still ? 0 : 0.5} focus={-0.05} />
      </div>

      <div className="container-page relative grid items-center gap-14 pb-20 pt-14 sm:pt-20 lg:grid-cols-[1fr_1.08fr] lg:gap-16 lg:pb-28 lg:pt-24">
        <motion.div variants={stagger(0.07, 0.05)}>
          <motion.p
            variants={fadeUp}
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[.03] px-3 py-1 text-xs text-paper/65"
          >
            <span className="size-1.5 rounded-full bg-mint" />
            Loop discovery for beat producers
          </motion.p>
          <motion.h1
            variants={fadeUp}
            className="mt-7 text-[clamp(2.6rem,5.4vw,4.4rem)] font-medium leading-[1] tracking-[-.035em]"
          >
            Find the moment
            <br />
            <span className="text-paper/45">worth</span> <Serif>looping.</Serif>
          </motion.h1>
          <motion.p variants={fadeUp} className="mt-6 max-w-lg text-pretty text-lg leading-8 text-paper/60">
            Upload a song and pick your genre. Sonoscope separates the stems, measures every 4- and 8-bar
            loop on the beat, and hands you the one worth sampling, mixed and ready for your session.
          </motion.p>
          <motion.div variants={fadeUp} className="mt-9 flex flex-wrap items-center gap-3">
            <Link to="/upload" className={`${btn.primary} h-12 px-6 text-[15px]`}>
              Analyze a track <ArrowRight size={16} />
            </Link>
            <a href="#how" className={`${btn.secondary} h-12 px-6 text-[15px]`}>
              <AudioLines size={16} /> How it works
            </a>
          </motion.div>
          <motion.p variants={fadeUp} className="mt-6 text-sm text-paper/40">
            First analysis free, no account · WAV, MP3, AIFF, FLAC ·{" "}
            <Link to="/tools/bpm-key" className="underline-offset-4 hover:text-paper/70 hover:underline">
              Free BPM &amp; key finder
            </Link>
          </motion.p>
        </motion.div>

        <motion.div
          variants={{
            hidden: { opacity: 0, y: 16 },
            show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: easeOutExpo, delay: 0.25 } },
          }}
        >
          <ProductPanel />
        </motion.div>
      </div>
    </section>
  );
}

/* ---------- Capabilities ---------- */

const capabilities = [
  { value: "6 stems", label: "Vocals, drums, bass, guitar, piano and other, separated before anything is scored" },
  { value: "4 & 8 bars", label: "Every loop starts on a downbeat and ends on one, so it repeats without a jump" },
  { value: "Tempo & key", label: "Detected from the track, so the loop drops straight into your project" },
  { value: "6 genres", label: "Hip-Hop, R&B, Lo-Fi, Pop, Electronic or your own direction" },
];

function Capabilities() {
  return (
    <section aria-label="What Sonoscope does" className="border-b border-white/[.06]">
      <motion.div
        {...reveal}
        variants={stagger(0.06)}
        className="container-page grid divide-white/[.06] sm:grid-cols-2 lg:grid-cols-4 lg:divide-x"
      >
        {capabilities.map((c) => (
          <motion.div key={c.value} variants={fadeUp} className="py-10 lg:px-8 lg:first:pl-0 lg:last:pr-0">
            <p className="text-2xl font-medium tracking-[-.03em]">{c.value}</p>
            <p className="mt-2 text-sm leading-6 text-paper/50">{c.label}</p>
          </motion.div>
        ))}
      </motion.div>
    </section>
  );
}

/* ---------- How it works ---------- */

function DropVisual() {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="flex w-full max-w-[260px] flex-col items-center rounded-xl border border-dashed border-white/15 px-4 py-7">
        <span className="grid size-10 place-items-center rounded-[10px] bg-white/[.06] text-paper/70">
          <Upload size={17} />
        </span>
        <div className="mt-5 flex w-full items-center gap-3 rounded-lg border border-white/[.08] bg-white/[.04] px-3 py-2.5">
          <span className="grid size-8 place-items-center rounded-md bg-iris/12 text-iris">
            <FileAudio size={15} />
          </span>
          <span className="min-w-0 text-left text-xs">
            <span className="block truncate font-medium text-paper/85">velvet-room.mp3</span>
            <span className="block font-mono text-[10px] text-paper/40">8.2 MB · 04:01</span>
          </span>
        </div>
      </div>
    </div>
  );
}

function ListenVisual() {
  const rows = ["Vocals", "Drums", "Bass", "Piano"];
  return (
    <div className="flex h-full flex-col justify-center gap-3.5 p-6">
      {rows.map((s, r) => (
        <div key={s} className="flex items-center gap-3">
          <span className="flex w-16 items-center gap-2 text-[11px] text-paper/55">
            <span style={{ color: stemColor[s] }} className="inline-flex">
              <IconFor stem={s} size={13} />
            </span>
            {s}
          </span>
          <div className="flex h-7 flex-1 items-center gap-[2px]">
            {demoWave(r * 7 + 2, 40).map((h, i) => (
              <span
                key={i}
                className="w-full rounded-full"
                style={{ height: `${h * (r === 1 ? 1 : 0.7)}%`, background: stemColor[s], opacity: 0.75 }}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ShapeVisual() {
  return (
    <div className="flex h-full flex-col justify-center p-6">
      <Waveform start={34} end={58} bars={demoWave(9, 48)} framed={false} compact duration={241} />
      <div className="mt-5 grid grid-cols-3 gap-2">
        {[
          ["Bass", 100],
          ["Piano", 80],
          ["Drums", 0],
        ].map(([s, v]) => (
          <div key={s} className="rounded-lg border border-white/[.07] bg-white/[.02] px-2.5 py-2">
            <p className="text-[11px] text-paper/50">{s}</p>
            <p className="mt-0.5 font-mono text-xs text-paper/85">{v ? `${v}%` : "Muted"}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

const steps = [
  {
    title: "Upload a track",
    body: "WAV, MP3, AIFF or FLAC, up to 100 MB. Pick the genre you're producing so Sonoscope knows what to listen for.",
    visual: <DropVisual />,
  },
  {
    title: "Sonoscope listens",
    body: "The track is split into six stems, the beat grid and bars are mapped, and every 4- and 8-bar window is measured.",
    visual: <ListenVisual />,
  },
  {
    title: "Take the sample",
    body: "Get the loop worth building on, with the stems already mixed for your genre. Adjust anything, then save it.",
    visual: <ShapeVisual />,
  },
];

function HowItWorks() {
  return (
    <section id="how" className="container-page scroll-mt-24 py-24">
      <motion.div {...reveal} variants={stagger(0.06)} className="max-w-3xl">
        <motion.div variants={fadeUp}>
          <Eyebrow>How it works</Eyebrow>
        </motion.div>
        <motion.h2 variants={fadeUp} className="mt-4 text-4xl font-medium leading-[1.05] tracking-[-.04em] sm:text-5xl">
          From upload to sample in <Serif>three steps.</Serif>
        </motion.h2>
      </motion.div>
      <motion.ol {...reveal} variants={stagger(0.08)} className="mt-12 grid gap-5 lg:grid-cols-3">
        {steps.map((s, i) => (
          <motion.li key={s.title} variants={fadeUp} className="glass flex flex-col overflow-hidden rounded-2xl">
            <div className="h-56 border-b border-white/[.06] bg-black/15">{s.visual}</div>
            <div className="p-6">
              <p className="font-mono text-xs text-paper/35">0{i + 1}</p>
              <h3 className="mt-2 text-lg font-medium tracking-[-.02em]">{s.title}</h3>
              <p className="mt-2 text-sm leading-6 text-paper/50">{s.body}</p>
            </div>
          </motion.li>
        ))}
      </motion.ol>
    </section>
  );
}

/* ---------- Features ---------- */

function Gauge({ value }: { value: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.6 });
  return (
    <div className="relative grid size-32 place-items-center">
      <svg ref={ref} viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
        <circle cx="50" cy="50" r="42" stroke="rgba(255,255,255,.07)" strokeWidth="6" fill="none" />
        <motion.circle
          cx="50"
          cy="50"
          r="42"
          stroke={palette.mint}
          strokeWidth="6"
          strokeLinecap="round"
          fill="none"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: inView ? value / 100 : 0 }}
          transition={{ duration: 1.2, ease: easeOutExpo, delay: 0.1 }}
        />
      </svg>
      <span className="text-3xl font-medium tracking-[-.04em]">
        <Num value={inView ? value : 0} suffix="%" />
      </span>
    </div>
  );
}

function StemColumns() {
  const list = ["Vocals", "Drums", "Bass", "Guitar", "Piano", "Other"];
  const levels = [0.15, 0.3, 0.95, 0.7, 0.85, 0.6];
  // The bars start at zero height, which never counts as "in view": watch the row instead.
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.5 });
  return (
    <div ref={ref} className="flex h-40 items-end justify-between gap-2 sm:px-2">
      {list.map((s, i) => (
        <div key={s} className="flex h-full flex-1 flex-col items-center gap-3">
          <div className="relative w-2 flex-1 overflow-hidden rounded-full bg-white/[.06]">
            <motion.div
              className="absolute inset-x-0 bottom-0 rounded-full"
              style={{ background: `linear-gradient(to top, ${stemColor[s]}, ${alpha(stemColor[s], 0.25)})` }}
              initial={{ height: "0%" }}
              animate={{ height: inView ? `${levels[i] * 100}%` : "0%" }}
              transition={{ duration: 1.1, ease: easeOutExpo, delay: i * 0.06 }}
            />
          </div>
          <span className="flex flex-col items-center gap-1.5">
            <span className="inline-flex" style={{ color: stemColor[s] }}>
              <IconFor stem={s} size={14} />
            </span>
            <span className="text-[11px] text-paper/45">{s}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

function Feature({ eyebrow, title, body, visual, wide }: { eyebrow: string; title: ReactNode; body: string; visual: ReactNode; wide?: boolean }) {
  return (
    <motion.div variants={fadeUp} className={`glass flex flex-col justify-between gap-10 rounded-2xl p-7 sm:p-8 ${wide ? "md:col-span-2" : ""}`}>
      <div>{visual}</div>
      <div>
        <p className="label-mono">{eyebrow}</p>
        <h3 className="mt-3 text-xl font-medium tracking-[-.03em] sm:text-2xl">{title}</h3>
        <p className="mt-2 max-w-md text-sm leading-6 text-paper/50">{body}</p>
      </div>
    </motion.div>
  );
}

function Features() {
  return (
    <section className="border-t border-white/[.06] py-24">
      <div className="container-page">
        <motion.div {...reveal} variants={stagger(0.06)} className="max-w-3xl">
          <motion.div variants={fadeUp}>
            <Eyebrow>Under the hood</Eyebrow>
          </motion.div>
          <motion.h2 variants={fadeUp} className="mt-4 text-4xl font-medium leading-[1.05] tracking-[-.04em] sm:text-5xl">
            Measured on the beat,<br className="hidden sm:block" /> <Serif>decided like a producer.</Serif>
          </motion.h2>
        </motion.div>

        <motion.div {...reveal} variants={stagger(0.08)} className="mt-12 grid gap-5 md:grid-cols-3">
          <Feature
            wide
            eyebrow="Stem-aware"
            title={<>Hears every layer on its own.</>}
            body="Each stem is measured separately, so the loop it picks carries the chords and bass you want, and the mix starts with what gets in the way turned down."
            visual={<StemColumns />}
          />
          <Feature
            eyebrow="Confidence"
            title={<>Scored, not guessed.</>}
            body="Seam, repetition, groove and energy, weighed for your genre."
            visual={<Gauge value={94} />}
          />
          <Feature
            eyebrow="Key & tempo"
            title={<>Ready for your session.</>}
            body="Tempo and key come with every loop, and the click follows the real beat."
            visual={
              <div className="flex items-end gap-8">
                <div>
                  <p className="text-5xl font-medium tracking-[-.04em]">92</p>
                  <p className="label-mono mt-1">BPM</p>
                </div>
                <div className="pb-1">
                  <p className="font-serif text-4xl italic text-paper/90">F minor</p>
                  <p className="label-mono mt-1">Key</p>
                </div>
              </div>
            }
          />
          <Feature
            wide
            eyebrow="Genre-aware"
            title={<>Listens for what your genre is built on.</>}
            body="Tell Sonoscope what you're making. It looks for the loop that genre is built on, and an AI explains the pick in plain words."
            visual={
              <div className="flex flex-wrap gap-2">
                {genres.map((g) => (
                  <span
                    key={g}
                    className="flex items-center gap-2 rounded-lg border border-white/[.08] bg-white/[.03] px-3 py-2 text-sm text-paper/75"
                  >
                    <span className="size-1.5 rounded-full" style={{ background: genreColor[g] }} />
                    {g}
                  </span>
                ))}
              </div>
            }
          />
        </motion.div>
      </div>
    </section>
  );
}

/* ---------- Plans ---------- */

function Plans() {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [failed, setFailed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const { actionFor, current } = usePlanChange(setToast);
  useEffect(() => {
    loadPlans()
      .then(setCatalogue)
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // No server, no prices to show: leave the section out.
  if (failed) return null;
  return (
    <section id="plans" className="scroll-mt-24 border-t border-white/[.06] py-24">
      <div className="container-page">
        <motion.div {...reveal} variants={stagger(0.06)} className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <motion.div variants={fadeUp}>
              <Eyebrow>Plans</Eyebrow>
            </motion.div>
            <motion.h2 variants={fadeUp} className="mt-4 text-4xl font-medium leading-[1.05] tracking-[-.04em] sm:text-5xl">
              Free to start, <Serif>built to dig.</Serif>
            </motion.h2>
          </div>
          <motion.div variants={fadeUp}>
            <Link to="/pricing" className="inline-flex items-center gap-1.5 text-sm text-paper/60 transition-colors hover:text-paper">
              Compare plans <ArrowRight size={14} />
            </Link>
          </motion.div>
        </motion.div>
        <div className="mt-12">
          {catalogue ? (
            <PlanCards plans={catalogue.plans} currency={catalogue.currency} current={current} actionFor={actionFor} reveal />
          ) : (
            <PlanCardsSkeleton />
          )}
        </div>
      </div>
      <Toast message={toast} />
    </section>
  );
}

/* ---------- Closing CTA ---------- */

function Closing() {
  return (
    <section className="container-page pb-8">
      <motion.div
        {...reveal}
        variants={fadeUp}
        className="glass flex flex-col items-start justify-between gap-8 rounded-2xl px-7 py-12 sm:px-12 lg:flex-row lg:items-center"
      >
        <div className="max-w-2xl">
          <h2 className="text-3xl font-medium leading-[1.1] tracking-[-.04em] sm:text-4xl">
            Your next sample is already <Serif>in your music.</Serif>
          </h2>
          <p className="mt-3 text-paper/55">It takes less time than scrolling through a sample pack.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link to="/upload" className={`${btn.primary} h-12 px-6 text-[15px]`}>
            Analyze a track <ArrowRight size={16} />
          </Link>
          <Link to="/library" className={`${btn.secondary} h-12 px-6 text-[15px]`}>
            Open library
          </Link>
        </div>
      </motion.div>
    </section>
  );
}

export default function HomePage() {
  return (
    <>
      <Hero />
      <Capabilities />
      <HowItWorks />
      <Features />
      <Plans />
      <Closing />
      <Footer />
    </>
  );
}
