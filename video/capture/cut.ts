/**
 * Cuts the raw takes into the clips the edit uses, at the markers record.ts
 * saved (public/clips/<take>.json). Segments of one clip are joined with a
 * short crossfade, so time can pass (the analysis running) without a jump.
 *
 *   npx tsx capture/cut.ts
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLIPS } from "./lib";

type Marks = { duration: number; marks: Record<string, number> };
const marks = (take: string): Marks => JSON.parse(fs.readFileSync(path.join(CLIPS, `${take}.json`), "utf8"));

/** [start, end] seconds in a take, and which take (default: the cut's own). */
type Segment = [number, number, string?];
const XFADE = 0.35;

function cut(take: string, out: string, segments: Segment[]) {
  const takes = [...new Set(segments.map(([, , t]) => t ?? take))];
  const inputs = takes.flatMap((t) => ["-i", path.join(CLIPS, `${t}.mp4`)]);
  const parts = segments.map(
    ([a, b, t], i) =>
      `[${takes.indexOf(t ?? take)}:v]trim=start=${a.toFixed(3)}:end=${b.toFixed(3)},setpts=PTS-STARTPTS[s${i}]`,
  );
  let chain = "";
  let prev = "s0";
  let offset = segments[0][1] - segments[0][0];
  for (let i = 1; i < segments.length; i++) {
    offset -= XFADE;
    const label = i === segments.length - 1 ? "out" : `x${i}`;
    chain += `;[${prev}][s${i}]xfade=transition=fade:duration=${XFADE}:offset=${offset.toFixed(3)}[${label}]`;
    prev = label;
    offset += segments[i][1] - segments[i][0];
  }
  const graph = parts.join(";") + (segments.length === 1 ? ";[s0]null[out]" : chain);
  execFileSync(
    "ffmpeg",
    [
      "-y", "-loglevel", "error", ...inputs,
      "-filter_complex", graph, "-map", "[out]",
      "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-tune", "film", "-pix_fmt", "yuv420p",
      "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
      "-movflags", "+faststart", path.join(CLIPS, `${out}.mp4`),
    ],
    { stdio: "inherit" },
  );
  const total = segments.reduce((s, [a, b]) => s + b - a, 0) - XFADE * (segments.length - 1);
  console.log(`  ${out}.mp4: ${segments.map(([a, b]) => `${a.toFixed(1)}–${b.toFixed(1)}`).join(" + ")} = ${total.toFixed(1)} s`);
  return total;
}

const only = process.argv.slice(2);
const want = (k: string) => !only.length || only.includes(k);

if (want("flow")) {
  const a = marks("flow-a").marks;
  const b = marks("flow-b").marks;
  // Upload: the glide to "browse files" and the waveform appearing; the genre
  // being detected and the scroll down; the click on "Analyze track".
  cut("flow-a", "upload", [
    [a.file - 2.2, a.file + 1.5],
    [a.detected - 0.2, a.detected + 3.0],
    [a.analyze - 1.9, a.analyze + 0.6],
  ]);
  // Analysis: the first seconds of separation; the stem lanes complete, the
  // AI's pick lighting up and the result page arriving.
  cut("flow-a", "analysis", [
    [a.analyze + 0.6, a.analyze + 5.6],
    [b.ready - 2.2, b.result + 2.0, "flow-b"],
  ]);
  // Sample: the loop is played (the edit drops the loop's audio in at the click), then saved.
  cut("flow-b", "sample", [[b.play - 2.5, b.play + 8.0]]);
}
if (want("details")) {
  // The result page in depth: the A/B against the original; why the AI chose
  // the loop and what it weighed; re-scoring for another genre.
  cut("details", "details-cut", [
    [2.0, 4.6],
    [8.2, 11.0],
    [15.0, 18.5],
  ]);
}
if (want("stems")) {
  const m = marks("stems-raw").marks;
  // Separating; the mixer arriving; play, then the drums soloed. (The demo
  // track is mostly instrumental, so the vocals solo is left out.)
  cut("stems-raw", "stems", [
    [m.separate - 0.8, m.separate + 2.6],
    [m.ready - 0.3, m.ready + 1.5],
    [m.play - 1.6, m["solo-drums"] + 4.2],
  ]);
}
