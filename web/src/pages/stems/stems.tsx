import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, motion, useAnimationFrame, useMotionValue, useTransform, type MotionValue } from "motion/react";
import Slider from "@mui/material/Slider";
import Tooltip from "@mui/material/Tooltip";
import {
  Check,
  CircleAlert,
  Cpu,
  Download,
  FileAudio,
  Info,
  RotateCcw,
  Scissors,
  Split,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Eyebrow, IconFor, Num, PlayButton } from "../../components/ui";
import { btn } from "../../lib/styles";
import { alpha, formatBytes, formatTime, stemColor } from "../../lib/sonoscope";
import { ease, fadeUp, stagger } from "../../lib/motion";
import {
  STEM_KEYS,
  StemApiError,
  deleteSeparation,
  estimateSeconds,
  getSeparation,
  startSeparation,
  type StemJob,
  type StemKey,
} from "../../lib/stems-api";
import { useStemPlayer, type PlayerSource } from "../../lib/use-stem-player";
import { areaPath } from "../../lib/demo-waves";

const MAX_BYTES = 100 * 1024 * 1024;
const AUDIO_EXT = /\.(wav|mp3|aiff?|flac|m4a|aac|ogg)$/i;
const MIN_SECONDS = 10;
const MAX_SECONDS = 600;

const LENGTHS: { label: string; value: number | null }[] = [
  { label: "15 s", value: 15 },
  { label: "30 s", value: 30 },
  { label: "60 s", value: 60 },
  { label: "Full song", value: null },
];
const DEVICES = [
  { label: "Auto", value: "auto", hint: "GPU (CUDA) if the server has one, else CPU" },
  { label: "CPU", value: "cpu", hint: "Always use the CPU" },
];

const label = (k: StemKey) => k[0].toUpperCase() + k.slice(1);
const fade = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.15, ease },
};

type Phase = "idle" | "uploading" | "running" | "done" | "error";

/* ---------- Small pieces ---------- */

function Segmented<T extends string | number | null>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { label: string; value: T; hint?: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      className={`inline-flex flex-wrap gap-0.5 rounded-lg border border-white/10 bg-ink p-0.5 ${disabled ? "opacity-40" : ""}`}
    >
      {options.map((o) => {
        const on = o.value === value;
        const button = (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`h-7 rounded-md px-3 text-xs transition-colors ${on ? "bg-white/[.12] font-medium text-paper" : "text-paper/55 hover:text-paper"}`}
          >
            {o.label}
          </button>
        );
        return o.hint ? (
          <Tooltip key={String(o.value)} title={o.hint} describeChild>
            {button}
          </Tooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}

function Setting({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex shrink-0 items-center gap-2 text-sm text-paper/60">
        {icon}
        {title}
      </span>
      {children}
    </div>
  );
}

function Dropzone({ onFile, error }: { onFile: (f?: File) => void; error: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  return (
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
        onFile(e.dataTransfer.files[0]);
      }}
      onClick={() => input.current?.click()}
      className={`cursor-pointer rounded-lg border border-dashed px-4 py-8 text-center transition-colors ${drag ? "border-brand bg-brand/[.06]" : error ? "border-danger/50 bg-danger/[.04]" : "border-white/15 bg-ink hover:border-white/30"}`}
    >
      <input
        ref={input}
        type="file"
        accept="audio/*,.wav,.mp3,.aif,.aiff,.flac,.m4a,.aac,.ogg"
        className="sr-only"
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <span className="mx-auto grid size-11 place-items-center rounded-lg bg-white/[.06] text-paper/70">
        <Upload size={19} />
      </span>
      <p className="mt-3 text-sm font-medium text-paper/90">{drag ? "Drop to upload" : "Drop a song or click to browse"}</p>
      <p className="mt-1 text-xs text-paper/45">MP3, WAV, FLAC, M4A, AIFF · 10 s to 10 min</p>
    </div>
  );
}

function Progress({ job, startedAt, audioSeconds, uploading }: { job: StemJob | null; startedAt: number; audioSeconds: number; uploading: boolean }) {
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);
  const elapsed = (now - startedAt) / 1000;
  const estimate = estimateSeconds(audioSeconds);
  const pct = Math.min(95, (elapsed / estimate) * 100);
  const over = elapsed > estimate * 1.3;

  return (
    <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-paper/85">
          {uploading ? "Uploading…" : "Separating stems…"}{" "}
          <span className="font-normal text-paper/45">{job?.fileName}</span>
        </p>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[.07]">
          <motion.div
            className="h-full rounded-full bg-brand"
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.4, ease: "linear" }}
          />
        </div>
      </div>
      <p className="text-right text-xs text-paper/45">
        <Num value={Math.floor(elapsed)} suffix=" s" className="text-sm font-medium text-paper/85" />
        <span className="ml-1.5">{over ? "· taking longer than usual" : `of about ${Math.round(estimate)} s`}</span>
      </p>
    </div>
  );
}

