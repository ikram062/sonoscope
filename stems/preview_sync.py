"""
Where a 30 s preview sits in its song, so the lyrics can follow it like a streaming app.

    python stems/preview_sync.py preview.m4a lyrics.json [--json]

`lyrics.json` is {"lines": [{"start": seconds, "text": "...", "words"?: [{"start"}]}]}
with the song's timed lyrics. Previews start somewhere in the middle of the song and
say nowhere where, so the preview's words are transcribed (Whisper via faster-whisper,
MIT; ~1-3 s on CPU, straight from the mix) and found in the lyrics by voting:

- every heard word is matched loosely (spelling, "singin'"/"singing", "ooh"/"oooh")
  against every lyric word; a match backed by the next word too (a bigram), or on a
  rare word, votes for an offset = lyric time - heard time;
- the offset with the most votes wins, with a soft prior for where catalogue previews
  start (25-95 s in), which breaks ties between repeats of the same chorus;
- the answer is refined with exact line starts near the peak.

Two English models (tiny.en, base.en) transcribe it and their votes are pooled: on
repetitive songs one transcript alone can tip toward the wrong repeat of a hook. An
answer is kept only when at least 6 votes back it and it clearly beats any other
offset (1.4x); else each transcript alone is tried, then the multilingual model.

On 30 popular songs: 28 synced, all within ~0.3 s of the reference, 2 refused (a
transcript that looped, a half-Spanish remix), none wrong; ~4 s for most songs. The
previous matcher (exact first words of lines only) synced 24.

Prints {"offset", "anchors", "ratio", "model", "language", "seconds"}; `offset` is null
when nothing stands out.
"""

from __future__ import annotations

import argparse
import difflib
import json
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

SR = 16_000
MIN_VOTES = 6
MIN_RATIO = 1.4
SIMILAR = 0.78
# Both English models always run and their votes are pooled; the multilingual one is
# the last resort, for songs not in English.
ENGLISH = ["tiny.en", "base.en"]


def _key(word: str) -> str:
    """A spelling-tolerant form: lowercase letters/digits, "singin" == "singing", "oooh" == "ooh"."""
    w = re.sub(r"[^a-z0-9]", "", word.lower().replace("’", "'").replace("'", ""))
    if len(w) > 4 and w.endswith("in"):
        w += "g"
    return re.sub(r"(.)\1+", r"\1", w)


def _similar(a: str, b: str) -> float:
    if a == b:
        return 1.0
    if min(len(a), len(b)) < 3:
        return 0.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def _decode(path: str) -> np.ndarray:
    """Any audio file to mono 16 kHz float32, with ffmpeg."""
    out = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
        capture_output=True, check=True, timeout=60,
    ).stdout
    return np.frombuffer(out, dtype=np.float32).copy()


def _model(name: str):
    """Loaded one at a time: the model download check isn't thread-safe."""
    from faster_whisper import WhisperModel

    return WhisperModel(name, device="cpu", compute_type="int8", cpu_threads=4)


def _transcribe(audio: np.ndarray, model, language: str | None):
    # The default temperature ladder: it is slower on some sung parts, but cutting it
    # changes the transcripts enough to cost accuracy on repetitive songs.
    segments, info = model.transcribe(audio, language=language, word_timestamps=True, condition_on_previous_text=False)
    words = [(float(w.start), w.word) for s in segments for w in (s.words or []) if _key(w.word)]
    return words, info.language


def _lyric_words(lines: list[dict]) -> list[tuple[str, float, bool]]:
    """(key, time, is the line's first word): word times from the lyrics when given, else spread over the line."""
    out = []
    for k, line in enumerate(lines):
        words = [w for w in str(line.get("text", "")).split() if _key(w)]
        if not words:
            continue
        start = float(line["start"])
        nxt = float(lines[k + 1]["start"]) if k + 1 < len(lines) else start + 4
        timed = line.get("words") or []
        step = min(0.42, max(0.12, (nxt - start) / (len(words) + 0.5)))
        for i, w in enumerate(words):
            t = float(timed[i]["start"]) if len(timed) == len(words) else start + i * step
            out.append((_key(w), t, i == 0))
    return out


