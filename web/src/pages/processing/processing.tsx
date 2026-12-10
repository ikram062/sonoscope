import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useSpring, useTransform } from "motion/react";
import { ArrowLeft, ArrowRight, Check, CircleAlert, FileAudio, LoaderCircle, Sparkles } from "lucide-react";
import { AnalysisVisual } from "../../components/analysis-visual";
import { Eyebrow, Serif } from "../../components/ui";
import { btn } from "../../lib/styles";
import { alpha, demoWave, formatTime, genreColor, palette } from "../../lib/sonoscope";
import { fadeUp, stagger } from "../../lib/motion";
import {
  deleteAnalysis,
  estimateAnalysisSeconds,
  getAnalysis,
  startAnalysis,
  type AnalyzeJob,
} from "../../lib/analyze-api";
import { StemApiError } from "../../lib/stems-api";
import { refreshBilling } from "../../lib/billing-api";
import { session } from "../../lib/api";
import { track } from "../../lib/analytics";
import { markTrialUsed } from "../../lib/trial";

export type AnalysisState = {
  genre?: string;
  fileName?: string;
  duration?: number;
  bars?: number[] | null;
  /** The uploaded song. History state can hold a File, so it survives this navigation. */
  file?: File;
  /** "Artist - Title" when the song was picked in the search: the result page looks it up by that. */
  songQuery?: string;
};

const PLACEHOLDER_WAVE = demoWave(7, 120);

// One upload per visit to this page. React's dev mode mounts effects twice, so
// without this the song would be uploaded twice (and the second rejected as busy).
const started = new Map<string, Promise<AnalyzeJob>>();

const STAGE_INDEX: Record<string, number> = { queued: 0, separating: 0, beats: 1, scoring: 2, matching: 2, deciding: 3, done: 4 };

