"""Synthetic multitrack songs with known tempo, key and sections, for tests."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
STEMS = ("vocals", "drums", "bass", "guitar", "piano", "other")

# A minor: Am - Dm - E - Am. E major's G♯ marks it as A minor, not C major.
CHORDS = [(57, 60, 64), (62, 65, 69), (64, 68, 71), (57, 60, 64)]
BASS_NOTES = [45, 50, 52, 45]


def _hz(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


def _tone(freqs, dur: float, amp: float) -> np.ndarray:
    t = np.arange(int(dur * SR)) / SR
    env = np.minimum(1, t / 0.01) * np.exp(-t * 1.5)
    return amp * env * sum(np.sin(2 * np.pi * f * t) for f in freqs) / len(freqs)


def _kick(amp: float) -> np.ndarray:
    t = np.arange(int(0.25 * SR)) / SR
    f = 50 + 100 * np.exp(-t * 30)
    return amp * np.exp(-t * 18) * np.sin(2 * np.pi * np.cumsum(f) / SR)


def _noise_hit(dur: float, amp: float, decay: float, seed: int, bright: bool = False) -> np.ndarray:
    """Snare-like noise burst; `bright` high-passes it (a hi-hat lives above ~5 kHz)."""
    rng = np.random.default_rng(seed)
    t = np.arange(int(dur * SR)) / SR
    noise = rng.standard_normal(len(t) + 3)
    if bright:
        noise = np.diff(noise, n=3) / 8  # third difference: a steep high-pass
    return amp * np.exp(-t * decay) * noise[: len(t)]


def _add(dst: np.ndarray, src: np.ndarray, at: float) -> None:
    i = int(round(at * SR))
    if i >= len(dst):
        return
    n = min(len(src), len(dst) - i)
    dst[i:i + n] += src[:n]


def make_song(
    path_dir: Path,
    bpm: float = 92.0,
    bars: int = 16,
    offset: float = 0.37,
    sections: list[str] | None = None,
) -> dict:
    """Write mix.wav and <stem>.wav into path_dir. Returns the ground truth.

    `sections` gives one style per 4-bar block: "full" (drums + bass + chords),
    "drums" (loud drums only, faint pad), or "harmonic" (chords + bass, soft hats).
    """
    path_dir.mkdir(parents=True, exist_ok=True)
    beat = 60.0 / bpm
    bar = 4 * beat
    sections = sections or ["full"] * max(1, bars // 4)
    total = offset + bars * bar + 1.0
    tracks = {s: np.zeros(int(total * SR), dtype=np.float64) for s in STEMS}

    for b in range(bars):
        style = sections[min(b // 4, len(sections) - 1)]
        t0 = offset + b * bar
        chord, root = CHORDS[b % 4], BASS_NOTES[b % 4]
        drum_amp = {"full": 0.8, "drums": 1.0, "harmonic": 0.12}[style]
        harm_amp = {"full": 0.25, "drums": 0.03, "harmonic": 0.45}[style]
        for k in range(4):
            tb = t0 + k * beat
            if k in (0, 2):
                _add(tracks["drums"], _kick(drum_amp * (1.0 if k == 0 else 0.55)), tb)
            else:
                _add(tracks["drums"], _noise_hit(0.15, drum_amp * 0.5, 25, b * 4 + k), tb)
            for h in (0, 0.5):
                _add(tracks["drums"], _noise_hit(0.04, drum_amp * 0.15, 90, 1000 + b * 8 + k * 2 + int(h * 2), bright=True), tb + h * beat)
        _add(tracks["other"], _tone([_hz(m) for m in chord], bar, harm_amp), t0)
        _add(tracks["guitar"], _tone([_hz(m + 12) for m in chord], bar, harm_amp * 0.5), t0)
        _add(tracks["bass"], _tone([_hz(root)], bar * 0.95, harm_amp * 1.2), t0)

    mix = sum(tracks.values())
    peak = np.max(np.abs(mix)) or 1.0
    scale = 0.9 / peak
    paths = {}
    for s, x in tracks.items():
        p = path_dir / f"{s}.wav"
        sf.write(p, np.stack([x * scale] * 2, axis=1), SR, subtype="PCM_16")
        paths[s] = str(p)
    mix_path = path_dir / "mix.wav"
    sf.write(mix_path, np.stack([mix * scale] * 2, axis=1), SR, subtype="PCM_16")
    return {
        "mix": str(mix_path),
        "stems": paths,
        "bpm": bpm,
        "bar": bar,
        "offset": offset,
        "key": "A minor",
        "sections": sections,
        "downbeats": [offset + k * bar for k in range(bars + 1)],
    }
