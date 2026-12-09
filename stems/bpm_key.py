"""
Tempo and key of a song from the mix alone: no stem separation, so it takes seconds.
The free BPM and key finder (/tools/bpm-key) uses it; the full analysis
(find_loop.py) reads both again from the separated stems, more precisely.

    python stems/bpm_key.py song.wav [--json]

Uses find_loop's own tempo picker (onset autocorrelation checked against the
metre) and key profiles, on the whole mix with drums taken out of the chroma
by harmonic/percussive separation.

Prints {"bpm", "clarity", "half", "double", "key", "camelot", "keyConfidence",
"altKey", "altCamelot", "seconds"}. Reads WAV itself and anything else (the song page
sends the catalogue's AAC previews) through ffmpeg.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time

import numpy as np

from find_loop import HOP, MAX_BPM, MIN_BPM, SR, _key_name, _pick_tempo, _profile_scores

MAX_SECONDS = 240.0  # more adds time, not accuracy

# Camelot wheel: the number for each tonic (C = 0 ... B = 11), and A (minor) or B (major).
CAMELOT_MAJOR = (8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1)
CAMELOT_MINOR = (5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10)


def camelot(tonic: int, mode: str) -> str:
    return f"{CAMELOT_MAJOR[tonic]}B" if mode == "major" else f"{CAMELOT_MINOR[tonic]}A"


def _refine(oenv: np.ndarray, bpm: float) -> float:
    """Sharpen the picked tempo past the autocorrelation's lag steps (~0.5 BPM).

    Tracks beats at that tempo through the song and fits a straight line to their
    times: its slope is the beat period. Kept only when it agrees within 3%, and
    snapped to a whole BPM when within a quarter of one (most music is made at one).
    """
    import librosa

    if bpm <= 0:
        return bpm
    _, beats = librosa.beat.beat_track(onset_envelope=oenv, sr=SR, hop_length=HOP,
                                       start_bpm=bpm, tightness=400, units="time")
    if len(beats) < 16:
        return bpm
    period = float(np.polyfit(np.arange(len(beats)), beats, 1)[0])
    fine = 60.0 / period if period > 0 else 0.0
    if abs(fine - bpm) > 0.03 * bpm:
        return bpm
    return float(round(fine)) if abs(fine - round(fine)) <= 0.25 else fine


def _load(path: str) -> np.ndarray:
    """Mono at SR, at most MAX_SECONDS. WAV directly; anything else (the catalogue's
    AAC previews on the song page) through ffmpeg."""
    import librosa

    try:
        y, _ = librosa.load(path, sr=SR, mono=True, duration=MAX_SECONDS)
        return y
    except Exception:
        out = subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-i", path, "-t", str(MAX_SECONDS),
             "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
            capture_output=True, check=True, timeout=60,
        ).stdout
        return np.frombuffer(out, dtype=np.float32).copy()


def detect(path: str) -> dict:
    import librosa

    t0 = time.time()
    y = _load(path)
    if len(y) < SR * 5:
        raise ValueError("Send at least 5 seconds of audio")
    if float(np.max(np.abs(y))) < 1e-4:
        raise ValueError("The audio is silent")

    oenv = librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP)
    body_oenv = librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP, fmax=1500, n_mels=64)
    bpm, clarity = _pick_tempo(oenv, body_oenv, "OTHER")
    bpm = _refine(oenv, bpm)

    harmonic = librosa.effects.harmonic(y, margin=3.0)
    chroma = librosa.feature.chroma_cqt(y=harmonic, sr=SR, hop_length=HOP)
    profile = chroma.sum(axis=1)
    if profile.max() <= 0:
        key = alt = cam = alt_cam = None
        confidence = 0.0
    else:
        ranked = sorted(_profile_scores(profile).items(), key=lambda kv: -kv[1])
        (tonic, mode), best = ranked[0]
        (alt_tonic, alt_mode), second = ranked[1]
        key, cam = _key_name(tonic, mode), camelot(tonic, mode)
        alt, alt_cam = _key_name(alt_tonic, alt_mode), camelot(alt_tonic, alt_mode)
        # How far the winner stands above the runner-up, and how well it fits at all.
        confidence = float(np.clip((best - second) / 0.15, 0.0, 1.0) * np.clip(best / 0.6, 0.0, 1.0))

    return {
        "bpm": round(bpm, 1) if bpm > 0 else None,
        "clarity": round(clarity, 2),
        "half": round(bpm / 2, 1) if bpm / 2 >= MIN_BPM / 1.5 else None,
        "double": round(bpm * 2, 1) if bpm * 2 <= MAX_BPM * 1.2 else None,
        "key": key,
        "camelot": cam,
        "keyConfidence": round(confidence, 2),
        "altKey": alt,
        "altCamelot": alt_cam,
        "seconds": round(time.time() - t0, 2),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument("input")
    parser.add_argument("--json", action="store_true", help="print the result as one JSON line")
    args = parser.parse_args()
    try:
        out = detect(args.input)
    except Exception as e:  # noqa: BLE001 - reported to the caller as JSON
        if args.json:
            print(json.dumps({"error": {"type": type(e).__name__, "message": str(e)}}))
        else:
            print(f"error: {e}", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(out))
    else:
        print(f"{out['bpm']} BPM (clarity {out['clarity']}), {out['key']} / {out['camelot']} "
              f"({out['keyConfidence']:.0%}; else {out['altKey']}) in {out['seconds']} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
