"""Tests for analyze.py's mixed sample (no separation, no API calls)."""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import analyze  # noqa: E402
from find_loop import STEM_NAMES  # noqa: E402

SR = 22050


def _stems(tmp_path: Path, amp: dict[str, float]) -> dict[str, Path]:
    t = np.arange(2 * SR) / SR
    paths = {}
    for i, s in enumerate(STEM_NAMES):
        tone = amp.get(s, 0.0) * np.sin(2 * np.pi * (110 * (i + 1)) * t)
        data = np.stack([tone, tone], axis=1) if s != "bass" else tone  # one mono stem
        paths[s] = tmp_path / f"{s}.wav"
        sf.write(str(paths[s]), data.astype(np.float32), SR, subtype="FLOAT")
    return paths


def test_mix_follows_the_levels(tmp_path):
    stems = _stems(tmp_path, {"drums": 0.5, "bass": 0.5, "vocals": 0.5})
    levels = {s: 1.0 for s in STEM_NAMES} | {"vocals": 0.0, "bass": 0.5}
    out = tmp_path / "loop_mix.wav"
    analyze._render_mix(stems, levels, 0.5, 1.5, out)

    mixed, sr = sf.read(str(out), always_2d=True)
    assert sr == SR and mixed.shape == (SR, 2)  # the cut is exact; the mono stem fills both channels
    assert abs(np.max(np.abs(mixed)) - analyze.MIX_PEAK) < 1e-3  # peak-normalised to -1 dBFS

    def level(hz):  # magnitude of one stem's tone in the mix
        spec = np.abs(np.fft.rfft(mixed[:, 0]))
        return spec[int(round(hz * len(mixed) / SR))]

    hz = {s: 110 * (i + 1) for i, s in enumerate(STEM_NAMES)}
    assert level(hz["vocals"]) < 1e-3 * level(hz["drums"])  # muted
    assert abs(level(hz["bass"]) / level(hz["drums"]) - 0.5) < 0.02  # half level


def test_quiet_mix_is_not_boosted_past_12_db(tmp_path):
    stems = _stems(tmp_path, {"drums": 0.01})
    out = tmp_path / "loop_mix.wav"
    analyze._render_mix(stems, {s: 1.0 for s in STEM_NAMES}, 0.0, 1.0, out)
    mixed, _ = sf.read(str(out), always_2d=True)
    assert abs(np.max(np.abs(mixed)) - 0.01 * analyze.MIX_MAX_BOOST) < 1e-3

    analyze._render_mix(stems, {s: 0.0 for s in STEM_NAMES}, 0.0, 1.0, out)  # everything muted: silence
    assert not np.any(sf.read(str(out))[0])
