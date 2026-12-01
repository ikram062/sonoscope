import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useAnimationFrame, useMotionValue } from "motion/react";
import Tooltip from "@mui/material/Tooltip";
import {
  ArrowRight,
  AudioWaveform,
  Check,
  CircleAlert,
  Drum,
  FileAudio,
  Mic2,
  Music2,
  Piano,
  RefreshCw,
  Sparkles,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { Waveform } from "../../components/waveform";
import { ActionBar, Eyebrow, PlayButton } from "../../components/ui";
import { btn } from "../../lib/styles";
import { alpha, formatBytes, formatTime, genreColor, genres } from "../../lib/sonoscope";
import { fadeUp, stagger } from "../../lib/motion";

const genreMeta: Record<string, { hint: string; icon: typeof Drum }> = {
  "Hip-Hop": { hint: "Drum breaks & chops", icon: Drum },
  "R&B": { hint: "Chords & vocal runs", icon: Mic2 },
  "Lo-Fi": { hint: "Dusty keys & texture", icon: Piano },
  Pop: { hint: "Hooks & toplines", icon: Music2 },
  Electronic: { hint: "Synth riffs & builds", icon: Zap },
  Other: { hint: "Let Sonoscope decide", icon: Sparkles },
};

const MAX_BYTES = 100 * 1024 * 1024;
const AUDIO_EXT = /\.(wav|mp3|aiff?|flac|m4a|ogg)$/i;
const BAR_COUNT = 120;

function StepHeading({ n, title, done }: { n: number; title: string; done: boolean }) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <span
        className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-medium ${done ? "bg-paper text-on-accent" : "border border-white/15 text-paper/55"}`}
      >
        {done ? <Check size={13} strokeWidth={3} /> : n}
      </span>
      <h2 className="font-medium">{title}</h2>
    </div>
  );
}

function Stepper({ items }: { items: { label: string; value: ReactNode; id: string; done: boolean }[] }) {
  return (
    <ol className="surface mt-10 divide-y divide-white/[.07] rounded-xl">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-3 px-4 py-3.5">
          <span
            aria-hidden
            className={`size-2 shrink-0 rounded-full ${it.done ? "bg-success" : "bg-white/15"}`}
          />
          <p className="w-24 shrink-0 text-xs text-paper/45">{it.label}</p>
          <div className="min-w-0 flex-1 truncate text-sm text-paper/85">{it.value}</div>
        </li>
      ))}
    </ol>
  );
}

function LoadingWave() {
  return (
    <div className="flex h-14 items-center gap-[3px] px-1" aria-label="Reading audio…">
      {Array.from({ length: 48 }, (_, i) => (
        <span
          key={i}
          className="w-full animate-pulse rounded-full bg-white/10"
          style={{ height: `${20 + ((i * 37) % 60)}%`, animationDelay: `${(i % 8) * 80}ms` }}
        />
      ))}
    </div>
  );
}

export default function UploadPage() {
  const navigate = useNavigate();
  const [genre, setGenre] = useState("Hip-Hop");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [decoding, setDecoding] = useState(false);
  const [bars, setBars] = useState<number[] | null>(null);
  const [duration, setDuration] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0); // coarse, for the time label
  const input = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  // Smooth playhead: read straight from the audio clock every frame.
  const head = useMotionValue(0);
  useAnimationFrame(() => {
    const a = audio.current;
    if (playing && a?.duration) head.set((a.currentTime / a.duration) * 100);
  });

  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const reset = () => {
    audio.current?.pause();
    setFile(null);
    setBars(null);
    setDuration(0);
    setUrl(null);
    setPlaying(false);
    setPos(0);
    head.set(0);
    if (input.current) input.current.value = "";
  };

  const fail = (msg: string) => setError(msg);

  const selectFile = (f?: File) => {
    if (!f) return;
    if (!f.type.startsWith("audio/") && !AUDIO_EXT.test(f.name))
      return fail(`"${f.name}" isn't an audio file. Try WAV, MP3 or AIFF.`);
    if (f.size > MAX_BYTES) return fail(`That file is ${formatBytes(f.size)} — the limit is 100 MB.`);
    reset();
    setError(null);
    setFile(f);
    setUrl(URL.createObjectURL(f));
    setDecoding(true);

    const ctx = new AudioContext();
    f.arrayBuffer()
      .then((b) => ctx.decodeAudioData(b))
      .then((a) => {
        const data = a.getChannelData(0);
        const step = Math.max(1, Math.floor(data.length / BAR_COUNT));
        const peaks = Array.from({ length: BAR_COUNT }, (_, i) => {
          let max = 0;
          for (let j = i * step; j < (i + 1) * step && j < data.length; j++)
            max = Math.max(max, Math.abs(data[j]));
          return max;
        });
        const top = Math.max(...peaks) || 1;
        setBars(peaks.map((p) => Math.max(6, (p / top) * 100)));
        setDuration(a.duration);
      })
      .catch(() => setBars(null))
      .finally(() => {
        setDecoding(false);
        ctx.close();
      });
  };

  const togglePlay = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) a.play();
    else a.pause();
  };

  const seek = (p: number) => {
    const a = audio.current;
    if (!a || !duration) return;
    a.currentTime = (p / 100) * duration;
    setPos(p);
    head.set(p);
  };

  const analyze = () => {
    if (!file) return;
    audio.current?.pause();
    navigate("/processing", { state: { genre, fileName: file.name, duration, bars } });
  };

  const ready = !!file && !decoding;
  const accent = genreColor[genre];

  return (
    <>
      <section className="container-app grid gap-12 pb-40 pt-12 sm:pt-16 lg:grid-cols-[22rem_1fr] lg:gap-16 xl:grid-cols-[26rem_1fr]">
        {/* Left: intro + live summary */}
        <motion.div variants={stagger(0.05)} className="lg:sticky lg:top-24 lg:self-start">
          <motion.div variants={fadeUp}>
            <Eyebrow>AI Sample Finder</Eyebrow>
          </motion.div>
          <motion.h1
            variants={fadeUp}
            className="mt-3 text-3xl font-semibold tracking-[-.02em] sm:text-4xl"
          >
            What are you making?
          </motion.h1>
          <motion.p variants={fadeUp} className="mt-4 max-w-sm leading-7 text-paper/55">
            Pick a direction so Sonoscope knows what to listen for, then drop in your track.
          </motion.p>
          <motion.div variants={fadeUp} className="hidden lg:block">
            <Stepper
              items={[
                {
                  label: "Listening for",
                  id: genre,
                  done: true,
                  value: (
                    <span className="flex items-center gap-2">
                      <span className="size-2 rounded-full" style={{ background: accent }} />
                      {genre}
                    </span>
                  ),
                },
                {
                  label: "Track",
                  id: file?.name ?? "",
                  done: !!file,
                  value: file ? file.name : <span className="text-paper/30">Waiting for a file…</span>,
                },
                {
                  label: "Analysis",
                  id: String(ready),
                  done: ready,
                  value: ready ? "Ready when you are" : <span className="text-paper/30">Not started</span>,
                },
              ]}
            />
          </motion.div>
        </motion.div>

        {/* Right: the two steps */}
        <motion.div variants={stagger(0.06)} className="space-y-12">
          <motion.div variants={fadeUp}>
            <StepHeading n={1} title="Choose a genre" done={!!genre} />
            <div role="radiogroup" aria-label="Genre" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 2xl:grid-cols-6">
              {genres.map((g) => {
                const { hint, icon: Icon } = genreMeta[g];
                const on = genre === g;
                const c = genreColor[g];
                return (
                  <button
                    key={g}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setGenre(g)}
                    className={`relative flex flex-col items-start rounded-xl border p-4 text-left transition-colors ${on ? "border-brand bg-brand/[.07]" : "border-white/[.08] bg-ink-2 hover:border-white/20"}`}
                  >
                    <span
                      className="grid size-8 place-items-center rounded-lg"
                      style={{ background: alpha(c, 0.14), color: c }}
                    >
                      <Icon size={16} />
                    </span>
                    <span className="mt-4 text-sm font-medium">{g}</span>
                    <span className="mt-0.5 text-xs text-paper/45">{hint}</span>
                    {on && (
                      <span className="absolute right-3 top-3 grid size-4.5 place-items-center rounded-full bg-brand text-on-accent">
                        <Check size={11} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </motion.div>

          <motion.div variants={fadeUp}>
            <StepHeading n={2} title="Add your track" done={!!file} />
            <input
              ref={input}
              type="file"
              accept="audio/*,.wav,.mp3,.aif,.aiff,.flac,.m4a"
              className="sr-only"
              onChange={(e) => selectFile(e.target.files?.[0])}
            />
            <AnimatePresence mode="wait" initial={false}>
              {file ? (
                <motion.div
                  key="file"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="surface rounded-xl p-4"
                >
                  <div className="flex items-center gap-3.5">
                    <PlayButton
                      playing={playing}
                      onClick={togglePlay}
                      disabled={!url}
                      label={playing ? "Pause preview" : "Play preview"}
                      size={40}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-paper/90">{file.name}</p>
                      <p className="mt-0.5 flex items-center gap-2 text-xs text-paper/45">
                        <span className="uppercase">{file.name.split(".").pop()}</span>
                        <span>·</span>
                        <span>{formatBytes(file.size)}</span>
                        {duration > 0 && (
                          <>
                            <span>·</span>
                            <span>
                              {playing || pos > 0 ? `${formatTime((pos / 100) * duration)} / ` : ""}
                              {formatTime(duration)}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                    <Tooltip title="Replace file">
                      <button
                        type="button"
                        onClick={() => input.current?.click()}
                        aria-label="Replace file"
                        className={btn.icon}
                      >
                        <RefreshCw size={15} />
                      </button>
                    </Tooltip>
                    <Tooltip title="Remove">
                      <button type="button" onClick={reset} aria-label="Remove file" className={btn.icon}>
                        <X size={16} />
                      </button>
                    </Tooltip>
                  </div>
                  <div className="mt-4">
                    <AnimatePresence mode="wait">
                      {decoding ? (
                        <motion.div key="loading" exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.2 }}>
                          <LoadingWave />
                        </motion.div>
                      ) : bars ? (
                        <motion.div key="wave" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                          <Waveform
                            compact
                            framed={false}
                            heightClass="h-24"
                            bars={bars}
                            start={0}
                            end={100}
                            duration={duration}
                            playhead={playing || pos > 0 ? head : null}
                            onSeek={seek}
                          />
                        </motion.div>
                      ) : (
                        <motion.p
                          key="none"
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="rounded-lg bg-white/[.03] px-4 py-3 text-xs text-paper/50"
                        >
                          We couldn't preview this format in your browser, but Sonoscope can still analyze it.
                        </motion.p>
                      )}
                    </AnimatePresence>
                  </div>
                  {url && (
                    <audio
                      ref={audio}
                      src={url}
                      onPlay={() => setPlaying(true)}
                      onPause={() => setPlaying(false)}
                      onEnded={() => {
                        setPlaying(false);
                        setPos(0);
                        head.set(0);
                      }}
                      onTimeUpdate={(e) => {
                        const a = e.currentTarget;
                        if (a.duration) setPos((a.currentTime / a.duration) * 100);
                      }}
                    />
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="drop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Upload an audio file"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        input.current?.click();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDrag(true);
                    }}
                    onDragLeave={() => setDrag(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDrag(false);
                      selectFile(e.dataTransfer.files[0]);
                    }}
                    onClick={() => input.current?.click()}
                    className={`cursor-pointer rounded-xl border border-dashed px-6 py-14 text-center transition-colors ${drag ? "border-brand bg-brand/[.06]" : error ? "border-danger/50 bg-danger/[.04]" : "border-white/15 bg-ink-2 hover:border-white/30"}`}
                  >
                    <span className="mx-auto grid size-11 place-items-center rounded-lg bg-white/[.06] text-paper/70">
                      <Upload size={19} />
                    </span>
                    <p className="mt-4 font-medium text-paper/90">
                      {drag ? "Drop to upload" : "Drop your track here, or click to browse"}
                    </p>
                    <p className="mt-1.5 text-sm text-paper/45">WAV, MP3, AIFF or FLAC, up to 100 MB</p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            <AnimatePresence>
              {error && (
                <motion.p
                  role="alert"
                  initial={{ opacity: 0, height: 0, marginTop: 0 }}
                  animate={{ opacity: 1, height: "auto", marginTop: 12 }}
                  exit={{ opacity: 0, height: 0, marginTop: 0 }}
                  transition={{ duration: 0.15 }}
                  className="flex items-center gap-2 overflow-hidden text-sm text-danger"
                >
                  <CircleAlert size={15} /> {error}
                </motion.p>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      </section>

      <ActionBar>
        <div className="flex items-center gap-4 p-2.5 pl-4">
          <div className="hidden min-w-0 flex-1 items-center gap-3 sm:flex">
            <FileAudio size={17} className="shrink-0 text-paper/45" />
            <div className="min-w-0 text-sm">
              <p className="truncate text-paper/85">{file ? file.name : "No track selected"}</p>
              <p className="text-xs text-paper/45">
                Listening for <span style={{ color: accent }}>{genre}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!ready}
            onClick={analyze}
            className={`${btn.primary} w-full sm:w-auto`}
          >
            {decoding ? (
              <>
                <AudioWaveform size={16} className="animate-pulse" /> Preparing…
              </>
            ) : (
              <>
                Analyze track <ArrowRight size={16} />
              </>
            )}
          </button>
        </div>
      </ActionBar>
    </>
  );
}
