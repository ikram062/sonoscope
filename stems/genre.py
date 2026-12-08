"""
Genre from the audio itself, with MTG's MAEST (mtg-upf/discogs-maest-30s-pw-129e),
a spectrogram transformer trained to tag music with 400 Discogs styles
("Hip Hop---Trap", "Electronic---Dance-pop", "Funk / Soul---Contemporary R&B" ...).
The styles' activations are folded into the app's genres.

    python stems/genre.py song.mp3 [--json]

Reads up to EXCERPTS evenly spaced 30 s excerpts (or the whole file, in 30 s
pieces, when it is short: the web app sends a WAV of excerpts it cut itself).
The weights (~350 MB, CC BY-NC-SA 4.0) are fetched from Hugging Face on first
use and cached.

Prints {"genre", "sound", "confidence", "sure", "styles", "scores", "seconds"}:
`genre` is one of the app's genres (HIP_HOP, RNB, LOFI, POP, ELECTRONIC, OTHER);
`sound` the closest family, which can be finer (ROCK and JAZZ, which the app
files under Other); `styles` the strongest Discogs styles, for display.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

import numpy as np

MODEL = "mtg-upf/discogs-maest-30s-pw-129e"
REVISION = "e5d670316c61b18aaef46ce66242fcd73870d792"  # pinned; ships safetensors

SR = 16_000
EXCERPT_S = 30.0
EXCERPTS = 3
# The model's input: 30 s of 96-band log-mel frames (MAESTFeatureExtractor,
# reimplemented below so no remote code runs).
N_FFT, HOP, N_MELS, FRAMES = 512, 256, 96, 1876
MEAN, STD = 2.06755686098554, 1.268292820667291

# How sure the fold must be before the app picks the genre for you.
MIN_CONFIDENCE = 0.4

GENRES = ["HIP_HOP", "RNB", "LOFI", "POP", "ELECTRONIC", "ROCK", "JAZZ", "OTHER"]
APP_GENRES = {"HIP_HOP", "RNB", "LOFI", "POP", "ELECTRONIC"}
FAMILY = {"Hip Hop": "HIP_HOP", "Funk / Soul": "RNB", "Pop": "POP", "Electronic": "ELECTRONIC", "Rock": "ROCK",
          "Jazz": "JAZZ"}
# Styles that belong (partly) to another of the app's genres than their Discogs family.
SPLIT = {
    "Hip Hop---Jazzy Hip-Hop": {"LOFI": 1.0},
    "Hip Hop---Instrumental": {"LOFI": 0.5, "HIP_HOP": 0.5},
    "Hip Hop---RnB/Swing": {"RNB": 0.6, "HIP_HOP": 0.4},
    "Hip Hop---Trip Hop": {"ELECTRONIC": 0.5, "LOFI": 0.5},
    "Electronic---Hip Hop": {"HIP_HOP": 1.0},
    "Electronic---Chillwave": {"LOFI": 0.5, "ELECTRONIC": 0.5},
    "Electronic---Downtempo": {"ELECTRONIC": 0.5, "LOFI": 0.5},
    "Electronic---Synth-pop": {"POP": 1.0},
    "Electronic---Dance-pop": {"POP": 1.0},
    "Rock---Lo-Fi": {"ROCK": 0.5, "LOFI": 0.5},
    "Rock---Pop Rock": {"POP": 0.5, "ROCK": 0.5},
    "Funk / Soul---Disco": {"RNB": 0.5, "ELECTRONIC": 0.5},
}


def _fold(labels: list[str]) -> np.ndarray:
    """(styles x genres): how much of each style counts towards each genre."""
    m = np.zeros((len(labels), len(GENRES)))
    for i, label in enumerate(labels):
        share = SPLIT.get(label) or {FAMILY.get(label.split("---")[0], "OTHER"): 1.0}
        for g, w in share.items():
            m[i, GENRES.index(g)] = w
    return m


def excerpts(path: str) -> list[np.ndarray]:
    import librosa

    y, _ = librosa.load(path, sr=SR, mono=True)
    n = int(EXCERPT_S * SR)
    if len(y) == 0:
        raise ValueError("The file has no audio")
    if len(y) <= n * EXCERPTS:
        # Short input (or the app's own excerpts): every 30 s piece that has some length.
        pieces = [y[i:i + n] for i in range(0, len(y), n)]
        return [p for p in pieces if len(p) >= 5 * SR] or [y]
    # A whole song: evenly spaced, avoiding the intro and outro.
    starts = np.linspace(0.15 * len(y), 0.85 * len(y) - n, EXCERPTS).astype(int)
    return [y[s:s + n] for s in starts]


def features(y: np.ndarray) -> np.ndarray:
    from transformers.audio_utils import mel_filter_bank, spectrogram, window_function

    mel = mel_filter_bank(num_frequency_bins=N_FFT // 2 + 1, num_mel_filters=N_MELS, min_frequency=0,
                          max_frequency=SR / 2, sampling_rate=SR, norm="slaney", mel_scale="slaney")
    s = spectrogram(y, window=window_function(N_FFT, "hann"), frame_length=N_FFT, hop_length=HOP, power=2,
                    mel_filters=mel, min_value=1e-30, mel_floor=1e-30, pad_mode="constant").T
    s = np.log10(1 + s * 10000)[:FRAMES]
    s = np.pad(s, ((0, FRAMES - len(s)), (0, 0)))
    return ((s - MEAN) / (STD * 2)).astype(np.float32)


def load_model():
    from transformers import ASTForAudioClassification

    kw = {"revision": REVISION, "use_safetensors": True}
    try:
        return ASTForAudioClassification.from_pretrained(MODEL, local_files_only=True, **kw)
    except OSError:  # not cached yet: ~350 MB, once
        return ASTForAudioClassification.from_pretrained(MODEL, **kw)


def classify(path: str) -> dict:
    import torch

    t0 = time.time()
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    clips = excerpts(path)
    model = load_model().eval()
    labels = [model.config.id2label[i] for i in range(len(model.config.id2label))]
    x = torch.tensor(np.stack([features(c) for c in clips]))
    with torch.inference_mode():
        act = torch.sigmoid(model(input_values=x).logits).mean(0).numpy()

    # Squared activations: a few confident styles outweigh many faint ones.
    score = (act ** 2) @ _fold(labels)
    probs = score / max(score.sum(), 1e-9)
    scores = {g: round(float(p), 4) for g, p in zip(GENRES, probs)}
    sound = max(scores, key=scores.get)
    top = np.argsort(-act)[:4]
    return {
        "genre": sound if sound in APP_GENRES else "OTHER",
        "sound": sound,
        "confidence": scores[sound],
        "sure": scores[sound] >= MIN_CONFIDENCE,
        "styles": [{"style": labels[i].split("---")[-1], "family": labels[i].split("---")[0],
                    "score": round(float(act[i]), 3)} for i in top if act[i] >= 0.05],
        "scores": scores,
        "excerpts": len(clips),
        "seconds": round(time.time() - t0, 2),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument("input")
    parser.add_argument("--json", action="store_true", help="print the result as one JSON line")
    args = parser.parse_args()
    try:
        out = classify(args.input)
    except Exception as e:  # noqa: BLE001 - reported to the caller as JSON
        if args.json:
            print(json.dumps({"error": {"type": type(e).__name__, "message": str(e)}}))
        else:
            print(f"error: {e}", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(out))
    else:
        styles = ", ".join(f"{s['style']} {s['score']:.0%}" for s in out["styles"])
        print(f"{out['genre']} ({out['sound']}, {out['confidence']:.0%}) in {out['seconds']} s: {styles}")
        for g, p in sorted(out["scores"].items(), key=lambda kv: -kv[1]):
            print(f"  {g:<11} {p:.1%}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
