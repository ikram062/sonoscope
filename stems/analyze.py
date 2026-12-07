"""Full Sonoscope analysis: separate stems, find the best loop, cut it.

    python stems/analyze.py song.mp3 --genre HIP_HOP --out ./job [--clip 30] [--device cpu] [--json] [--timeout 600]
    python stems/analyze.py --rescore ./job --genre RNB [--json]     # re-pick the loop for another genre

Writes into --out:
    result.json                  the find_loop() result (see README.md)
    <stem>.wav                   the six full stems
    mix.wav                      the decoded song (or clip), for --rescore
    loop.wav                     the chosen loop, cut from the mix
    loop_mix.wav                 the finished sample: the loop's stems at the chosen mix levels
    loop_<stem>.wav              the same loop from each stem

Either everything is written or nothing is. With --json, prints one JSON line
per stage so a server can show progress (see README.md, "Loop detection").
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import soundfile as sf

from find_loop import GENRE_LABEL, STEM_NAMES, LoopDetectionError, find_loop, normalize_genre
from loop_agent import choose_with_ai
from separate import StemSeparationError, separate_stems

DEFAULT_TIMEOUT_S = 600.0

STAGE_LABEL = {
    "separating": "Separating stems",
    "beats": "Mapping repetition",
    "scoring": "Scoring loops",
    "matching": "Matching {genre}",
    "deciding": "AI choosing the loop",
}
AI_TIMEOUT_S = 150.0
MIX_PEAK = 10 ** (-1 / 20)  # loop_mix.wav peaks at -1 dBFS
MIX_MAX_BOOST = 4.0  # +12 dB at most, so a quiet mix doesn't turn separation bleed up
SEAM_FADE_S = 0.02  # the loop's last 20 ms blend into what leads into its start (see seamless)
SEAM_SHORT_S = 0.005  # the fade when what leads in is near silent: no 20 ms hole before the downbeat
QUIET_LEAD = 0.25  # "near silent": the lead-in under a quarter of the loop end's level


class AnalysisTimeoutError(LoopDetectionError, TimeoutError):
    """The whole analysis (separation + loop detection) ran out of time."""


def _decode(src: Path, dst: Path, clip_seconds: float | None, timeout: float) -> None:
    """Decode the input to a float WAV, trimmed exactly like separate_stems trims it."""
    trim = ["-t", f"{clip_seconds}"] if clip_seconds else []
    try:
        subprocess.run(
            ["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(src), *trim, "-vn", "-c:a", "pcm_f32le", str(dst)],
            check=True, capture_output=True, timeout=max(1.0, timeout),
        )
    except subprocess.TimeoutExpired as e:
        raise AnalysisTimeoutError("Timed out decoding the input") from e
    except subprocess.CalledProcessError as e:
        from separate import UnsupportedAudioError

        raise UnsupportedAudioError(f"ffmpeg could not decode {src.name}: {e.stderr.decode(errors='replace').strip()}") from e


def seamless(loop: np.ndarray, lead_in: np.ndarray, sr: int | None = None) -> np.ndarray:
    """Make a loop wrap without a click or a dip.

    `lead_in` is the audio just before the loop's start in the song. The loop's
    last samples are crossfaded into it, so when the loop wraps from its end to
    its start the waveform carries on exactly as it does in the song: no click,
    and a note ringing into the downbeat sounds as it should. Same length out.

    When the lead-in is much quieter than the loop's end (the song starts there,
    or a break comes before the loop), fading into it would leave a 20 ms hole
    before every downbeat. Then the fade is cut to SEAM_SHORT_S: still no click,
    and too short to hear right before a downbeat (it masks what precedes it).
    """
    n = min(len(lead_in), len(loop) // 4)
    if n <= 0:
        return loop
    if sr and _quiet_lead(loop[-n:], lead_in[-n:]):
        n = max(1, min(n, int(round(SEAM_SHORT_S * sr))))
    w = (np.sin(0.5 * np.pi * np.linspace(0.0, 1.0, n)) ** 2)[:, None]
    out = loop.copy()
    out[-n:] = loop[-n:] * (1.0 - w) + lead_in[-n:] * w
    return out


def _quiet_lead(tail: np.ndarray, lead: np.ndarray) -> bool:
    """True when the lead-in is under QUIET_LEAD of the loop end's level (RMS over all channels)."""
    rms = lambda x: float(np.sqrt(np.mean(np.square(x, dtype=np.float64)))) if x.size else 0.0  # noqa: E731
    return rms(lead) < QUIET_LEAD * rms(tail)


def _read_loop(src: Path, start: float, end: float) -> tuple[np.ndarray, int]:
    """[start, end) of src, sample-accurate, made seamless (see `seamless`)."""
    info = sf.info(str(src))
    a, b = int(round(start * info.samplerate)), int(round(end * info.samplerate))
    n = int(round(SEAM_FADE_S * info.samplerate))
    data, sr = sf.read(str(src), start=max(0, a - n), stop=b, dtype="float32", always_2d=True)
    lead_in, loop = data[: a - max(0, a - n)], data[a - max(0, a - n):]
    # At the very start of the song there's nothing before the loop: fade from silence.
    lead_in = np.concatenate([np.zeros((n - len(lead_in), data.shape[1]), dtype=data.dtype), lead_in])
    return seamless(loop, lead_in, sr), sr


