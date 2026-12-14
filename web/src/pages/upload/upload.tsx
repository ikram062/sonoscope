import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useAnimate, useAnimationFrame, useMotionValue } from "motion/react";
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
  Play,
  RefreshCw,
  Sparkles,
  Upload,
  X,
  Zap,
  Layers,
} from "lucide-react";
import { Waveform } from "../../components/waveform";
import { ActionBar, Eyebrow, PlayButton, Serif } from "../../components/ui";
import { btn } from "../../lib/styles";
import { alpha, formatBytes, formatTime, genreColor, genres } from "../../lib/sonoscope";
import { fadeUp, press, stagger } from "../../lib/motion";
import { usePreferences } from "../../lib/preferences";
import { DEMO_ID, DEMO_SONG, GENRE_LABEL } from "../../lib/analyze-api";
import { detectGenre, genreExcerpts, type GenreGuess } from "../../lib/song-api";
import { remaining, useBilling } from "../../lib/billing-api";
import { useAuth } from "../../lib/auth-context";
import { trialUsed } from "../../lib/trial";
import { SongSearch } from "../../components/song-search";
import type { SongHit } from "../../lib/lyrics-api";
import { track } from "../../lib/analytics";
import { afterUploadConsent, hasUploadConsent } from "../../lib/upload-consent";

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

