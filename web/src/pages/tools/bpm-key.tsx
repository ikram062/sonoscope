import { useRef, useState, type DragEvent } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, AudioWaveform, CircleAlert, FileAudio, Gauge, KeyRound, Upload } from "lucide-react";
import { Footer } from "../../components/shell";
import { Eyebrow, Serif } from "../../components/ui";
import { btn } from "../../lib/styles";
import { fadeUp, stagger } from "../../lib/motion";
import { formatBytes } from "../../lib/sonoscope";
import { bpmKeyExcerpt, findBpmKey, type BpmKey } from "../../lib/song-api";
import { useAuth } from "../../lib/auth-context";
import { track } from "../../lib/analytics";
import { askUploadConsent } from "../../lib/upload-consent";

/**
 * Free BPM and key finder: open to everyone, no account. Tempo and key from the mix
 * (stems/bpm_key.py), in seconds. It brings people in; the sample finder is the next step.
 */

const MAX_BYTES = 100 * 1024 * 1024;

type Status =
  | { step: "idle" }
  | { step: "working"; file: File; phase: "reading" | "listening" }
  | { step: "done"; file: File; result: BpmKey }
  | { step: "error"; file?: File; message: string };

const FAQ: [string, string][] = [
  [
    "How does it find the tempo?",
    "It measures how strongly the song's attacks repeat at every tempo from 60 to 180 BPM, keeps the one the bar structure backs up (kicks and snares, not hi-hats), then tracks every beat through the song to pin it to a tenth of a BPM.",
  ],
  [
    "And the key?",
    "The drums are filtered out, the notes that remain are folded into one octave, and that profile is compared with every major and minor key. The runner-up is shown too: it is often the relative key, which shares the same notes.",
  ],
  [
    "What's the Camelot number?",
    "DJs' shorthand for keys that mix well: neighbours on the wheel (8A, 7A, 9A, 8B) blend without clashing.",
  ],
  [
    "Is my song kept?",
    "No. Your browser sends a mono excerpt of up to four minutes, the server measures it and deletes it straight away.",
  ],
];