def _cut(src: Path, dst: Path, start: float, end: float) -> None:
    """Write the loop [start, end) of src to dst as 16-bit PCM, ready to loop."""
    data, sr = _read_loop(src, start, end)
    sf.write(str(dst), np.clip(data, -1.0, 1.0), sr, subtype="PCM_16")


def _render_mix(stems: dict[str, Path], levels: dict[str, float], start: float, end: float, dst: Path) -> None:
    """Sum [start, end) of each stem at its mix level (0-1) into one 16-bit sample, peak-normalised.

    The levels are the AI's mix (or the genre default when the rules decided), the
    same ones the result page starts from, so the file sounds like the page.
    """
    parts = [(_read_loop(stems[s], start, end), float(levels.get(s, 1.0))) for s in STEM_NAMES]
    sr = parts[0][0][1]
    length = min(len(d) for (d, _), _ in parts)
    channels = max(d.shape[1] for (d, _), _ in parts)
    total = np.zeros((length, channels), dtype=np.float64)
    for (data, _), level in parts:
        if level > 0:
            total += level * np.broadcast_to(data[:length], (length, channels))  # mono stems fill every channel
    peak = float(np.max(np.abs(total))) if total.size else 0.0
    if peak > 0:
        total *= min(MIX_PEAK / peak, MIX_MAX_BOOST)
    sf.write(str(dst), np.clip(total, -1.0, 1.0).astype(np.float32), sr, subtype="PCM_16")


def _pick_loop(mix: Path, stems: dict[str, str], genre: str, timeout: float, stage) -> dict:
    """Measure every loop window (find_loop), then let the AI agent (Gemini or Claude) decide and explain.

    The agent gets at most AI_TIMEOUT_S and never fails the analysis: without it
    the rule-based pick stays (result["decided_by"] says which one it is).
    """
    started = time.monotonic()
    context: dict = {}
    result = find_loop(mix, stems, genre, timeout=timeout, on_stage=stage, context=context)
    stage("deciding")
    budget = min(AI_TIMEOUT_S, timeout - (time.monotonic() - started) - 5)
    if budget < 10:
        result["decided_by"] = {"kind": "rules", "why": "No time left for the AI step"}
        return result
    return choose_with_ai(result, context, normalize_genre(genre), timeout=budget)


def _write_loop_files(work: Path, out: Path, mix: Path, stems: dict[str, Path], result: dict) -> dict[str, Path]:
    """Cut the best loop from the mix and every stem into `work`, add result.json.

    Returns {final file name: path in work}; the caller moves them into `out`.
    """
    best = result["best"]
    produced: dict[str, Path] = {}
    _cut(mix, work / "loop.wav", best["start"], best["end"])
    produced["loop.wav"] = work / "loop.wav"
    _render_mix(stems, best.get("mix") or {}, best["start"], best["end"], work / "loop_mix.wav")
    produced["loop_mix.wav"] = work / "loop_mix.wav"
    for s in STEM_NAMES:
        _cut(stems[s], work / f"loop_{s}.wav", best["start"], best["end"])
        produced[f"loop_{s}.wav"] = work / f"loop_{s}.wav"
    result["files"] = {
        "loop": str(out / "loop.wav"),
        "loop_mix": str(out / "loop_mix.wav"),
        "mix": str(out / "mix.wav"),
        "stems": {s: str(out / f"{s}.wav") for s in STEM_NAMES},
        "loop_stems": {s: str(out / f"loop_{s}.wav") for s in STEM_NAMES},
    }
    (work / "result.json").write_text(json.dumps(result, indent=2, ensure_ascii=False))
    produced["result.json"] = work / "result.json"
    return produced


def rescore(job_dir: str | os.PathLike, genre: str, timeout: float = 240, on_stage=None) -> dict:
    """Re-pick the loop of a finished analysis for another genre, without separating again.

    Replaces result.json, loop.wav and loop_<stem>.wav in job_dir. If anything
    fails, the previous files are left exactly as they were.
    """
    genre = normalize_genre(genre)
    out = Path(job_dir).expanduser().resolve()
    mix = out / "mix.wav"
    stems = {s: out / f"{s}.wav" for s in STEM_NAMES}
    result = _pick_loop(mix, {s: str(p) for s, p in stems.items()}, genre, timeout, on_stage or (lambda _s: None))
    work = Path(tempfile.mkdtemp(prefix=".rescore-tmp-", dir=out))
    try:
        produced = _write_loop_files(work, out, mix, stems, result)
        for name, path in produced.items():
            os.replace(path, out / name)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return result