function StepHeading({ n, title, hint, done }: { n: number; title: string; hint: string; done: boolean }) {
  return (
    <div className="mb-5 flex items-start gap-3.5">
      <span
        className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border font-mono text-[11px] transition-colors ${done ? "border-mint/40 bg-mint/10 text-mint" : "border-white/[.12] text-paper/50"}`}
      >
        {done ? <Check size={13} strokeWidth={2.5} /> : n}
      </span>
      <div>
        <h2 className="text-base font-medium tracking-[-.01em]">{title}</h2>
        <p className="mt-0.5 text-sm text-paper/45">{hint}</p>
      </div>
    </div>
  );
}

function SummaryRow({ label, done, children }: { label: string; done: boolean; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-3.5">
      <span
        aria-hidden
        className={`size-1.5 shrink-0 rounded-full transition-colors ${done ? "bg-mint" : "bg-white/15"}`}
      />
      <span className="w-24 shrink-0 text-sm text-paper/45">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-sm text-paper/85">{children}</span>
    </div>
  );
}

function Summary({ genre, file, ready }: { genre: string; file: File | null; ready: boolean }) {
  return (
    <div className="glass rounded-2xl p-5">
      <p className="label-mono">Summary</p>
      <div className="mt-2 divide-y divide-white/[.06]">
        <SummaryRow label="Genre" done>
          <span className="inline-flex items-center gap-2">
            <span className="size-2 rounded-full" style={{ background: genreColor[genre] }} />
            {genre}
          </span>
        </SummaryRow>
        <SummaryRow label="Track" done={!!file}>
          {file ? file.name : <span className="text-paper/30">None yet</span>}
        </SummaryRow>
        <SummaryRow label="Status" done={ready}>
          {ready ? "Ready to analyze" : <span className="text-paper/30">Waiting for a track</span>}
        </SummaryRow>
      </div>
      <div className="mt-4 border-t border-white/[.06] pt-4">
        <p className="label-mono">You'll get</p>
        <ul className="mt-3 space-y-2.5 text-sm text-paper/60">
          {["Six separated stems", "The strongest 4- or 8-bar loop", "Tempo, key and a starting mix"].map((t) => (
            <li key={t} className="flex items-center gap-2.5">
              <Check size={14} className="shrink-0 text-mint" />
              {t}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

type Detect = { status: "listening" } | { status: "done"; result: GenreGuess } | { status: "failed" } | null;

/** "Hip-Hop" for HIP_HOP; "Rock" for the families the app files under Other. */
const soundName = (g: string | undefined) => (g ? (GENRE_LABEL[g] ?? g.charAt(0) + g.slice(1).toLowerCase()) : "");

/** Under the track: the genre Sonoscope hears in it, and a way to use it. */
function GenreDetect({ detect, genre, onUse }: { detect: Detect; genre: string; onUse: (g: string) => void }) {
  if (!detect) return null;
  const r = detect.status === "done" ? detect.result : null;
  const found = r?.genre ? GENRE_LABEL[r.genre] : null;
  const unsure = r && !r.genre && r.guess ? soundName(r.guess) : null;
  return (
    <div aria-live="polite" className="mt-3 min-h-9">
      <AnimatePresence mode="wait" initial={false}>
        {detect.status === "listening" ? (
          <motion.p
            key="listening"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="flex items-center gap-2.5 py-2 text-xs text-paper/50"
          >
            <span aria-hidden className="flex h-3 items-end gap-[2px]">
              {[0, 1, 2, 3].map((i) => (
                <motion.span
                  key={i}
                  className="w-[2px] rounded-full bg-paper/60"
                  animate={{ height: ["30%", "100%", "30%"] }}
                  transition={{ duration: 0.7, repeat: Infinity, delay: i * 0.12, ease: "easeInOut" }}
                />
              ))}
            </span>
            Listening for the genre…
          </motion.p>
        ) : r && (found || unsure) ? (
          <motion.div
            key="done"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-1 text-xs"
          >
            <span className="flex items-center gap-2 text-paper/55">
              <Sparkles size={13} className="text-paper/45" />
              {found ? "Sounds like" : "Could be"}
              <span className="flex items-center gap-1.5 font-medium text-paper/90">
                <span className="size-1.5 rounded-full" style={{ background: genreColor[found ?? "Other"] }} />
                {r.source === "audio" ? soundName(r.label) : found}
              </span>
            </span>
            {r.source === "audio" && r.styles?.length ? (
              <span className="text-paper/35">{r.styles.slice(0, 3).map((x) => x.style).join(" · ")}</span>
            ) : r.source === "catalogue" ? (
              <span className="text-paper/35">Apple Music lists it as {r.label}</span>
            ) : null}
            {found && genre !== found && (
              <button
                type="button"
                onClick={() => onUse(found)}
                className="ml-auto rounded-md border border-white/[.12] px-2.5 py-1 text-paper/75 transition-colors hover:border-white/25 hover:text-paper"
              >
                Use {found}
              </button>
            )}
            {found && genre === found && (
              <span className="ml-auto flex items-center gap-1 text-mint">
                <Check size={13} /> Genre set
              </span>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function LoadingWave() {
  return (
    <div className="flex h-[88px] items-center gap-[3px] rounded-xl border border-white/[.06] bg-white/[.02] px-4">
      {Array.from({ length: 48 }, (_, i) => (
        <motion.span
          key={i}
          className="w-full rounded-full bg-paper/30"
          animate={{ height: ["12%", `${30 + ((i * 37) % 50)}%`, "12%"] }}
          transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut", delay: i * 0.025 }}
        />
      ))}
    </div>
  );
}

/** Shorter than this, a file may not hold the 5+ full bars the loop finder needs. */
const SHORT_SECONDS = 20;

export default function UploadPage() {
  const navigate = useNavigate();
  const { prefs } = usePreferences();
  // A song chosen on the Song Search page arrives picked, with its genre selected.
  const fromSearch = (useLocation().state as { song?: SongHit } | null)?.song ?? null;
  const searchGenre = fromSearch?.appGenre ? GENRE_LABEL[fromSearch.appGenre] : null;
  const [genre, setGenre] = useState(() =>
    searchGenre && genres.includes(searchGenre) ? searchGenre : prefs.defaultGenre,
  );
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
  const [dropScope, animateDrop] = useAnimate<HTMLDivElement>();
  // The genre heard in the track. It's applied unless you picked one yourself.
  const [detect, setDetect] = useState<Detect>(null);
  const picked = useRef(false);
  const detectSeq = useRef(0);
  const pick = (g: string) => {
    picked.current = true;
    setGenre(g);
  };
  const listen = (f: File, a: AudioBuffer) => {
    const seq = ++detectSeq.current;
    setDetect({ status: "listening" });
    genreExcerpts(a)
      .then((wav) => detectGenre(f.name, wav))
      .then((result) => {
        if (seq !== detectSeq.current) return;
        setDetect({ status: "done", result });
        const label = result.genre ? GENRE_LABEL[result.genre] : null;
        if (label && genres.includes(label) && !picked.current) setGenre(label);
      })
      .catch(() => seq === detectSeq.current && setDetect({ status: "failed" }));
  };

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
    detectSeq.current++;
    setDetect(null);
    if (input.current) input.current.value = "";
  };

  const fail = (msg: string) => {
    setError(msg);
    if (dropScope.current)
      animateDrop(dropScope.current, { x: [0, -6, 5, -3, 0] }, { duration: 0.35 });
  };

  const selectFile = (f?: File) => {
    if (!f) return;
    if (!f.type.startsWith("audio/") && !AUDIO_EXT.test(f.name))
      return fail(`"${f.name}" isn't an audio file. Try WAV, MP3 or AIFF.`);
    if (f.size > MAX_BYTES) return fail(`That file is ${formatBytes(f.size)} — the limit is 100 MB.`);
    if (!hasUploadConsent()) return afterUploadConsent(() => selectFile(f));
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
        listen(f, a);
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
    navigate("/processing", {
      state: {
        genre,
        fileName: file.name,
        duration,
        bars,
        file,
        ...(pickedSong ? { songQuery: `${pickedSong.artist} - ${pickedSong.title}` } : {}),
      },
    });
  };

  // This month's sample finds: a count by the button, and the plans when none are left.
  const { billing } = useBilling();
  const finds = billing?.usage.analyses ?? null;
  const left = finds ? remaining(finds) : null;
  const outOfFinds = left === 0;
  const resets = billing ? new Date(billing.resetsAt).toLocaleDateString(undefined, { month: "long", day: "numeric" }) : "";

  // Signed out: one free analysis; once it's used, the button offers an account instead.
  const visitor = useAuth().status === "signed-out";
  const [trialDone] = useState(trialUsed);
  const needsAccount = visitor && trialDone;

  // A song picked in the search: its page shows above, and its genre is preselected.
  const [pickedSong, setPickedSong] = useState<SongHit | null>(fromSearch);
  const pickSong = (s: SongHit | null) => {
    setPickedSong(s);
    const label = s?.appGenre ? GENRE_LABEL[s.appGenre] : null;
    if (label && genres.includes(label)) setGenre(label);
  };

  const ready = !!file && !decoding;
  const heard = detect?.status === "done" && detect.result.genre ? GENRE_LABEL[detect.result.genre] : null;
  const accent = genreColor[genre];

  return (
    <>
      <section className="container-page pb-40 pt-10 sm:pt-14">
        <motion.div variants={stagger(0.06)} className="max-w-2xl">
          <motion.div variants={fadeUp}>
            <Eyebrow>New analysis</Eyebrow>
          </motion.div>
          <motion.h1
            variants={fadeUp}
            className="mt-4 text-4xl font-medium leading-[1.02] tracking-[-.035em] sm:text-5xl"
          >
            What are you <Serif>making?</Serif>
          </motion.h1>
          <motion.p variants={fadeUp} className="mt-4 max-w-lg leading-7 text-paper/55">
            Pick a direction so Sonoscope knows what to listen for, then add your track.
          </motion.p>
          {visitor && (
            <motion.p variants={fadeUp} className="mt-3 text-sm text-paper/45">
              {needsAccount ? (
                <>
                  You've used your free analysis.{" "}
                  <Link to="/sign-up" state={{ from: "/upload" }} className="text-mint hover:underline">
                    Create a free account
                  </Link>{" "}
                  to keep going.
                </>
              ) : (
                <>
                  <span className="text-mint">Your first analysis is free.</span> No account needed.
                </>
              )}
            </motion.p>
          )}
        </motion.div>

        <motion.div variants={fadeUp} className={`mt-9 ${pickedSong ? "" : "max-w-2xl"}`}>
          <SongSearch picked={pickedSong} onPick={pickSong} />
        </motion.div>

        <div className="mt-12 grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
          <motion.div variants={stagger(0.1, 0.1)} className="space-y-12">
            <motion.div variants={fadeUp}>
              <StepHeading n={1} title="Choose a genre" hint="Shapes which parts of the track get priority." done />
              <div role="radiogroup" aria-label="Genre" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {genres.map((g) => {
                  const { hint, icon: Icon } = genreMeta[g];
                  const on = genre === g;
                  const c = genreColor[g];
                  return (
                    <motion.button
                      key={g}
                      {...press}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => pick(g)}
                      className={`relative flex h-full w-full flex-col items-start rounded-xl border p-4 text-left transition-colors sm:p-5 ${on ? "" : "border-white/[.08] bg-white/[.02] hover:border-white/[.16] hover:bg-white/[.04]"}`}
                      style={on ? { borderColor: alpha(c, 0.55), background: alpha(c, 0.06) } : undefined}
                    >
                      <span
                        className="grid size-9 place-items-center rounded-lg transition-colors"
                        style={{
                          background: on ? alpha(c, 0.16) : "rgba(255,255,255,.05)",
                          color: on ? c : "rgba(244,241,234,.55)",
                        }}
                      >
                        <Icon size={17} />
                      </span>
                      <span className="mt-5 text-[15px] font-medium tracking-[-.01em]">{g}</span>
                      <span className="mt-0.5 text-xs text-paper/45">{hint}</span>
                      <AnimatePresence>
                        {heard === g && (
                          <motion.span
                            initial={{ opacity: 0, scale: 0.8 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.8 }}
                            className={`absolute top-3.5 rounded-full border border-white/[.12] bg-ink/60 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[.08em] text-paper/70 ${on ? "right-10" : "right-3.5"}`}
                          >
                            Detected
                          </motion.span>
                        )}
                      </AnimatePresence>
                      {on && (
                        <span
                          className="absolute right-3.5 top-3.5 grid size-5 place-items-center rounded-full text-on-accent"
                          style={{ background: c }}
                        >
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </motion.button>
                  );
                })}
              </div>
            </motion.div>

            <motion.div variants={fadeUp}>
              <StepHeading n={2} title="Add your track" hint="A full song works best. Nothing is shared." done={!!file} />
              {/* A whole album at once: batch mode (Producer). */}
              <Link
                to="/batch"
                className="-mt-2 mb-4 inline-flex items-center gap-1.5 text-sm text-paper/50 transition-colors hover:text-paper"
              >
                <Layers size={14} /> Got a whole album? Use batch mode
              </Link>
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
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="glass rounded-2xl p-4 sm:p-5"
                  >
                    <div className="flex items-center gap-3.5">
                      <PlayButton
                        playing={playing}
                        onClick={togglePlay}
                        disabled={!url}
                        label={playing ? "Pause preview" : "Play preview"}
                        size={44}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-paper/90">{file.name}</p>
                        <p className="mt-1 flex items-center gap-2 font-mono text-[11px] text-paper/40">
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
                          className="grid size-9 place-items-center rounded-lg text-paper/45 transition-colors hover:bg-white/[.06] hover:text-paper"
                        >
                          <RefreshCw size={15} />
                        </button>
                      </Tooltip>
                      <Tooltip title="Remove">
                        <button
                          type="button"
                          onClick={reset}
                          aria-label="Remove file"
                          className="grid size-9 place-items-center rounded-lg text-paper/45 transition-colors hover:bg-white/[.06] hover:text-paper"
                        >
                          <X size={16} />
                        </button>
                      </Tooltip>
                    </div>
                    <div className="mt-4">
                      <AnimatePresence mode="wait">
                        {decoding ? (
                          <motion.div key="loading" exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                            <LoadingWave />
                          </motion.div>
                        ) : bars ? (
                          <motion.div key="wave" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                            <Waveform
                              compact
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
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            className="rounded-xl bg-white/[.03] px-4 py-3 text-xs text-paper/50"
                          >
                            We couldn't preview this format in your browser, but Sonoscope can still analyze it.
                          </motion.p>
                        )}
                      </AnimatePresence>
                    </div>
                    {duration > 0 && duration < SHORT_SECONDS && (
                      <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300/20 bg-amber-300/[.06] px-3.5 py-2.5 text-xs leading-5 text-amber-100/80">
                        <CircleAlert size={14} className="mt-0.5 shrink-0 text-amber-300" />
                        This file is only {Math.round(duration)} seconds long. Sonoscope picks a 4- or 8-bar loop out of a
                        longer stretch of music, so an exported loop or a very short clip may be too short to analyze. The
                        whole song works best.
                      </p>
                    )}
                    <GenreDetect detect={detect} genre={genre} onUse={pick} />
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
                    ref={dropScope}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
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
                    className={`group cursor-pointer rounded-2xl border border-dashed px-6 py-14 text-center transition-colors duration-200 sm:py-16 ${drag ? "border-mint/60 bg-mint/[.04]" : error ? "border-danger/40 bg-danger/[.03]" : "border-white/[.16] bg-white/[.015] hover:border-white/[.28] hover:bg-white/[.03]"}`}
                  >
                    <span
                      className={`mx-auto grid size-12 place-items-center rounded-xl border transition-colors ${drag ? "border-mint/40 bg-mint/10 text-mint" : "border-white/[.1] bg-white/[.04] text-paper/65 group-hover:text-paper"}`}
                    >
                      <Upload size={20} />
                    </span>
                    <p className="mt-5 text-base font-medium text-paper/90">
                      {drag ? "Release to add your track" : (
                        <>
                          Drop your track here, or <span className="underline decoration-white/30 underline-offset-4">browse files</span>
                        </>
                      )}
                    </p>
                    <p className="mt-2 text-sm text-paper/40">WAV, MP3, AIFF or FLAC, up to 100 MB</p>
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
                    transition={{ duration: 0.2 }}
                    className="flex items-center gap-2 overflow-hidden text-sm text-danger"
                  >
                    <CircleAlert size={15} /> {error}
                  </motion.p>
                )}
              </AnimatePresence>
              {!file && (
                <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-paper/45">
                  <span>No track handy?</span>
                  <button
                    type="button"
                    onClick={() => {
                      track("demo_opened", { genre });
                      navigate(`/result/${DEMO_ID}`, { state: { genre: "Hip-Hop" } });
                    }}
                    className="group inline-flex items-center gap-2 rounded-full border border-white/[.12] bg-white/[.03] py-1.5 pl-2 pr-3.5 text-paper/80 transition-colors hover:border-white/[.22] hover:bg-white/[.06] hover:text-paper"
                  >
                    <span className="grid size-6 place-items-center rounded-full bg-mint/15 text-mint transition-colors group-hover:bg-mint/25">
                      <Play size={11} fill="currentColor" className="translate-x-px" />
                    </span>
                    See it on a sample song
                  </button>
                  <span className="text-paper/35">
                    “{DEMO_SONG.title}”, a royalty-free boom-bap beat · opens instantly, free
                  </span>
                </div>
              )}
            </motion.div>
          </motion.div>

          <motion.aside variants={fadeUp} className="hidden lg:sticky lg:top-24 lg:block lg:self-start">
            <Summary genre={genre} file={file} ready={ready} />
          </motion.aside>
        </div>
      </section>

      <ActionBar>
        <div className="flex h-[72px] items-center gap-4">
          <div className="hidden min-w-0 flex-1 items-center gap-3 sm:flex">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-lg transition-colors"
              style={{
                background: file ? alpha(accent, 0.14) : "rgba(255,255,255,.05)",
                color: file ? accent : "rgba(244,241,234,.45)",
              }}
            >
              <FileAudio size={16} />
            </span>
            <div className="min-w-0 text-xs">
              <p className="truncate text-sm text-paper/85">{file ? file.name : "No track selected"}</p>
              <p className="mt-0.5 text-paper/45">
                Listening for <span className="font-medium text-paper/75">{genre}</span>
              </p>
            </div>
          </div>
          {finds && finds.limit !== null && (
            <Tooltip title={outOfFinds ? `They come back on ${resets}` : "Sample finds left this month"}>
              <Link
                to="/account/plan"
                className="hidden shrink-0 text-right text-xs leading-[1.35] text-paper/45 transition-colors hover:text-paper/70 sm:block"
              >
                <span className={`font-mono ${outOfFinds ? "text-danger" : "text-paper/80"}`}>{left}</span>
                <span className="text-paper/35"> / {finds.limit}</span>
                <br />
                finds left
              </Link>
            </Tooltip>
          )}
          {needsAccount ? (
            <Link
              to="/sign-up"
              state={{ from: "/upload" }}
              onClick={() => track("signup_prompted", { from: "upload" })}
              className={`${btn.primary} w-full sm:w-auto`}
            >
              Create a free account <ArrowRight size={16} />
            </Link>
          ) : outOfFinds ? (
            <Link to="/pricing" className={`${btn.primary} w-full sm:w-auto`}>
              <Sparkles size={15} /> Get more sample finds
            </Link>
          ) : (
            <motion.button
              {...(ready ? press : {})}
              type="button"
              disabled={!ready}
              onClick={analyze}
              className={`${btn.primary} w-full sm:w-auto`}
            >
              {decoding ? (
                <>
                  <AudioWaveform size={16} className="animate-pulse" />
                  Preparing…
                </>
              ) : (
                <>
                  Analyze track <ArrowRight size={16} />
                </>
              )}
            </motion.button>
          )}
        </div>
      </ActionBar>
    </>
  );
}
