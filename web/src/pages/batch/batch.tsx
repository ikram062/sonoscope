import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import Tooltip from "@mui/material/Tooltip";
import {
  ArrowRight,
  CircleAlert,
  Download,
  FileAudio,
  FolderDown,
  GripVertical,
  Layers,
  LoaderCircle,
  Lock,
  Play,
  RotateCcw,
  Square,
  Upload,
  X,
} from "lucide-react";
import { Footer } from "../../components/shell";
import { Eyebrow, KeyName, Serif, Toast } from "../../components/ui";
import {
  MAX_BATCH,
  addFiles,
  cancelBatch,
  clearFinished,
  removeItem,
  retryFailed,
  setBatchGenre,
  startBatch,
  useBatch,
  type BatchItem,
} from "../../lib/batch";
import { useBilling } from "../../lib/billing-api";
import { canDragOut, canUseFolder, downloadFile, dragOut, saveToFolder } from "../../lib/daw";
import { makeZip } from "../../lib/zip";
import { alpha, genreColor, genres } from "../../lib/sonoscope";
import { fadeUp, press, stagger } from "../../lib/motion";
import { btn } from "../../lib/styles";
import { track } from "../../lib/analytics";
import { afterUploadConsent, hasUploadConsent } from "../../lib/upload-consent";

function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, setToast] as const;
}

const songName = (name: string) => name.replace(/\.[a-z0-9]{2,4}$/i, "");

