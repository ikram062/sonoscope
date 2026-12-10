/**
 * Audio to MIDI, in the browser: Spotify's Basic Pitch (Apache-2.0), with its model
 * served from public/models/basic-pitch. Nothing is uploaded and the server does no
 * work. TensorFlow.js and the model (~1 MB) load on first use only.
 *
 * Basic Pitch hears pitched notes (and chords) in one instrument at a time, so it
 * works on a separated stem, not on drums.
 */
import type { BasicPitch, NoteEventTime } from "@spotify/basic-pitch";

const RATE = 22_050; // what the model listens at
const MODEL_URL = "/models/basic-pitch/model.json";

/** General MIDI instrument per stem (0-based program numbers), so the file opens sounding right. */
const PROGRAM: Record<string, number> = { vocals: 53, bass: 33, guitar: 25, piano: 0, other: 81 };
/** The bass stem is low: notes above ~B4 there are harmonics, not the line. */
const MAX_HZ: Record<string, number> = { bass: 500 };

/** Note-picking thresholds, strictest first: onset, frame, shortest note (frames of ~11.6 ms). */
const SETTINGS = [
  [0.5, 0.3, 11],
  [0.4, 0.25, 8],
  [0.3, 0.2, 8],
] as const;
/** Peak level (about -50 dBFS) below which a stem is treated as silent: only bleed and noise. */
const SILENT = 0.003;
/** Loosen until there's at least one note per this many seconds. */
const ENOUGH_EVERY = 2.5;

let model: Promise<BasicPitch> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function loadModel() {
  model ??= import("@spotify/basic-pitch").then(({ BasicPitch }) => new BasicPitch(MODEL_URL));
  return model;
}

/** Mono at 22.05 kHz, from `start` to `end` seconds of the buffer. */
async function forModel(buffer: AudioBuffer, start: number, end: number) {
  const sr = buffer.sampleRate;
  const a = Math.max(0, Math.floor(start * sr));
  const b = Math.min(buffer.length, Math.ceil(end * sr));
  const mono = new Float32Array(Math.max(1, b - a));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += ch[a + i] / buffer.numberOfChannels;
  }
  // A quiet stem gives the model faint activations: bring anything with real content
  // up to near full scale. Near silence (a stem with nothing in this part) isn't.
  let peak = 0;
  for (let i = 0; i < mono.length; i++) peak = Math.max(peak, Math.abs(mono[i]));
  if (peak < SILENT) return null;
  if (peak < 0.9) {
    const g = 0.9 / peak;
    for (let i = 0; i < mono.length; i++) mono[i] *= g;
  }
  const src = new AudioBuffer({ length: mono.length, sampleRate: sr, numberOfChannels: 1 });
  src.copyToChannel(mono, 0);
  const off = new OfflineAudioContext(1, Math.ceil((mono.length * RATE) / sr), RATE);
  const node = off.createBufferSource();
  node.buffer = src;
  node.connect(off.destination);
  node.start();
  return (await off.startRendering()).getChannelData(0);
}

export type MidiOptions = {
  /** Which stem it is (vocals, bass, …): picks the instrument and the pitch range. */
  stem: string;
  /** The part to convert, in seconds; the whole buffer by default. */
  start?: number;
  end?: number;
  /** The song's tempo: the file's grid then lines up with the music (bar 1 = `start`). */
  bpm?: number;
  name?: string;
  onProgress?: (fraction: number) => void;
};

/** The notes in a stem, as a .mid file; `notes` is 0 when nothing pitched was heard. */
export function stemToMidi(buffer: AudioBuffer, opts: MidiOptions): Promise<{ blob: Blob; notes: number }> {
  // One at a time: the model is shared, and two at once would only both be slower.
  const job = queue.then(() => convert(buffer, opts));
  queue = job.catch(() => undefined);
  return job;
}

async function convert(buffer: AudioBuffer, opts: MidiOptions) {
  const [pitch, audio, { Midi }, { outputToNotesPoly, addPitchBendsToNoteEvents, noteFramesToTime }] = await Promise.all([
    loadModel(),
    forModel(buffer, opts.start ?? 0, opts.end ?? buffer.duration),
    import("@tonejs/midi"),
    import("@spotify/basic-pitch"),
  ]);

  const empty = () => ({ blob: new Blob([], { type: "audio/midi" }), notes: 0 });
  if (!audio) return empty();
  const frames: number[][] = [];
  const onsets: number[][] = [];
  const contours: number[][] = [];
  await pitch.evaluateModel(
    audio,
    (f, o, c) => {
      frames.push(...f);
      onsets.push(...o);
      contours.push(...c);
    },
    (p) => opts.onProgress?.(p),
  );

  // Basic Pitch's own settings first (onset 0.5, frame 0.3, notes ≥ ~128 ms). Filtered,
  // lo-fi or busy material gives the model weaker activations, so the thresholds loosen
  // step by step until it hears at least a note every few seconds.
  const seconds = audio.length / RATE;
  let events: ReturnType<typeof outputToNotesPoly> = [];
  for (const [onset, frame, minFrames] of SETTINGS) {
    await new Promise((r) => setTimeout(r)); // let the page draw between passes
    const copy = (rows: number[][]) => rows.map((r) => r.slice()); // the picker edits its input
    events = outputToNotesPoly(copy(frames), copy(onsets), onset, frame, minFrames, true, MAX_HZ[opts.stem] ?? null, null);
    if (events.length >= seconds / ENOUGH_EVERY) break;
  }
  const notes: NoteEventTime[] = noteFramesToTime(addPitchBendsToNoteEvents(contours, events));

  const midi = new Midi();
  if (opts.bpm) midi.header.setTempo(opts.bpm);
  if (opts.name) midi.header.name = opts.name;
  const track = midi.addTrack();
  track.name = opts.stem;
  track.instrument.number = PROGRAM[opts.stem] ?? 0;
  for (const n of notes.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds)) {
    track.addNote({
      midi: n.pitchMidi,
      time: n.startTimeSeconds,
      duration: Math.max(0.03, n.durationSeconds),
      velocity: Math.min(1, Math.max(0.15, n.amplitude)),
    });
  }
  return { blob: new Blob([new Uint8Array(midi.toArray())], { type: "audio/midi" }), notes: notes.length };
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