const LANE_H = "h-14 xl:h-20 2xl:h-24";

/** One stem's waveform: dim overall, lit up to the playhead. Click to seek. */
function StemLane({
  peaks,
  color,
  head,
  onSeek,
}: {
  peaks: number[];
  color: string;
  head: MotionValue<number>;
  onSeek: (pct: number) => void;
}) {
  const d = useMemo(() => areaPath(peaks.map((p) => p / 100)), [peaks]);
  const played = useTransform(head, (v) => v * 10);
  const left = useTransform(head, (v) => `${v}%`);
  const clipId = useId();
  return (
    <div
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
      }}
      className={`relative ${LANE_H} cursor-pointer overflow-hidden rounded-md border`}
      style={{ background: alpha(color, 0.05), borderColor: alpha(color, 0.18) }}
    >
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
        <defs>
          <clipPath id={clipId}>
            <motion.rect x="0" y="0" height="100" width={played} />
          </clipPath>
        </defs>
        <path d={d} fill={color} opacity=".4" />
        <path d={d} fill={color} clipPath={`url(#${clipId})`} />
      </svg>
      <motion.span aria-hidden className="absolute inset-y-0 w-px bg-paper" style={{ left }} />
    </div>
  );
}

/** The mixer's shape before there is anything in it. */
function EmptyLanes({ working }: { working: boolean }) {
  return (
    <div className="divide-y divide-white/[.05]">
      {STEM_KEYS.map((k, i) => {
        const name = label(k);
        const c = stemColor[name];
        return (
          <div key={k} className="grid grid-cols-[8rem_1fr] items-center gap-4 px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2.5 text-sm text-paper/45">
              <span className="grid size-7 place-items-center rounded-md" style={{ background: alpha(c, 0.08), color: alpha(c, 0.7) }}>
                <IconFor stem={name} size={14} />
              </span>
              {name}
            </div>
            <div className={`relative ${LANE_H} overflow-hidden rounded-md border border-dashed border-white/[.08]`}>
              {working && (
                <motion.div
                  className="absolute inset-y-0 w-1/3"
                  style={{ background: `linear-gradient(90deg, transparent, ${alpha(c, 0.12)}, transparent)` }}
                  animate={{ left: ["-35%", "100%"] }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut", delay: i * 0.12 }}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- Mixer ---------- */

function Mixer({ job, file, onDiscard }: { job: StemJob; file: File | null; onDiscard: () => void }) {
  const sources = useMemo<PlayerSource[]>(() => {
    const list: PlayerSource[] = STEM_KEYS.map((k) => ({ key: k, data: job.stems![k] }));
    if (file) list.push({ key: "original", data: file });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id]);
  const player = useStemPlayer(sources);
  const { toggle } = player;
  const [mode, setMode] = useState<"stems" | "original">("stems");
  const [vol, setVol] = useState<Record<StemKey, number>>({ vocals: 80, drums: 80, bass: 80, guitar: 80, piano: 80, other: 80 });
  const [muted, setMuted] = useState<StemKey[]>([]);
  const [solo, setSolo] = useState<StemKey | null>(null);
  const audible = (k: StemKey) => (solo ? solo === k : !muted.includes(k));
  const hasOriginal = player.ready && player.tracks.some((t) => t.key === "original");
  const stemsFailed = player.failed.filter((k) => k !== "original");

  // Playhead as a percentage, read from the audio clock every frame.
  const head = useMotionValue(0);
  useAnimationFrame(() => {
    if (player.duration) head.set((player.position() / player.duration) * 100);
  });
  const timecode = useTransform(head, (v) => formatTime((v / 100) * player.duration));

  useEffect(() => {
    if (!player.ready) return;
    const gains: Record<string, number> = { original: mode === "original" ? 1 : 0 };
    for (const k of STEM_KEYS) gains[k] = mode === "stems" && audible(k) ? vol[k] / 100 : 0;
    player.setGains(gains);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player.ready, player.setGains, vol, muted, solo, mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.code === "Space" && !el.closest("input,button,[role=slider]")) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const base = job.fileName.replace(/\.[^.]+$/, "");
  const seekPct = (p: number) => player.seek((p / 100) * player.duration);

  return (
    <>
      <div className="surface overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-white/[.07] bg-ink-3/50 px-4 py-3">
          <PlayButton
            playing={player.isPlaying}
            onClick={player.toggle}
            disabled={!player.ready}
            label={player.isPlaying ? "Pause" : "Play"}
            size={36}
          />
          <p className="font-mono text-sm tabular-nums text-paper/90">
            <motion.span>{timecode}</motion.span>
            <span className="text-paper/40"> / {formatTime(player.duration)}</span>
          </p>
          <div className="hidden min-w-0 flex-1 md:block">
            <p className="truncate text-sm text-paper/80">{job.fileName}</p>
            <p className="text-xs text-paper/45">
              Separated in {job.runtimeSeconds?.toFixed(1)} s on {job.device}
              {job.clipSeconds ? ` · first ${job.clipSeconds} s` : ""}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {mode === "stems" && (solo || muted.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setSolo(null);
                  setMuted([]);
                }}
                className={`${btn.ghost} h-8 text-xs`}
              >
                Reset
              </button>
            )}
            {hasOriginal && (
              <Segmented
                value={mode}
                onChange={setMode}
                options={[
                  { label: "Stems", value: "stems", hint: "Hear your mix of the six stems" },
                  { label: "Original", value: "original", hint: "Compare with the song you uploaded" },
                ]}
              />
            )}
            <Tooltip title="Delete these stems and separate another song" describeChild>
              <button type="button" onClick={onDiscard} className={`${btn.secondary} h-8 px-3 text-xs`}>
                <Trash2 size={14} /> New song
              </button>
            </Tooltip>
          </div>
        </div>

        {!player.ready ? (
          <div className="px-5 py-8">
            <p className="text-sm text-paper/55">
              Loading stems… {player.loaded}/{player.total}
            </p>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/[.07]">
              <motion.div
                className="h-full rounded-full bg-brand"
                animate={{ width: `${(player.loaded / Math.max(1, player.total)) * 100}%` }}
                transition={{ duration: 0.2 }}
              />
            </div>
          </div>
        ) : (
          <div className="divide-y divide-white/[.05]">
            {stemsFailed.length > 0 && (
              <p role="alert" className="flex items-center gap-2 px-5 py-3 text-sm text-danger">
                <CircleAlert size={15} /> Couldn't load: {stemsFailed.join(", ")}
              </p>
            )}
            {STEM_KEYS.map((k) => {
              const track = player.tracks.find((t) => t.key === k);
              if (!track) return null;
              const name = label(k);
              const c = stemColor[name];
              const on = mode === "stems" && audible(k);
              const isMuted = muted.includes(k);
              return (
                <div
                  key={k}
                  className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[8rem_1fr_8rem_auto] sm:px-5"
                >
                  <div className={`flex items-center gap-2.5 transition-opacity ${on ? "" : "opacity-40"}`}>
                    <span
                      className="grid size-7 shrink-0 place-items-center rounded-md"
                      style={{ background: alpha(c, 0.12), color: c }}
                    >
                      <IconFor stem={name} size={14} />
                    </span>
                    <span className="text-sm text-paper/85">{name}</span>
                    {k === "piano" && (
                      <Tooltip title="The piano stem is the model's weakest. Expect bleed from guitar, keys or synths, or near silence.">
                        <span className="inline-flex cursor-help text-paper/40 hover:text-paper/70">
                          <Info size={13} />
                        </span>
                      </Tooltip>
                    )}
                  </div>

                  <div
                    className={`col-span-2 row-start-2 min-w-0 transition-opacity sm:col-span-1 sm:row-start-auto ${on ? "" : "opacity-35"}`}
                  >
                    <StemLane peaks={track.peaks} color={c} head={head} onSeek={seekPct} />
                  </div>

                  <Slider
                    aria-label={`${name} volume`}
                    value={vol[k]}
                    disabled={!on}
                    valueLabelDisplay="auto"
                    onChange={(_, v) => setVol((cur) => ({ ...cur, [k]: v as number }))}
                    style={{ "--slider-fill": c } as CSSProperties}
                    className="hidden min-w-0 sm:block"
                  />

                  <div className="flex items-center justify-end gap-0.5">
                    <Tooltip title={isMuted ? "Unmute" : "Mute"}>
                      <button
                        type="button"
                        disabled={mode !== "stems"}
                        aria-label={`${isMuted ? "Unmute" : "Mute"} ${name}`}
                        aria-pressed={isMuted}
                        onClick={() => setMuted((m) => (m.includes(k) ? m.filter((x) => x !== k) : [...m, k]))}
                        className={`${btn.iconBase} ${isMuted ? "bg-danger/15 text-danger" : "text-paper/50 hover:bg-white/[.07] hover:text-paper"}`}
                      >
                        {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                      </button>
                    </Tooltip>
                    <Tooltip title={solo === k ? "Unsolo" : "Solo"}>
                      <button
                        type="button"
                        disabled={mode !== "stems"}
                        aria-label={`Solo ${name}`}
                        aria-pressed={solo === k}
                        onClick={() => setSolo((x) => (x === k ? null : k))}
                        className={`${btn.iconBase} text-[11px] font-semibold ${solo === k ? "bg-paper text-on-accent" : "text-paper/50 hover:bg-white/[.07] hover:text-paper"}`}
                      >
                        S
                      </button>
                    </Tooltip>
                    <Tooltip title={`Download ${name}.wav`}>
                      <a
                        href={job.stems![k]}
                        download={`${base} - ${name}.wav`}
                        aria-label={`Download ${name}`}
                        className={btn.icon}
                      >
                        <Download size={14} />
                      </a>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>


    </>
  );
}

/* ---------- Page ---------- */

export default function StemsPage() {
  const [file, setFile] = useState<File | null>(null);
  const [fileSeconds, setFileSeconds] = useState(0);
  const [clip, setClip] = useState<number | null>(30);
  const [device, setDevice] = useState("auto");
  const [phase, setPhase] = useState<Phase>("idle");
  const [job, setJob] = useState<StemJob | null>(null);
  const [error, setError] = useState<{ type: string; message: string } | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const jobId = useRef<string | null>(null);

  // User audio shouldn't outlive the session: drop the server copy on leave.
  useEffect(() => {
    const drop = () => {
      if (jobId.current) void deleteSeparation(jobId.current);
      jobId.current = null;
    };
    window.addEventListener("pagehide", drop);
    return () => {
      window.removeEventListener("pagehide", drop);
      drop();
    };
  }, []);

  // Poll the running job.
  useEffect(() => {
    if (phase !== "running" || !job) return;
    const t = setInterval(async () => {
      try {
        const next = await getSeparation(job.id);
        if (next.status === "done") {
          setJob(next);
          setPhase("done");
        } else if (next.status === "error") {
          setError(next.error ?? { type: "Error", message: "Separation failed" });
          setPhase("error");
          jobId.current = null;
          void deleteSeparation(next.id);
        }
      } catch (e) {
        setError({ type: e instanceof StemApiError ? e.type : "Error", message: (e as Error).message });
        setPhase("error");
      }
    }, 1000);
    return () => clearInterval(t);
  }, [phase, job]);

  const discardJob = () => {
    if (jobId.current) void deleteSeparation(jobId.current);
    jobId.current = null;
    setJob(null);
  };

  const selectFile = (f?: File) => {
    if (!f) return;
    setError(null);
    if (!f.type.startsWith("audio/") && !AUDIO_EXT.test(f.name))
      return setError({ type: "UnsupportedAudio", message: `"${f.name}" isn't an audio file. Try MP3, WAV, FLAC, M4A or AIFF.` });
    if (f.size > MAX_BYTES)
      return setError({ type: "TooLarge", message: `That file is ${formatBytes(f.size)}. The limit is 100 MB.` });
    discardJob();
    setPhase("idle");
    setFile(f);
    setFileSeconds(0);
    // Duration from metadata only; the server does the real validation.
    const url = URL.createObjectURL(f);
    const a = new Audio();
    a.preload = "metadata";
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration)) setFileSeconds(a.duration);
      URL.revokeObjectURL(url);
    };
    a.onerror = () => URL.revokeObjectURL(url);
    a.src = url;
  };

  const clear = () => {
    discardJob();
    setFile(null);
    setFileSeconds(0);
    setError(null);
    setPhase("idle");
  };

  const effectiveSeconds = fileSeconds ? (clip ? Math.min(clip, fileSeconds) : fileSeconds) : clip ?? 180;
  const lengthProblem =
    fileSeconds && effectiveSeconds < MIN_SECONDS
      ? `This song is only ${fileSeconds.toFixed(1)} s. Stems need at least ${MIN_SECONDS} s.`
      : fileSeconds && effectiveSeconds > MAX_SECONDS
        ? `Full songs over 10 minutes aren't supported. Pick a clip length instead.`
        : null;

  const separate = async () => {
    if (!file) return;
    setError(null);
    setPhase("uploading");
    setStartedAt(Date.now());
    try {
      const started = await startSeparation(file, { clipSeconds: clip, device });
      jobId.current = started.id;
      setJob(started);
      setPhase("running");
    } catch (e) {
      setError({ type: e instanceof StemApiError ? e.type : "Error", message: (e as Error).message });
      setPhase("error");
    }
  };

  const cancel = () => {
    discardJob();
    setPhase("idle");
  };

  const busy = phase === "uploading" || phase === "running";
  const canStart = !!file && !busy && phase !== "done" && !lengthProblem;

  const settingsLocked = busy || phase === "done";

  return (
    <section className="container-app grid gap-8 py-10 lg:grid-cols-[22rem_1fr] lg:gap-10 xl:grid-cols-[24rem_1fr]">
      {/* Left: steps */}
      <motion.aside variants={stagger(0.05)} className="lg:sticky lg:top-24 lg:self-start">
        <motion.div variants={fadeUp}>
          <Eyebrow>Stem Separator</Eyebrow>
          <h1 className="mt-3 text-3xl font-semibold tracking-[-.025em]">Split a song into stems</h1>
          <p className="mt-3 text-sm leading-6 text-paper/55">
            Separate vocals, drums, bass, guitar, piano and everything else, then solo, mute and balance them.
          </p>
        </motion.div>

        <motion.div variants={fadeUp} className="surface mt-7 rounded-2xl">
          <div className="border-b border-white/[.07] p-4">
            <p className="mb-3 flex items-center gap-2 text-sm font-medium">
              <StepDot n={1} done={!!file} /> Song
            </p>
            <AnimatePresence mode="wait" initial={false}>
              {file ? (
                <motion.div key="file" {...fade} className="flex items-center gap-3 rounded-lg bg-ink p-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-md bg-white/[.06] text-paper/70">
                    <FileAudio size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-paper/90">{file.name}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-paper/45">
                      <span className="uppercase">{file.name.split(".").pop()}</span>
                      <span>·</span>
                      <span>{formatBytes(file.size)}</span>
                      {fileSeconds > 0 && (
                        <>
                          <span>·</span>
                          <span>{formatTime(fileSeconds)}</span>
                        </>
                      )}
                    </p>
                  </div>
                  {!busy && (
                    <Tooltip title="Remove">
                      <button type="button" onClick={clear} aria-label="Remove file" className={btn.icon}>
                        <X size={15} />
                      </button>
                    </Tooltip>
                  )}
                </motion.div>
              ) : (
                <motion.div key="drop" {...fade}>
                  <Dropzone onFile={selectFile} error={!!error} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="space-y-3 border-b border-white/[.07] p-4">
            <p className="flex items-center gap-2 text-sm font-medium">
              <StepDot n={2} done={!!file} /> Settings
            </p>
            <Setting icon={<Scissors size={14} />} title="Length">
              <Segmented options={LENGTHS} value={clip} onChange={setClip} disabled={settingsLocked} />
            </Setting>
            <Setting icon={<Cpu size={14} />} title="Device">
              <Segmented options={DEVICES} value={device} onChange={setDevice} disabled={settingsLocked} />
            </Setting>
          </div>

          <div className="p-4">
            {busy ? (
              <button type="button" onClick={cancel} className={`${btn.secondary} w-full`}>
                <X size={16} /> Cancel
              </button>
            ) : phase === "done" ? (
              <button type="button" onClick={clear} className={`${btn.secondary} w-full`}>
                <Trash2 size={15} /> Separate another song
              </button>
            ) : (
              <button type="button" disabled={!canStart} onClick={separate} className={`${btn.primary} w-full`}>
                {phase === "error" ? <RotateCcw size={16} /> : <Split size={16} />}
                {phase === "error" ? "Try again" : "Separate stems"}
              </button>
            )}
            <p className="mt-3 text-center text-xs text-paper/40">
              {clip && file ? `First ${Math.round(effectiveSeconds)} s` : file ? "Full song" : "Demucs htdemucs_6s"} · about{" "}
              {Math.round(estimateSeconds(effectiveSeconds))} s
            </p>
          </div>
        </motion.div>

        <AnimatePresence>
          {(error || lengthProblem) && (
            <motion.p
              role="alert"
              initial={{ opacity: 0, height: 0, marginTop: 0 }}
              animate={{ opacity: 1, height: "auto", marginTop: 12 }}
              exit={{ opacity: 0, height: 0, marginTop: 0 }}
              transition={{ duration: 0.15 }}
              className="flex items-start gap-2 overflow-hidden text-sm text-danger"
            >
              <CircleAlert size={15} className="mt-0.5 shrink-0" />
              <span>
                {error ? (
                  <>
                    {error.message} <span className="text-xs opacity-60">({error.type})</span>
                  </>
                ) : (
                  lengthProblem
                )}
              </span>
            </motion.p>
          )}
        </AnimatePresence>

        <motion.p variants={fadeUp} className="mt-5 flex items-start gap-2 text-xs leading-5 text-paper/40">
          <Info size={13} className="mt-0.5 shrink-0" />
          Stems are 16-bit WAVs at the song's sample rate, deleted from the server when you leave this page or after
          an hour. The piano stem is the model's least reliable.
        </motion.p>
      </motion.aside>

      {/* Right: workspace */}
      <motion.div variants={fadeUp} className="min-w-0">
        <AnimatePresence mode="wait" initial={false}>
          {phase === "done" && job?.stems ? (
            <motion.div key="mixer" {...fade}>
              <Mixer key={job.id} job={job} file={file} onDiscard={clear} />
            </motion.div>
          ) : (
            <motion.div key="empty" {...fade} className="surface overflow-hidden rounded-2xl">
              <div className="flex items-center gap-3 border-b border-white/[.07] bg-ink-3/50 px-4 py-3">
                {busy ? (
                  <Progress job={job} startedAt={startedAt} audioSeconds={effectiveSeconds} uploading={phase === "uploading"} />
                ) : (
                  <>
                    <span className="grid size-9 place-items-center rounded-full bg-white/[.06] text-paper/40">
                      <Split size={15} />
                    </span>
                    <div>
                      <p className="text-sm font-medium text-paper/80">
                        {file ? "Ready to separate" : "Your stems will appear here"}
                      </p>
                      <p className="text-xs text-paper/45">
                        {file
                          ? "Press Separate stems to split the song into six tracks."
                          : "Add a song on the left to get started."}
                      </p>
                    </div>
                  </>
                )}
              </div>
              <EmptyLanes working={busy} />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </section>
  );
}

function StepDot({ n, done }: { n: number; done: boolean }) {
  return (
    <span
      className={`grid size-5 place-items-center rounded-full text-[11px] ${done ? "bg-paper text-on-accent" : "border border-white/20 text-paper/55"}`}
    >
      {done ? <Check size={11} strokeWidth={3} /> : n}
    </span>
  );
}
