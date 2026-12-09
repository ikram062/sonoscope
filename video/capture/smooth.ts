/**
 * The screen recorder drops frames under load, so motion in the raw clips
 * stutters (a new frame, then two or three repeats). This removes the repeats
 * and rebuilds a steady 60 fps with motion-compensated interpolation, at the
 * speed the edit plays each clip (baked in, so Remotion never resamples).
 *
 *   npx tsx capture/smooth.ts [clip ...]      → public/clips/smooth/<clip>.mp4
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLIPS } from "./lib";

/** Playback speed per clip (1 = real time). Keep in step with `speed` in src/Demo.tsx. */
export const SPEED: Record<string, number> = {
  landing: 1,
  upload: 0.94,
  analysis: 1,
  sample: 1,
  stems: 1.3,
  library: 1.2,
  signin: 1,
  pricing: 1,
  account: 1,
  "details-cut": 1,
};

/** Width to rebuild at: 2560 where the edit zooms in deep, 1920 where the clip is shown smaller. */
const WIDTH: Record<string, number> = { pricing: 1920, account: 1920, signin: 1920 };

const OUT = path.join(CLIPS, "smooth");
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
const names = Object.keys(SPEED).filter((k) => !only.length || only.includes(k));

const run = (name: string) =>
  new Promise<void>((resolve, reject) => {
    const vf = [
      `scale=${WIDTH[name] ?? 2560}:-2:flags=lanczos`,
      "mpdecimate=hi=64*4:lo=64*2:frac=0.1",
      `setpts=PTS/${SPEED[name]}`,
      "minterpolate=fps=60:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=fdiff:scd_threshold=8",
      // Hold the last frame a second: removing repeats can shorten a clip, and a scene must never outrun it.
      "tpad=stop_mode=clone:stop_duration=1",
    ].join(",");
    const p = spawn("ffmpeg", [
      "-y", "-loglevel", "error", "-i", path.join(CLIPS, `${name}.mp4`), "-vf", vf,
      "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-pix_fmt", "yuv420p",
      "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
      "-movflags", "+faststart", path.join(OUT, `${name}.mp4`),
    ], { stdio: "inherit" });
    p.on("exit", (c) => (c === 0 ? (console.log(`  smooth/${name}.mp4`), resolve()) : reject(new Error(`${name}: ffmpeg ${c}`))));
  });

await Promise.all(names.map(run));