def analyze(
    input_path: str | os.PathLike,
    out_dir: str | os.PathLike,
    genre: str,
    device: str = "auto",
    clip_seconds: float | None = None,
    timeout: float = DEFAULT_TIMEOUT_S,
    on_stage=None,
) -> dict:
    """Run the whole pipeline. Returns find_loop's result plus a "files" map."""
    deadline = time.monotonic() + timeout
    genre = normalize_genre(genre)  # fail fast, before minutes of separation
    stage = on_stage or (lambda _s: None)
    src = Path(input_path).expanduser()
    if not src.is_file():
        from separate import InputNotFoundError

        raise InputNotFoundError(f"Input file not found: {src}")

    out = Path(out_dir).expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=".analyze-tmp-", dir=out))
    committed: list[Path] = []
    try:
        def remaining() -> float:
            left = deadline - time.monotonic()
            if left <= 0:
                raise AnalysisTimeoutError("Analysis did not finish within the timeout")
            return left

        stage("separating")
        stems = separate_stems(src, work / "stems", device=device, clip_seconds=clip_seconds, timeout=remaining())
        mix = work / "mix.wav"
        _decode(src, mix, clip_seconds, remaining())

        result = _pick_loop(mix, stems, genre, remaining(), stage)

        produced = _write_loop_files(work, out, mix, {s: Path(p) for s, p in stems.items()}, result)
        # Keep the song itself (16-bit) so the loop can be re-picked for another genre later.
        data, sr = sf.read(str(mix), dtype="float32", always_2d=True)
        sf.write(str(work / "mix_16.wav"), np.clip(data, -1.0, 1.0), sr, subtype="PCM_16")
        produced["mix.wav"] = work / "mix_16.wav"
        for s in STEM_NAMES:
            produced[f"{s}.wav"] = Path(stems[s])
        remaining()
        for name, path in produced.items():
            os.replace(path, out / name)
            committed.append(out / name)
    except BaseException:
        for p in committed:
            p.unlink(missing_ok=True)
        raise
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Separate a song and find its best loop for a genre.")
    parser.add_argument("input", nargs="?", help="audio file (mp3, wav, flac, m4a, ...)")
    parser.add_argument("--genre", required=True, help="ROCK, HIP_HOP, RNB, LOFI, POP, JAZZ, ELECTRONIC, OTHER (or Hip-Hop, R&B, Lo-Fi, ...)")
    parser.add_argument("--out", help="directory to write result.json and the WAVs into")
    parser.add_argument("--rescore", metavar="JOB_DIR",
                        help="re-pick the loop in a finished --out folder for --genre (no separation)")
    parser.add_argument("--clip", type=float, default=None, metavar="SECONDS", help="only analyse the first N seconds")
    parser.add_argument("--device", default="auto", help="auto (default), cpu, cuda, cuda:N or mps")
    parser.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT_S, metavar="SECONDS",
                        help=f"abort after this many seconds in total (default {DEFAULT_TIMEOUT_S:.0f})")
    parser.add_argument("--json", action="store_true", help="print one JSON line per stage on stdout")
    args = parser.parse_args(argv)
    if not args.rescore and not (args.input and args.out):
        parser.error("give an input file and --out, or --rescore JOB_DIR")
    # SIGTERM becomes an exception so cleanup runs and separate.py stops Demucs.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))

    def emit(obj: dict) -> None:
        print(json.dumps(obj, ensure_ascii=False), flush=True)

    genre_label = ""
    try:
        genre_label = GENRE_LABEL[normalize_genre(args.genre)]
    except LoopDetectionError:
        pass

    def on_stage(name: str) -> None:
        label = STAGE_LABEL[name].format(genre=genre_label)
        if args.json:
            emit({"stage": name, "label": label})
        else:
            print(f"… {label}", file=sys.stderr, flush=True)

    started = time.perf_counter()
    try:
        if args.rescore:
            result = rescore(args.rescore, args.genre, timeout=args.timeout, on_stage=on_stage)
        else:
            result = analyze(args.input, args.out, args.genre, device=args.device,
                             clip_seconds=args.clip, timeout=args.timeout, on_stage=on_stage)
    except (StemSeparationError, LoopDetectionError, ValueError) as e:
        if args.json:
            emit({"stage": "error", "error": {"type": type(e).__name__, "message": str(e)}})
        else:
            print(f"error ({type(e).__name__}): {e}", file=sys.stderr)
        return 1
    elapsed = time.perf_counter() - started

    if args.json:
        emit({"stage": "done", "runtime_s": round(elapsed, 2), "result": result})
        return 0
    best = result["best"]
    print(f"{result['bpm']} BPM, {result['key']}, genre {result['genre']}")
    print(f"best loop: {best['start']:.2f}s - {best['end']:.2f}s ({best['bars']} bars), score {best['score']}")
    print(f"why: {best['reason']}")
    if best.get("mix"):
        levels = ", ".join(f"{s} {round(100 * v)}%" for s, v in best["mix"].items())
        print(f"mix: {levels}")
        for note in best.get("mix_notes") or []:
            print(f"     {note}")
    decided = result.get("decided_by", {})
    print("decided by: " + (f"AI ({decided.get('model')})" if decided.get("kind") == "ai" else f"rules ({decided.get('why')})"))
    print(f"files in {Path(args.rescore or args.out).resolve()} (the finished sample is loop_mix.wav)")
    print(f"runtime {elapsed:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