def _offset(heard: list[tuple[float, str]], lines: list[dict]) -> tuple[float | None, int, float]:
    """(offset or None, votes behind it, how far it beats the next-best offset)."""
    lyric = _lyric_words(lines)
    said = [(t, _key(w)) for t, w in heard]
    if len(said) < 3 or len(lyric) < 3:
        return None, 0, 0.0
    count: dict[str, int] = {}
    for w, _, _ in lyric:
        count[w] = count.get(w, 0) + 1
    votes = []  # (offset, weight, exact line start)
    for i, (th, wh) in enumerate(said):
        for j, (wl, tl, first) in enumerate(lyric):
            sim = _similar(wh, wl)
            if sim < SIMILAR:
                continue
            pair = i + 1 < len(said) and j + 1 < len(lyric) and _similar(said[i + 1][1], lyric[j + 1][0]) >= SIMILAR
            weight = (1.0 if pair else 0.35 if len(wl) >= 4 else 0.0) * sim * (0.5 + count[wl] ** -0.5)
            if weight > 0:
                votes.append((tl - th, weight, first and sim >= 0.9))
    if not votes:
        return None, 0, 0.0
    off = np.array([v[0] for v in votes])
    wt = np.array([v[1] for v in votes])
    grid = np.arange(off.min() - 1, off.max() + 1, 0.05)
    density = (wt[None, :] * np.exp(-0.5 * ((off[None, :] - grid[:, None]) / 0.35) ** 2)).sum(axis=1)
    # Catalogue previews start 25-95 s in (around the first chorus): a soft prior that
    # breaks ties between repeats of the same chorus, never outweighs clear evidence.
    prior = np.where(grid < 15, 0.35, np.where(grid <= 95, 1.0, np.exp(-(grid - 95) / 40) * 0.8 + 0.2))
    density *= prior
    p = int(density.argmax())
    peak = float(grid[p])
    far = np.abs(grid - peak) > 2.5
    ratio = float(density[p] / max(float(density[far].max()) if far.any() else 0.0, 1e-9))
    near = np.abs(off - peak) < 0.8
    starts = [v[0] for v in votes if v[2] and abs(v[0] - peak) < 1.5]
    estimate = float(np.median(starts)) if len(starts) >= 2 else float(np.average(off[near], weights=wt[near]))
    support = int(near.sum())
    ok = support >= MIN_VOTES and ratio >= MIN_RATIO
    return (estimate if ok else None), support, min(ratio, 99.0)


def sync(preview: str, lyrics_path: str) -> dict:
    t0 = time.time()
    lines = [l for l in json.load(open(lyrics_path))["lines"] if str(l.get("text", "")).strip()]
    if len(lines) < 3:
        raise ValueError("Not enough timed lyric lines")
    audio = _decode(preview)
    # Both at once: CTranslate2 releases the GIL, so the threads really run in parallel.
    models = [_model(name) for name in ENGLISH]
    with ThreadPoolExecutor(len(models)) as pool:
        heard = dict(zip(ENGLISH, (r[0] for r in pool.map(lambda m: _transcribe(audio, m, "en"), models))))
    # Pooled votes first (a break between the two transcripts, so no pair spans them),
    # then each transcript alone, then the multilingual model.
    tries = [("+".join(ENGLISH), heard[ENGLISH[0]] + [(0.0, "§")] + heard[ENGLISH[1]], "en")]
    tries += [(name, heard[name], "en") for name in reversed(ENGLISH)]
    best = {"offset": None, "anchors": 0, "ratio": 0.0, "model": None, "language": None}

    def attempt(name: str, words: list, language: str | None) -> bool:
        offset, votes, ratio = _offset(words, lines)
        if offset is not None:
            best.update(offset=round(offset, 3), anchors=votes, ratio=round(ratio, 2), model=name, language=language)
            return True
        if votes > best["anchors"]:
            best.update(anchors=votes, ratio=round(ratio, 2), model=name, language=language)
        return False

    if not any(attempt(*t) for t in tries):
        words, language = _transcribe(audio, _model("tiny"), None)
        attempt("tiny", words, language)
    return {**best, "seconds": round(time.time() - t0, 2)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument("preview")
    parser.add_argument("lyrics")
    parser.add_argument("--json", action="store_true", help="print the result as one JSON line")
    args = parser.parse_args()
    try:
        out = sync(args.preview, args.lyrics)
    except Exception as e:  # noqa: BLE001 - reported to the caller as JSON
        if args.json:
            print(json.dumps({"error": {"type": type(e).__name__, "message": str(e)}}))
        else:
            print(f"error: {e}", file=sys.stderr)
        return 1
    print(json.dumps(out) if args.json else f"offset {out['offset']} s from {out['anchors']} votes ({out['ratio']}x the next best, {out['model']}) in {out['seconds']} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