export default function ProcessingPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const rawState = location.state as AnalysisState | null;
  const state = useMemo(() => rawState ?? {}, [rawState]);
  const genre = state.genre ?? "Hip-Hop";
  const [job, setJob] = useState<AnalyzeJob | null>(null);
  const [error, setError] = useState<{ type: string; message: string } | null>(
    state.file ? null : { type: "NoTrack", message: "There's no track to analyze. Choose one on the upload page." },
  );
  const [now, setNow] = useState(() => Date.now());
  const [startedAt] = useState(() => Date.now());
  // When the AI step began: it can take up to ~2 min, so the bar keeps creeping meanwhile.
  const [decidingSince, setDecidingSince] = useState<number | null>(null);
  const jobId = useRef<string | null>(null);

  // Start the analysis once, then poll it every second.
  useEffect(() => {
    if (!state.file) return;
    let alive = true;
    let poll: ReturnType<typeof setInterval> | undefined;
    let promise = started.get(location.key);
    if (!promise) {
      // First time for this navigation (effects can run twice): start it, and count it once.
      promise = startAnalysis(state.file, genre);
      started.set(location.key, promise);
      track("analysis_started", { genre, signedIn: !!session.get(), seconds: Math.round(state.duration ?? 0) });
      promise.then(
        (j) => {
          if (!j.trial) return;
          markTrialUsed();
          track("trial_started", { genre });
        },
        (e: unknown) => {
          const type = e instanceof StemApiError ? e.type : "Error";
          if (type === "SignUpRequired") markTrialUsed();
          track(type === "SignUpRequired" || type === "TrialsBusy" ? "trial_blocked" : "analysis_failed", { type });
        },
      );
    }
    const fail = (e: unknown) => {
      if (!alive) return;
      setError({ type: e instanceof StemApiError ? e.type : "Error", message: (e as Error).message });
    };
    promise
      .then((first) => {
        if (!alive) return;
        jobId.current = first.id;
        setJob(first);
        poll = setInterval(async () => {
          try {
            const next = await getAnalysis(first.id);
            if (!alive) return;
            setJob(next);
            if (next.status !== "running") clearInterval(poll);
            if (next.status === "error") {
              setError(next.error ?? { type: "Error", message: "Analysis failed" });
              track("analysis_failed", { type: next.error?.type ?? "Error", stage: next.stage });
            }
          } catch (e) {
            clearInterval(poll);
            fail(e);
          }
        }, 1000);
      })
      .catch(fail);
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => {
      alive = false;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [state.file, state.duration, genre, location.key]);

  const stages = [
    { label: "Separating stems", detail: "Vocals, drums, bass, guitar, piano, other" },
    { label: "Mapping repetition", detail: "Tempo, bars and the sections that recur" },
    { label: "Measuring loops", detail: "Every 4- and 8-bar section: stems, groove, seams" },
    { label: `AI picking a ${genre} loop`, detail: "A loopable section to build on, and its mix · up to 2 min" },
  ];

  // Separation is ~95% of the work, so it gets most of the bar, paced by an
  // estimate from the song's length. The analysis stages fill the rest.
  const stageIndex = STAGE_INDEX[job?.stage ?? "queued"] ?? 0;
  const estimate = estimateAnalysisSeconds(state.duration || 180);
  const elapsed = (now - startedAt) / 1000;
  if (job?.stage === "deciding" && decidingSince === null) setDecidingSince(now);
  const deciding = decidingSince === null ? 0 : (now - decidingSince) / 1000;
  const p =
    job?.status === "done"
      ? 100
      : stageIndex === 0
        ? 2 + 78 * Math.min(1, elapsed / estimate)
        : stageIndex === 3
          ? 90 + 9 * (1 - Math.exp(-deciding / 45)) // eases toward 99% over the AI step's ~2 min
          : ([0, 82, 86][stageIndex] ?? 96);

  // Drives the scan across the waveform without re-renders.
  const smooth = useSpring(2, { stiffness: 60, damping: 20 });
  useEffect(() => smooth.set(p), [p, smooth]);
  // Separation fills the bar up to 80%: the scan crosses the whole song in that time.
  const scan = useTransform(smooth, (v) => Math.min(100, (v / 80) * 100));
  // The counter ticks every second or so: plain digits off the spring, a rolling
  // digit would always be caught mid-roll.
  const percent = useTransform(smooth, (v) => String(Math.min(100, Math.floor(v))));
  const separation = stageIndex === 0 ? Math.min(1, elapsed / estimate) : 1;
  const r = job?.result;
  const pick: [number, number] | null = r ? [(r.best.start / r.duration) * 100, (r.best.end / r.duration) * 100] : null;

  const done = job?.status === "done";
  // The finished analysis counts against the plan: show the new count everywhere.
  useEffect(() => {
    if (!done) return;
    void refreshBilling();
    track("analysis_completed", {
      genre,
      seconds: Math.round((Date.now() - startedAt) / 1000),
      decidedBy: job?.result?.decided_by?.kind ?? null,
    });
    // Once per finished analysis.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  useEffect(() => {
    if (!done || !job) return;
    const t = setTimeout(
      () => navigate(`/result/${job.id}`, { replace: true, state: { ...state, file: undefined } }),
      1100,
    );
    return () => clearTimeout(t);
  }, [done, job, navigate, state]);

  const current = Math.min(stageIndex, stages.length - 1);
  const accent = genreColor[genre] ?? palette.mint;
  const cancel = () => {
    if (jobId.current) void deleteAnalysis(jobId.current);
    navigate("/upload");
  };

  if (error && (error.type === "SignUpRequired" || error.type === "TrialsBusy")) {
    return (
      <section className="container-page flex min-h-[calc(100vh-4rem)] flex-col justify-center py-12">
        <motion.div variants={fadeUp} className="glass mx-auto w-full max-w-lg rounded-2xl p-8 text-center">
          <span className="mx-auto grid size-11 place-items-center rounded-full border border-mint/30 bg-mint/10 text-mint">
            <Sparkles size={19} />
          </span>
          <h1 className="mt-5 text-2xl font-medium tracking-[-.03em]">
            {error.type === "SignUpRequired" ? (
              <>
                Keep <Serif>digging.</Serif>
              </>
            ) : (
              "Free analyses are busy"
            )}
          </h1>
          <p className="mt-3 text-sm leading-6 text-paper/55">
            {error.message} The Free plan finds loops in a few songs every month, no card needed.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link
              to="/sign-up"
              state={{ from: "/upload" }}
              onClick={() => track("signup_prompted", { from: "trial" })}
              className={btn.primary}
            >
              Create a free account <ArrowRight size={16} />
            </Link>
            <Link to="/sign-in" state={{ from: "/upload" }} className={btn.secondary}>
              Sign in
            </Link>
          </div>
        </motion.div>
      </section>
    );
  }

  if (error && (error.type === "LimitReached" || error.type === "PlanRequired")) {
    return (
      <section className="container-page flex min-h-[calc(100vh-4rem)] flex-col justify-center py-12">
        <motion.div variants={fadeUp} className="glass mx-auto w-full max-w-lg rounded-2xl p-8 text-center">
          <span className="mx-auto grid size-11 place-items-center rounded-full border border-orchid/30 bg-orchid/10 text-orchid">
            <Sparkles size={19} />
          </span>
          <h1 className="mt-5 text-2xl font-medium tracking-[-.03em]">
            {error.type === "LimitReached" ? (
              <>
                That's this month's <Serif>sample finds.</Serif>
              </>
            ) : (
              "That's a paid feature"
            )}
          </h1>
          <p className="mt-3 text-sm leading-6 text-paper/55">{error.message}</p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link to="/pricing" className={btn.primary}>
              See plans <ArrowRight size={16} />
            </Link>
            <Link to="/upload" className={btn.secondary}>
              Back to upload
            </Link>
          </div>
        </motion.div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="container-page flex min-h-[calc(100vh-4rem)] flex-col justify-center py-12">
        <motion.div variants={fadeUp} className="glass mx-auto w-full max-w-lg rounded-2xl p-8 text-center">
          <span className="mx-auto grid size-11 place-items-center rounded-full border border-danger/30 bg-danger/10 text-danger">
            <CircleAlert size={20} />
          </span>
          <h1 className="mt-5 text-2xl font-medium tracking-[-.03em]">
            {error.type === "NoTrack" ? "Nothing to analyze" : "The analysis didn't finish"}
          </h1>
          <p className="mt-3 text-sm leading-6 text-paper/55">
            {error.type === "TrackTooShortError"
              ? "This file is too short to find a loop in: Sonoscope picks 4 or 8 bars out of a longer stretch of music, so it needs at least 5 or 6 full bars. An exported loop is too short. Add the song itself, or a part of it longer than 30 seconds."
              : error.message}
          </p>
          {error.type !== "NoTrack" && <p className="mt-1 font-mono text-[11px] text-paper/30">{error.type}</p>}
          <Link to="/upload" className={`${btn.primary} mt-7`}>
            <ArrowLeft size={16} /> Back to upload
          </Link>
        </motion.div>
      </section>
    );
  }

  return (
    <section className="container-page flex min-h-[calc(100vh-4rem)] flex-col justify-center py-12">
      <motion.div variants={stagger(0.08)} className="mx-auto w-full max-w-2xl">
        <motion.div variants={fadeUp}>
          <Eyebrow>{done ? "Analysis complete" : "Analyzing"}</Eyebrow>
        </motion.div>
        <motion.h1 variants={fadeUp} className="mt-4 text-4xl font-medium tracking-[-.035em] sm:text-5xl">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={String(done)}
              className="inline-block"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              {done ? (
                <>
                  Your loop is <Serif>ready.</Serif>
                </>
              ) : (
                <>
                  Finding the <Serif>pocket.</Serif>
                </>
              )}
            </motion.span>
          </AnimatePresence>
        </motion.h1>
        <motion.p variants={fadeUp} className="mt-3 text-paper/50">
          Separating the stems takes most of the time, about {Math.max(1, Math.round(estimate / 60))} min for this
          track. You can leave this tab open.
        </motion.p>

        <motion.div variants={fadeUp} className="glass mt-10 rounded-2xl">
          {/* Track */}
          <div className="flex items-center gap-3 border-b border-white/[.06] px-5 py-4">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-lg"
              style={{ background: alpha(accent, 0.14), color: accent }}
            >
              <FileAudio size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-paper/90">{state.fileName ?? "Your track"}</p>
              <p className="mt-0.5 text-xs text-paper/45">
                {genre}
                {state.duration ? ` · ${formatTime(state.duration)}` : ""}
              </p>
            </div>
            <span className="text-2xl font-medium leading-none tracking-[-.03em] text-paper/90">
              <motion.span className="font-mono tabular-nums">{percent}</motion.span>
              <span className="ml-0.5 font-mono text-base text-paper/40">%</span>
            </span>
          </div>

          <div className="px-5 pb-5 pt-4">
            <AnalysisVisual
              bars={state.bars ?? PLACEHOLDER_WAVE}
              stage={done ? 4 : stageIndex}
              separation={separation}
              scan={scan}
              pick={pick}
            />
            <div
              role="progressbar"
              aria-label="Analysis progress"
              aria-valuenow={Math.floor(p)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="sr-only"
            />
          </div>

          {/* Stages */}
          <ol className="divide-y divide-white/[.06] border-t border-white/[.06]">
            {stages.map((s, i) => {
              const isDone = i < current || done;
              const active = i === current && !done;
              return (
                <li key={s.label} className="flex items-center gap-3.5 px-5 py-3.5">
                  <span
                    className={`grid size-6 shrink-0 place-items-center rounded-full border transition-colors ${isDone ? "border-mint/40 bg-mint/10 text-mint" : active ? "border-white/20 text-paper/80" : "border-white/[.1] text-paper/25"}`}
                  >
                    {isDone ? (
                      <Check size={13} strokeWidth={2.5} />
                    ) : active ? (
                      <LoaderCircle size={13} className="animate-spin" />
                    ) : (
                      <span className="size-1 rounded-full bg-current" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm transition-colors ${isDone || active ? "text-paper/90" : "text-paper/40"}`}>
                      {s.label}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-paper/35">{s.detail}</p>
                  </div>
                  <span className="hidden font-mono text-[11px] text-paper/30 sm:block">
                    {isDone ? "Done" : active ? (i === 0 ? `${Math.floor(elapsed)} s` : "In progress") : "Queued"}
                  </span>
                </li>
              );
            })}
          </ol>
        </motion.div>

        <motion.div variants={fadeUp} className="mt-5 flex items-center justify-between gap-4">
          <p className="truncate text-xs text-paper/35">
            {done ? "Opening your loop…" : (job?.stageLabel ?? "Uploading your track…")}
          </p>
          <button type="button" onClick={cancel} className={btn.ghost}>
            Cancel
          </button>
        </motion.div>
      </motion.div>
    </section>
  );
}