export default function BpmKeyPage() {
  const [status, setStatus] = useState<Status>({ step: "idle" });
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const signedIn = useAuth().status === "signed-in";

  const run = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("audio/") && !/\.(wav|mp3|aiff?|flac|m4a|ogg)$/i.test(file.name))
      return setStatus({ step: "error", file, message: "That doesn't look like an audio file." });
    if (file.size > MAX_BYTES)
      return setStatus({ step: "error", file, message: `That file is ${formatBytes(file.size)}. The limit is 100 MB.` });
    if (!(await askUploadConsent())) return;
    setStatus({ step: "working", file, phase: "reading" });
    try {
      const ctx = new AudioContext();
      let audio: AudioBuffer;
      try {
        audio = await ctx.decodeAudioData(await file.arrayBuffer());
      } catch {
        throw new Error("Your browser couldn't read that file. Try a WAV or MP3.");
      } finally {
        void ctx.close();
      }
      if (audio.duration < 5) throw new Error("Send at least 5 seconds of music.");
      setStatus({ step: "working", file, phase: "listening" });
      const result = await findBpmKey(await bpmKeyExcerpt(audio));
      setStatus({ step: "done", file, result });
      track("bpm_key_used", { bpm: result.bpm, key: result.key, seconds: Math.round(audio.duration) });
    } catch (e) {
      setStatus({ step: "error", file, message: (e as Error).message });
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void run(e.dataTransfer.files?.[0]);
  };

  const busy = status.step === "working";

  return (
    <>
      <section className="container-page pb-20 pt-12 sm:pt-16">
        <motion.div variants={stagger(0.06)} className="mx-auto max-w-2xl text-center">
          <motion.div variants={fadeUp} className="flex justify-center">
            <Eyebrow>Free tool</Eyebrow>
          </motion.div>
          <motion.h1
            variants={fadeUp}
            className="mt-4 text-4xl font-medium leading-[1.05] tracking-[-.045em] sm:text-6xl"
          >
            BPM and key, <Serif>in seconds.</Serif>
          </motion.h1>
          <motion.p variants={fadeUp} className="mx-auto mt-5 max-w-xl text-paper/55">
            Drop a song to get its tempo, key and Camelot number. Free, no account, nothing kept.
          </motion.p>
        </motion.div>

        <motion.div variants={fadeUp} className="mx-auto mt-10 max-w-2xl">
          <input
            ref={input}
            type="file"
            accept="audio/*,.wav,.mp3,.aif,.aiff,.flac,.m4a"
            className="sr-only"
            onChange={(e) => {
              void run(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
            className={`glass flex w-full flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-12 text-center transition-colors ${over ? "border-mint/60 bg-mint/[.05]" : "border-white/[.12] hover:border-white/25"} disabled:cursor-wait`}
          >
            <span className="grid size-11 place-items-center rounded-full bg-white/[.05] text-paper/70">
              {busy ? <AudioWaveform size={19} className="animate-pulse text-mint" /> : <Upload size={19} />}
            </span>
            {busy ? (
              <span className="text-paper/80">
                {status.phase === "reading" ? "Reading the file…" : "Listening for the beat and the key…"}
              </span>
            ) : (
              <>
                <span className="text-paper/85">Drop a song here, or click to choose one</span>
                <span className="text-xs text-paper/40">WAV, MP3, AIFF, FLAC or M4A, up to 100 MB</span>
              </>
            )}
            {status.step !== "idle" && status.file && (
              <span className="mt-1 inline-flex max-w-full items-center gap-1.5 truncate text-xs text-paper/45">
                <FileAudio size={13} className="shrink-0" />
                <span className="truncate">{status.file.name}</span>
              </span>
            )}
          </button>

          <AnimatePresence mode="wait">
            {status.step === "done" && (
              <motion.div
                key="result"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mt-6"
              >
                <Result result={status.result} />
                <div className="glass mt-6 flex flex-col items-center gap-4 rounded-2xl px-6 py-6 text-center sm:flex-row sm:text-left">
                  <p className="flex-1 text-sm leading-6 text-paper/60">
                    <span className="text-paper/85">Want the loop, not just the numbers?</span> Sonoscope splits the
                    song into six stems and its AI picks the best loop to sample.{" "}
                    {!signedIn && "Your first one is free."}
                  </p>
                  <Link to="/upload" className={`${btn.primary} shrink-0`}>
                    Find a loop <ArrowRight size={16} />
                  </Link>
                </div>
              </motion.div>
            )}
            {status.step === "error" && (
              <motion.p
                key="error"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="mt-5 flex items-center justify-center gap-2 text-sm text-danger"
              >
                <CircleAlert size={15} /> {status.message}
              </motion.p>
            )}
          </AnimatePresence>
        </motion.div>

        <motion.div variants={stagger(0.05)} className="mx-auto mt-24 max-w-3xl">
          <motion.h2 variants={fadeUp} className="text-2xl font-medium tracking-[-.03em]">
            How it works
          </motion.h2>
          <div className="mt-6 grid gap-x-10 gap-y-7 sm:grid-cols-2">
            {FAQ.map(([q, a]) => (
              <motion.div key={q} variants={fadeUp}>
                <h3 className="text-paper/85">{q}</h3>
                <p className="mt-2 text-sm leading-6 text-paper/50">{a}</p>
              </motion.div>
            ))}
          </div>
        </motion.div>
      </section>
      <Footer />
    </>
  );
}

function Result({ result }: { result: BpmKey }) {
  const sure = result.keyConfidence >= 0.5;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="glass rounded-2xl p-6">
        <p className="label-mono flex items-center gap-1.5">
          <Gauge size={13} /> Tempo
        </p>
        {result.bpm ? (
          <>
            <p className="mt-3 font-mono text-5xl tracking-tight text-paper">
              {Number.isInteger(result.bpm) ? result.bpm : result.bpm.toFixed(1)}
              <span className="ml-2 text-lg text-paper/40">BPM</span>
            </p>
            <p className="mt-3 text-xs text-paper/45">
              {[result.half && `Half time ${result.half}`, result.double && `double ${result.double}`]
                .filter(Boolean)
                .join(" · ")}
              {result.clarity < 0.2 && " · a loose pulse: check it by ear"}
            </p>
          </>
        ) : (
          <p className="mt-3 text-paper/60">No steady beat found.</p>
        )}
      </div>
      <div className="glass rounded-2xl p-6">
        <p className="label-mono flex items-center gap-1.5">
          <KeyRound size={13} /> Key
        </p>
        {result.key ? (
          <>
            <p className="mt-3 text-4xl font-medium tracking-[-.03em] text-paper">
              {result.key}
              {result.camelot && <span className="ml-3 font-mono text-lg text-mint">{result.camelot}</span>}
            </p>
            <p className="mt-3 text-xs text-paper/45">
              {sure ? "Clear" : "Close call"}
              {result.altKey && `: else ${result.altKey}`}
            </p>
          </>
        ) : (
          <p className="mt-3 text-paper/60">No clear key: it may be mostly drums.</p>
        )}
      </div>
    </div>
  );
}
