/**
 * Builds public/soundtrack.wav, the film's only audio:
 *
 *   - "Tech" by Kulakovka (public/music-options/1.mp3, 118 BPM), from 2 bars
 *     before its drop, so the drop lands on the first app scene (film beat 8);
 *   - spliced, on the beat, into the track's own outro, so the film ends on the
 *     song's real final hit and its ring-out instead of a fade;
 *   - with the loop Sonoscope picked from "City Stroll" (0:42, 4 bars at 90 BPM)
 *     playing at the moment it is played on screen, the music ducked under it.
 *
 * Then normalised to -14 LUFS integrated, -1.5 dBTP.
 *
 *   npx tsx capture/soundtrack.ts
 *
 * Times below are seconds. The beat grid is in src/beats.ts; keep them in step.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT } from "./lib";

const MUSIC = path.join(ROOT, "public", "music-options", "1.mp3");
const SAMPLE = path.join(ROOT, "capture", "tracks", "city-stroll.mp3");
const OUT = path.join(ROOT, "public", "soundtrack.wav");

/** "Tech": beat n of the track is at TRACK_BEAT0 + n * BEAT. Downbeats are n ≡ 1 (mod 4). */
const BEAT = 60 / 118;
const TRACK_BEAT0 = 0.4455;
const trackBeat = (n: number) => TRACK_BEAT0 + n * BEAT;
/** The composition's beat 0 is the track's beat 21, OFFSET s into the film (src/beats.ts). */
const OFFSET = 0.5915;
const compBeat = (n: number) => OFFSET + n * BEAT;
const START = trackBeat(21) - OFFSET;

/** At film beat 98 (half a bar before the end card), jump to the track's beat 235: the breath before its outro. */
const SPLICE_FILM = compBeat(98);
const SPLICE_TRACK = trackBeat(235);
/** The outro's last hit is the track's beat 253 = film beat 116; let it ring 2.4 s. */
const FINAL_HIT = compBeat(116);
export const END = FINAL_HIT + 2.4;

/** The sample: City Stroll's loop, from the click on "Play loop" (film beat 50) to the next cut (beat 60). */
const SAMPLE_FROM = 42.01;
const SAMPLE_AT = compBeat(50);
const SAMPLE_UNTIL = compBeat(60);
/** -1.4 dB: sits level with the music (City Stroll's loop measures -10.1 LUFS, the music -10.8). */
const SAMPLE_GAIN = 0.85;
/** The music under the sample. */
const DUCK = 0.1;

const smooth = (a: number, b: number) => `(1-cos(PI*min(1,max(0,(t-${a.toFixed(3)})/${(b - a).toFixed(3)}))))/2`;
const duck =
  `if(lt(t,${(SAMPLE_AT - 0.13).toFixed(3)}),1,` +
  `if(lt(t,${SAMPLE_AT.toFixed(3)}),1-(1-${DUCK})*${smooth(SAMPLE_AT - 0.13, SAMPLE_AT)},` +
  `if(lt(t,${(SAMPLE_UNTIL - 1).toFixed(3)}),${DUCK},${DUCK}+(1-${DUCK})*${smooth(SAMPLE_UNTIL - 1, SAMPLE_UNTIL)})))`;

const sampleLen = SAMPLE_UNTIL - SAMPLE_AT;
const graph = [
  // Body and outro, joined with a 30 ms crossfade on the splice.
  `[0:a]atrim=start=${START.toFixed(4)}:end=${(START + SPLICE_FILM + 0.015).toFixed(4)},asetpts=PTS-STARTPTS,afade=t=in:d=0.25[body]`,
  `[0:a]atrim=start=${(SPLICE_TRACK - 0.015).toFixed(4)},asetpts=PTS-STARTPTS[outro]`,
  `[body][outro]acrossfade=d=0.03:c1=tri:c2=tri,atrim=end=${END.toFixed(4)},volume='${duck}':eval=frame,afade=t=out:st=${(END - 1.0).toFixed(3)}:d=1.0:curve=qsin[music]`,
  `[1:a]atrim=start=${SAMPLE_FROM}:end=${(SAMPLE_FROM + sampleLen).toFixed(4)},asetpts=PTS-STARTPTS,` +
    `afade=t=in:d=0.012,afade=t=out:st=${(sampleLen - 0.8).toFixed(3)}:d=0.8:curve=qsin,volume=${SAMPLE_GAIN},` +
    `adelay=${Math.round(SAMPLE_AT * 1000)}:all=1[sample]`,
  `[music][sample]amix=inputs=2:normalize=0:duration=first[mix]`,
].join(";");

const render = (extra: string, out: string[]) =>
  execFileSync(
    "ffmpeg",
    ["-hide_banner", "-y", "-i", MUSIC, "-i", SAMPLE, "-filter_complex", `${graph};[mix]${extra}[out]`, "-map", "[out]", ...out],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );

// Pass 1: measure. Pass 2: linear gain to -14 LUFS with a -1.5 dBTP ceiling.
const log = execFileSync(
  "sh",
  ["-c", `ffmpeg -hide_banner -i "${MUSIC}" -i "${SAMPLE}" -filter_complex "${graph};[mix]loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json[out]" -map "[out]" -f null - 2>&1`],
  { encoding: "utf8", maxBuffer: 1 << 26 },
);
const m = JSON.parse(log.slice(log.lastIndexOf("{"), log.lastIndexOf("}") + 1));
render(
  `loudnorm=I=-14:TP=-1.5:LRA=11:linear=true:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset},aresample=48000`,
  ["-ac", "2", "-c:a", "pcm_s24le", OUT],
);
console.log(`soundtrack.wav: ${END.toFixed(3)} s, measured ${m.input_i} LUFS / ${m.input_tp} dBTP → -14 LUFS`);
