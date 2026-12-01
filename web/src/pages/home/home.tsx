import { type ReactNode } from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { ArrowRight, Check, Download, FileAudio, Split, Upload } from "lucide-react";
import { Footer } from "../../components/shell";
import { Multitrack } from "../../components/multitrack";
import { ScopeField } from "../../components/scope-field";
import { Waveform } from "../../components/waveform";
import { IconFor } from "../../components/ui";
import { btn } from "../../lib/styles";
import { alpha, demoWave, genreColor, genres, palette, stemColor } from "../../lib/sonoscope";
import { areaPath, envelope, LANES } from "../../lib/demo-waves";
import { fadeUp, stagger } from "../../lib/motion";

/** Fades a block in once when it scrolls into view. */
function Reveal({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
      variants={stagger(0.06)}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* ---------- Hero ---------- */

function Hero() {
  return (
    <section className="relative overflow-hidden border-b border-white/[.07]">
      <div aria-hidden className="bg-dots absolute inset-0 [mask-image:radial-gradient(70%_60%_at_50%_30%,#000,transparent)]" />
      <ScopeField className="absolute inset-x-0 top-0 h-[560px] w-full" />

      <div className="container-app relative pb-20 pt-16 sm:pt-24">
        <motion.div variants={stagger(0.06)} className="mx-auto max-w-3xl text-center">
          <motion.div variants={fadeUp}>
            <Link
              to="/stems"
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-ink-2/80 py-1 pl-1 pr-3 text-xs text-paper/70 transition-colors hover:border-white/20 hover:text-paper"
            >
              <span className="rounded-full bg-brand/15 px-2 py-0.5 font-medium text-brand">New</span>
              Six-stem separation is live
              <ArrowRight size={12} />
            </Link>
          </motion.div>
          <motion.h1
            variants={fadeUp}
            className="mt-6 text-[2.6rem] font-semibold leading-[1.05] tracking-[-.035em] text-balance sm:text-6xl xl:text-7xl"
          >
            Find the loop worth sampling <span className="text-paper/45">in any song.</span>
          </motion.h1>
          <motion.p variants={fadeUp} className="mx-auto mt-6 max-w-xl text-lg leading-8 text-paper/60">
            Sonoscope splits your track into stems, scores every 4 to 8 bar loop for your genre, and hands you the
            best one with the reasons it works.
          </motion.p>
          <motion.div variants={fadeUp} className="mt-9 flex flex-wrap justify-center gap-3">
            <Link to="/upload" className={`${btn.primary} h-11 px-5`}>
              Find a sample <ArrowRight size={16} />
            </Link>
            <Link to="/stems" className={`${btn.secondary} h-11 bg-ink-2/80 px-5`}>
              <Split size={16} /> Separate stems
            </Link>
          </motion.div>
          <motion.p variants={fadeUp} className="mt-4 text-sm text-paper/40">
            Free while in beta · No account needed · MP3, WAV, FLAC, AIFF
          </motion.p>
        </motion.div>

        <motion.div variants={fadeUp} className="mt-16">
          <Multitrack />
        </motion.div>
      </div>
    </section>
  );
}

/* ---------- Stats ---------- */

const stats = [
  { value: "6", label: "stems per song", detail: "vocals, drums, bass, guitar, piano, other" },
  { value: "~1 min", label: "per 3-minute song", detail: "on a laptop CPU, faster on GPU" },
  { value: "4–8 bars", label: "loop length", detail: "cut on the downbeat, ready to flip" },
  { value: "BPM + key", label: "with every loop", detail: "drops straight into your session" },
];

function Stats() {
  return (
    <section className="border-b border-white/[.07]">
      <div className="container-app grid grid-cols-2 lg:grid-cols-4">
        {stats.map((s, i) => (
          <div
            key={s.label}
            className={`py-10 pr-6 ${i % 2 ? "pl-6 lg:pl-8" : "lg:pl-8"} ${i > 0 ? "lg:border-l" : ""} ${i % 2 ? "border-l" : ""} border-white/[.07] ${i < 2 ? "border-b lg:border-b-0" : ""}`}
          >
            <p className="text-3xl font-semibold tracking-[-.03em] sm:text-4xl">{s.value}</p>
            <p className="mt-2 text-sm text-paper/80">{s.label}</p>
            <p className="mt-1 text-sm text-paper/45">{s.detail}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------- Features ---------- */

function Card({ title, body, children, className = "" }: { title: string; body: string; children: ReactNode; className?: string }) {
  return (
    <motion.div variants={fadeUp} className={`surface flex flex-col overflow-hidden rounded-2xl ${className}`}>
      <div className="flex-1 border-b border-white/[.07] bg-ink/40 p-6">{children}</div>
      <div className="p-6">
        <h3 className="font-medium">{title}</h3>
        <p className="mt-1.5 max-w-md text-sm leading-6 text-paper/55">{body}</p>
      </div>
    </motion.div>
  );
}

function StemStack() {
  return (
    <div className="space-y-2">
      {LANES.map((s) => (
        <div key={s} className="flex items-center gap-3">
          <span className="flex w-20 shrink-0 items-center gap-2 text-xs text-paper/65">
            <span style={{ color: stemColor[s] }} className="inline-flex">
              <IconFor stem={s} size={13} />
            </span>
            {s}
          </span>
          <div
            className="h-9 flex-1 overflow-hidden rounded-md border"
            style={{ background: alpha(stemColor[s], 0.06), borderColor: alpha(stemColor[s], 0.18) }}
          >
            <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="size-full" aria-hidden>
              <path d={areaPath(envelope(s))} fill={stemColor[s]} opacity=".8" />
            </svg>
          </div>
        </div>
      ))}
    </div>
  );
}

function Candidates() {
  const rows = [
    { range: "01:21 – 02:07", bars: 16, score: 94, note: "Drum pocket, low vocal bleed" },
    { range: "02:44 – 03:05", bars: 8, score: 81, note: "Bass + keys, clean seam" },
    { range: "00:32 – 00:53", bars: 8, score: 72, note: "Intro texture, sparse drums" },
  ];
  return (
    <div className="space-y-2">
      <div className="mb-3 flex flex-wrap gap-1.5">
        {genres.slice(0, 5).map((g, i) => (
          <span
            key={g}
            className={`rounded-md border px-2.5 py-1 text-xs ${i === 0 ? "border-transparent text-on-accent" : "border-white/10 text-paper/55"}`}
            style={i === 0 ? { background: genreColor[g] } : undefined}
          >
            {g}
          </span>
        ))}
      </div>
      {rows.map((r, i) => (
        <div
          key={r.range}
          className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 ${i === 0 ? "border-brand/50 bg-brand/[.07]" : "border-white/[.07] bg-ink-2"}`}
        >
          <span className={`font-mono text-xs ${i === 0 ? "text-brand" : "text-paper/40"}`}>#{i + 1}</span>
          <div className="min-w-0 flex-1">
            <p className="font-mono text-xs text-paper/85">
              {r.range} <span className="text-paper/40">· {r.bars} bars</span>
            </p>
            <p className="truncate text-xs text-paper/45">{r.note}</p>
          </div>
          <div className="w-20">
            <div className="h-1 overflow-hidden rounded-full bg-white/[.08]">
              <div className="h-full rounded-full" style={{ width: `${r.score}%`, background: i === 0 ? palette.brand : "rgba(237,237,239,.35)" }} />
            </div>
            <p className="mt-1 text-right text-[11px] text-paper/55">{r.score}%</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function Reasons() {
  return (
    <div>
      <p className="text-[15px] leading-7 text-paper/85">
        “This section repeats 6 times and has a clean, isolated drum pattern with a satisfying swing. A strong
        Hip-Hop pick.”
      </p>
      <ul className="mt-4 space-y-2 text-sm text-paper/65">
        {["Starts on a downbeat, no click at the seam", "Low vocal bleed in the drum stem", "Energy matches typical Hip-Hop arrangements"].map(
          (r) => (
            <li key={r} className="flex items-start gap-2">
              <Check size={15} className="mt-0.5 shrink-0 text-success" />
              {r}
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

function Editor() {
  return (
    <div>
      <Waveform start={34} end={56} bars={demoWave(4, 90)} framed={false} editable duration={241} color={palette.brand} />
      <div className="mt-5 flex flex-wrap gap-2">
        {["Loop.wav", "Drums.wav", "Bass.wav", "Vocals.wav"].map((f) => (
          <span key={f} className="flex items-center gap-1.5 rounded-md border border-white/10 bg-ink-2 px-2.5 py-1.5 text-xs text-paper/70">
            <Download size={12} /> {f}
          </span>
        ))}
      </div>
    </div>
  );
}

function Features() {
  return (
    <section className="border-b border-white/[.07] py-24">
      <Reveal className="container-app">
        <motion.div variants={fadeUp} className="max-w-2xl">
          <p className="text-sm font-medium text-brand">How Sonoscope listens</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-.03em] sm:text-4xl">
            From a full song to a loop you can flip, in one pass.
          </h2>
        </motion.div>
        <div className="mt-12 grid gap-4 lg:grid-cols-12">
          <Card
            className="lg:col-span-7"
            title="Six clean stems"
            body="Demucs splits the track into vocals, drums, bass, guitar, piano and everything else. Solo, mute and balance them in the browser, or download the WAVs."
          >
            <StemStack />
          </Card>
          <Card
            className="lg:col-span-5"
            title="Ranked for your genre"
            body="Every candidate loop is scored for a clean seam, groove and energy, weighted for what your genre needs."
          >
            <Candidates />
          </Card>
          <Card
            className="lg:col-span-5"
            title="It tells you why"
            body="No black box. Each pick comes with a plain-English explanation of what makes it work."
          >
            <Reasons />
          </Card>
          <Card
            className="lg:col-span-7"
            title="Fine-tune, then export"
            body="Drag the loop points, nudge by a bar, and export the loop or any stem as a WAV."
          >
            <Editor />
          </Card>
        </div>
      </Reveal>
    </section>
  );
}

/* ---------- How it works ---------- */

const steps = [
  {
    title: "Upload a track",
    body: "Drop in an MP3, WAV, FLAC or AIFF up to 10 minutes long.",
    visual: (
      <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-white/15 text-center">
        <Upload size={18} className="text-paper/60" />
        <p className="mt-2 text-xs text-paper/60">velvet-room.mp3</p>
        <div className="mt-3 h-1 w-28 overflow-hidden rounded-full bg-white/[.08]">
          <div className="h-full w-2/3 rounded-full bg-brand" />
        </div>
      </div>
    ),
  },
  {
    title: "Pick your genre",
    body: "So Sonoscope knows whether to hunt for a drum break, a chord progression or a hook.",
    visual: (
      <div className="flex h-full flex-wrap content-center justify-center gap-1.5">
        {genres.map((g) => (
          <span
            key={g}
            className={`rounded-md border px-2.5 py-1 text-xs ${g === "R&B" ? "border-transparent text-on-accent" : "border-white/10 text-paper/55"}`}
            style={g === "R&B" ? { background: genreColor[g] } : undefined}
          >
            {g}
          </span>
        ))}
      </div>
    ),
  },
  {
    title: "Get your loop",
    body: "Preview it, adjust it if you like, and save it to your library or export the WAVs.",
    visual: (
      <div className="flex h-full flex-col justify-center">
        <Waveform compact framed={false} start={30} end={58} bars={demoWave(7, 48)} color={genreColor["R&B"]} />
        <p className="mt-3 flex items-center justify-between text-xs text-paper/55">
          <span className="flex items-center gap-1.5">
            <FileAudio size={12} /> 8 bars · 74 BPM · A♭ major
          </span>
          <span className="text-success">91%</span>
        </p>
      </div>
    ),
  },
];

function HowItWorks() {
  return (
    <section className="border-b border-white/[.07] py-24">
      <Reveal className="container-app">
        <motion.h2 variants={fadeUp} className="text-3xl font-semibold tracking-[-.03em] sm:text-4xl">
          How it works
        </motion.h2>
        <ol className="mt-12 grid gap-4 md:grid-cols-3">
          {steps.map((s, i) => (
            <motion.li key={s.title} variants={fadeUp} className="surface rounded-2xl p-5">
              <div className="h-40 rounded-xl bg-ink/50 p-4">{s.visual}</div>
              <div className="mt-5 flex items-baseline gap-3">
                <span className="font-mono text-sm text-paper/35">0{i + 1}</span>
                <h3 className="font-medium">{s.title}</h3>
              </div>
              <p className="mt-1.5 text-sm leading-6 text-paper/55">{s.body}</p>
            </motion.li>
          ))}
        </ol>
      </Reveal>
    </section>
  );
}

/* ---------- Closing CTA ---------- */

function Closing() {
  return (
    <section className="relative overflow-hidden">
      <div aria-hidden className="bg-dots absolute inset-0 [mask-image:radial-gradient(60%_80%_at_50%_50%,#000,transparent)]" />
      <div className="container-app relative py-28 text-center">
        <h2 className="mx-auto max-w-2xl text-3xl font-semibold tracking-[-.03em] text-balance sm:text-5xl">
          Your next sample is already in your music.
        </h2>
        <p className="mx-auto mt-5 max-w-md text-paper/55">Upload a song and hear the best loop in about a minute.</p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <Link to="/upload" className={`${btn.primary} h-11 px-5`}>
            Find a sample <ArrowRight size={16} />
          </Link>
          <Link to="/stems" className={`${btn.secondary} h-11 px-5`}>
            <Split size={16} /> Separate stems
          </Link>
        </div>
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <>
      <Hero />
      <Stats />
      <Features />
      <HowItWorks />
      <Closing />
      <Footer />
    </>
  );
}