function Row({ item, index, onOpen }: { item: BatchItem; index: number; onOpen: () => void }) {
  const r = item.job?.result;
  const done = item.status === "done";
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      className="flex items-center gap-4 border-b border-white/[.06] px-4 py-3.5 last:border-b-0 sm:px-5"
    >
      <span className="w-5 shrink-0 text-right font-mono text-xs text-paper/30">{index + 1}</span>
      {done && item.wav && canDragOut ? (
        <Tooltip title="Drag the loop into your DAW">
          <span
            draggable
            onDragStart={(e) => {
              dragOut(e, item.wav!.blob, item.wav!.name);
              track("loop_dragged", { stem: "mix", from: "batch" });
            }}
            aria-label={`Drag the loop from ${songName(item.file.name)} out as a WAV`}
            className="grid size-9 shrink-0 cursor-grab place-items-center rounded-lg bg-mint/10 text-mint active:cursor-grabbing"
          >
            <GripVertical size={16} />
          </span>
        </Tooltip>
      ) : (
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-lg ${item.status === "error" ? "bg-danger/10 text-danger" : "bg-white/[.04] text-paper/40"}`}
        >
          {item.status === "running" ? (
            <LoaderCircle size={16} className="animate-spin" />
          ) : item.status === "error" ? (
            <CircleAlert size={16} />
          ) : (
            <FileAudio size={16} />
          )}
        </span>
      )}

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-paper/90" title={item.file.name}>
          {songName(item.file.name)}
        </p>
        <p className="mt-0.5 truncate text-xs text-paper/45">
          {done && r ? (
            <>
              {r.best.bars} bars · {Math.round(r.bpm)} BPM · <KeyName value={r.key} className="text-paper/70" /> ·{" "}
              {r.best.reason}
            </>
          ) : item.status === "running" ? (
            (item.stage ?? "Working")
          ) : item.status === "error" ? (
            <span className="text-danger/80">{item.error}</span>
          ) : (
            <>Waiting · {item.genre}</>
          )}
        </p>
      </div>

      {done && item.job ? (
        <div className="flex shrink-0 items-center gap-1">
          {item.wav && (
            <Tooltip title="Download the loop">
              <button
                type="button"
                onClick={() => downloadFile(item.wav!.blob, item.wav!.name)}
                aria-label={`Download the loop from ${songName(item.file.name)}`}
                className="grid size-8 place-items-center rounded-lg text-paper/45 hover:bg-white/[.06] hover:text-paper"
              >
                <Download size={15} />
              </button>
            </Tooltip>
          )}
          <Link
            to={`/result/${item.job.id}`}
            state={{ genre: item.genre, fileName: item.job.fileName }}
            onClick={onOpen}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs text-paper/60 hover:bg-white/[.06] hover:text-paper"
          >
            Open <ArrowRight size={13} />
          </Link>
        </div>
      ) : item.status !== "running" ? (
        <button
          type="button"
          onClick={() => removeItem(item.key)}
          aria-label={`Remove ${songName(item.file.name)}`}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-paper/35 hover:bg-white/[.06] hover:text-paper"
        >
          <X size={15} />
        </button>
      ) : null}
    </motion.li>
  );
}

/** Batch mode: drop an album, get a loop from every song, take them away as one pack. */
export default function BatchPage() {
  const batch = useBatch();
  const { billing } = useBilling();
  const [toast, setToast] = useToast();
  const [over, setOver] = useState(false);
  const [packing, setPacking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const allowed = billing?.features.batch ?? false;

  const { items, running, genre } = batch;
  const waiting = items.filter((i) => i.status === "waiting").length;
  const done = items.filter((i) => i.status === "done" && i.wav);
  const failed = items.filter((i) => i.status === "error").length;
  const finished = items.filter((i) => i.status === "done" || i.status === "error").length;

  // A reload would lose the queue and the loops not downloaded yet.
  useEffect(() => {
    if (!running && !done.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running, done.length]);

  const add = (files: FileList | File[] | null) => {
    if (!files) return;
    const list = [...files];
    if (!list.length) return;
    if (!hasUploadConsent()) return afterUploadConsent(() => add(list));
    const n = addFiles(list);
    if (n < list.length)
      setToast(
        n === 0
          ? `Nothing added: audio files only, ${MAX_BATCH} at most, no repeats`
          : `Added ${n} of ${list.length}: audio files only, ${MAX_BATCH} at most, no repeats`,
      );
  };

  const pack = async () => {
    if (!done.length || packing) return;
    setPacking(true);
    try {
      const rows = done.map((i) => {
        const r = i.job!.result!;
        const cells = [i.wav!.name, songName(i.file.name), Math.round(r.bpm * 10) / 10, r.key, r.best.bars, r.best.start.toFixed(2), r.best.end.toFixed(2), r.best.reason];
        return cells.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",");
      });
      // With a byte-order mark, so Excel reads it as UTF-8 (keys like "D♭ major").
      const csv = "\ufeff" + ["file,song,bpm,key,bars,start_seconds,end_seconds,why", ...rows].join("\r\n");
      const zip = await makeZip([...done.map((i) => ({ name: i.wav!.name, data: i.wav!.blob })), { name: "pack.csv", data: csv }]);
      const day = new Date().toISOString().slice(0, 10);
      downloadFile(zip, `Sonoscope pack ${day} (${done.length} loop${done.length === 1 ? "" : "s"}).zip`);
      track("pack_downloaded", { loops: done.length });
    } finally {
      setPacking(false);
    }
  };

  const toFolder = async () => {
    let saved = 0;
    let where = "";
    for (const i of done) {
      const r = await saveToFolder(i.wav!.blob, i.wav!.name).catch(() => null);
      if (!r) break; // the picker was closed, or the folder can't be written
      saved++;
      where = r.folder;
    }
    if (saved) setToast(`Saved ${saved} loop${saved === 1 ? "" : "s"} to ${where}`);
  };

  return (
    <>
      <section className="container-page pb-20 pt-12 sm:pt-16">
        <motion.div variants={stagger(0.06)} className="mx-auto max-w-4xl">
          <motion.div variants={fadeUp}>
            <Eyebrow icon={<Layers size={13} />}>Batch mode</Eyebrow>
          </motion.div>
          <motion.h1 variants={fadeUp} className="mt-4 text-4xl font-medium leading-[1.05] tracking-[-.045em] sm:text-6xl">
            A whole album in, <Serif>a pack of loops out.</Serif>
          </motion.h1>
          <motion.p variants={fadeUp} className="mt-5 max-w-2xl text-paper/55">
            Drop up to {MAX_BATCH} songs. Sonoscope finds the loop worth sampling in each, one after another, and
            hands them over as one pack: every WAV named with its bars, tempo and key, ready to drag into your DAW.
          </motion.p>

          {billing && !allowed && (
            <motion.div variants={fadeUp} className="glass mt-8 flex flex-wrap items-center gap-4 rounded-2xl px-5 py-4">
              <span className="grid size-10 place-items-center rounded-xl bg-mint/10 text-mint">
                <Lock size={17} />
              </span>
              <p className="min-w-0 flex-1 text-sm text-paper/70">
                Batch mode is part of <span className="text-paper">Producer</span>, with unlimited sample finds.
              </p>
              <Link to="/pricing?plan=PRODUCER" className={`${btn.primary} h-10`}>
                See Producer <ArrowRight size={15} />
              </Link>
            </motion.div>
          )}

          <motion.div variants={fadeUp} className="mt-10">
            <p className="label-mono mb-3">Genre for these songs</p>
            <div role="radiogroup" aria-label="Genre" className="flex flex-wrap gap-2">
              {genres.map((g) => {
                const on = genre === g;
                const c = genreColor[g];
                return (
                  <motion.button
                    key={g}
                    {...press}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setBatchGenre(g)}
                    className={`h-9 rounded-full border px-4 text-sm transition-colors ${on ? "text-paper" : "border-white/[.1] text-paper/60 hover:border-white/[.2] hover:text-paper"}`}
                    style={on ? { borderColor: alpha(c, 0.6), background: alpha(c, 0.1) } : undefined}
                  >
                    {g}
                  </motion.button>
                );
              })}
            </div>
          </motion.div>

          <motion.div variants={fadeUp} className="mt-6">
            <button
              type="button"
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                add(e.dataTransfer.files);
              }}
              className={`flex w-full flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center transition-colors ${over ? "border-mint/60 bg-mint/[.06]" : "border-white/[.14] bg-white/[.02] hover:border-white/[.25] hover:bg-white/[.035]"}`}
            >
              <span className="grid size-11 place-items-center rounded-xl bg-white/[.05] text-paper/60">
                <Upload size={19} />
              </span>
              <span className="mt-4 font-medium text-paper/85">Drop songs here, or choose them</span>
              <span className="mt-1 text-sm text-paper/45">
                WAV, MP3, AIFF, FLAC or M4A · {items.length}/{MAX_BATCH} in the batch
              </span>
            </button>
            <input
              ref={input}
              type="file"
              multiple
              accept="audio/*,.wav,.mp3,.aif,.aiff,.flac,.m4a"
              className="hidden"
              onChange={(e) => {
                add(e.target.files);
                e.target.value = "";
              }}
            />
          </motion.div>

          {batch.halted && (
            <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-peach/25 bg-peach/[.06] px-4 py-3 text-sm text-paper/75">
              <CircleAlert size={16} className="shrink-0 text-peach" />
              <span className="min-w-0 flex-1">{batch.halted}</span>
              {batch.haltedForPlan && (
                <Link to="/pricing" className="text-paper underline-offset-4 hover:underline">
                  See plans
                </Link>
              )}
            </div>
          )}

          {items.length > 0 && (
            <div className="mt-8">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-paper/55">
                  {running ? (
                    <>
                      Finding loops · <span className="text-paper/85">{finished}</span> of {items.length} done
                    </>
                  ) : done.length ? (
                    <>
                      <span className="text-paper/85">{done.length}</span> loop{done.length === 1 ? "" : "s"} ready
                      {waiting ? ` · ${waiting} waiting` : ""}
                      {failed ? ` · ${failed} failed` : ""}
                    </>
                  ) : (
                    `${waiting} song${waiting === 1 ? "" : "s"} waiting`
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {failed > 0 && !running && (
                    <button type="button" onClick={retryFailed} className={`${btn.ghost} h-10 px-3`}>
                      <RotateCcw size={15} /> Retry failed
                    </button>
                  )}
                  {finished > 0 && !running && (
                    <button type="button" onClick={clearFinished} className={`${btn.ghost} h-10 px-3`}>
                      Clear finished
                    </button>
                  )}
                  {running ? (
                    <button type="button" onClick={cancelBatch} className={`${btn.secondary} h-10`}>
                      <Square size={13} fill="currentColor" /> Stop
                    </button>
                  ) : (
                    waiting > 0 && (
                      <button
                        type="button"
                        onClick={() => void startBatch()}
                        disabled={!allowed}
                        className={`${btn.primary} h-10`}
                      >
                        <Play size={14} fill="currentColor" /> Find {waiting} loop{waiting === 1 ? "" : "s"}
                      </button>
                    )
                  )}
                </div>
              </div>

              <ul className="glass overflow-hidden rounded-2xl">
                <AnimatePresence initial={false}>
                  {items.map((item, i) => (
                    <Row
                      key={item.key}
                      item={item}
                      index={i}
                      onOpen={() => running && setToast("The batch keeps going while you look")}
                    />
                  ))}
                </AnimatePresence>
              </ul>

              {done.length > 0 && (
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button type="button" onClick={() => void pack()} disabled={packing} className={`${btn.primary} h-11`}>
                    {packing ? <LoaderCircle size={15} className="animate-spin" /> : <Download size={15} />}
                    Download the pack (.zip)
                  </button>
                  {canUseFolder && (
                    <button type="button" onClick={() => void toFolder()} className={`${btn.secondary} h-11`}>
                      <FolderDown size={15} /> Save all to a folder
                    </button>
                  )}
                  <p className="text-xs text-paper/40">
                    Every WAV carries its tempo and key. Results stay for an hour: open any loop to fine-tune and save
                    it.
                  </p>
                </div>
              )}
            </div>
          )}
        </motion.div>
      </section>
      <Toast message={toast} />
      <Footer />
    </>
  );
}
