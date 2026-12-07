"""Loop detection for Sonoscope.

Given a song, its six stems (from separate.py) and a genre, find the best
4 or 8 bar loop to sample and explain why.

Library use:
    from separate import separate_stems
    from find_loop import find_loop
    stems = separate_stems("song.mp3", "./job")
    result = find_loop("song.wav", stems, "HIP_HOP")
    result["best"]["start"], result["best"]["end"]   # seconds

The full pipeline (separate, find, cut the loop WAVs) is stems/analyze.py.
See README.md, "Loop detection", for how each step works and the return format.
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Callable

import numpy as np
import soundfile as sf

STEM_NAMES = ("vocals", "drums", "bass", "guitar", "piano", "other")

SR = 22050  # analysis rate: plenty for rhythm, chroma and energy
HOP = 512  # ~23 ms frames
MIN_BPM, MAX_BPM = 60.0, 180.0
LOOP_BARS = (4, 8)
LENGTH_TOLERANCE_S = 0.05
PIANO_TRUST = 0.6  # htdemucs_6s' piano stem is its weakest: discount it everywhere
REPEAT_SIMILARITY = 0.9  # two windows count as "the same material" at or above this

GENRES = ("ROCK", "HIP_HOP", "RNB", "LOFI", "POP", "JAZZ", "ELECTRONIC", "OTHER")
GENRE_LABEL = {
    "ROCK": "Rock",
    "HIP_HOP": "Hip-Hop",
    "RNB": "R&B",
    "LOFI": "Lo-Fi",
    "POP": "Pop",
    "JAZZ": "Jazz",
    "ELECTRONIC": "Electronic",
    "OTHER": "Other",
}
# Typical tempo per genre, used only to settle half/double-tempo ambiguity.
GENRE_TEMPO = {
    "ROCK": 120,
    "HIP_HOP": 90,
    "RNB": 85,
    "LOFI": 80,
    "POP": 110,
    "JAZZ": 120,
    "ELECTRONIC": 124,
    "OTHER": 110,
}

# How much each feature (all 0-1, higher = better) matters per genre.
# A candidate's score is 100 * sum(weight * feature) / sum(weights), times the
# loopability gate below. Every genre looks for a sample to build a new song on:
# a musical bed (chords, keys, guitar, bass) that loops cleanly, under which the
# producer adds their own drums. The genre sets the flavour of that bed.
WEIGHTS: dict[str, dict[str, float]] = {
    "HIP_HOP": {"harmony": 3, "bass": 2, "seam": 3, "low_vocals": 2.5, "repetition": 2, "steadiness": 1},
    "RNB": {"harmony": 3, "bass": 1.5, "seam": 2.5, "low_vocals": 2, "repetition": 1.5, "steadiness": 0.5, "calm": 0.5},
    "LOFI": {"harmony": 3, "piano": 1, "seam": 3, "low_vocals": 2, "steadiness": 1.5, "repetition": 1, "calm": 1},
    "POP": {"harmony": 2.5, "repetition": 3, "seam": 2.5, "energy": 1.5, "bass": 1, "low_vocals": 1},
    "ELECTRONIC": {"harmony": 2, "tight": 2, "steadiness": 2, "seam": 2.5, "repetition": 2, "bass": 1.5, "low_vocals": 1.5,
                   "energy": 1},
    "ROCK": {"guitar": 3, "bass": 1.5, "seam": 2.5, "energy": 1.5, "repetition": 1, "low_vocals": 1.5},
    "JAZZ": {"piano": 2, "bass": 2, "harmony": 2, "seam": 2, "low_vocals": 1.5, "repetition": 0.5, "calm": 0.5},
    "OTHER": {"harmony": 1.5, "bass": 1, "seam": 2, "repetition": 1, "low_vocals": 1, "steadiness": 1, "energy": 0.5},
}

# Loopability gate. A window must flow back into its own start (seam) and carry
# music to build on (bed: chords/keys/guitar or bass). Below these it's penalised
# down to a quarter of its score, so a vocal-only line, a drum break or a
# transition never wins while a real loop exists.
LOOP_SEAM = (0.4, 0.65)  # seam: no credit at the first value, full credit at the second
LOOP_BED = (0.15, 0.35)  # bed: same (separation bleed alone reaches ~0.1)
LOOP_FLOOR = 0.25


def _ramp(x: float, lo_hi: tuple[float, float]) -> float:
    lo, hi = lo_hi
    return float(min(1.0, max(0.0, (x - lo) / (hi - lo))))


def loopability(features: dict[str, float]) -> float:
    """0-1: how usable a window is as a loop to build on (1 = loops cleanly and carries music)."""
    return _ramp(features["seam"], LOOP_SEAM) * _ramp(features["bed"], LOOP_BED)


def is_loopable(features: dict[str, float]) -> bool:
    return features["seam"] >= LOOP_SEAM[0] and features["bed"] >= LOOP_BED[0]


# Phrases used to build the explanation, per feature that drove the pick.
PHRASE = {
    "drums_iso": "a clean, isolated drum pattern",
    "drums": "a solid drum groove",
    "bass": "a strong bass line",
    "harmony": "rich chords to build on",
    "guitar": "a prominent guitar riff",
    "piano": "warm keys",
    "vocals": "a catchy vocal hook",
    "low_vocals": "almost no vocals in the way",
    "repetition": "a motif that keeps coming back",
    "seam": "a seamless loop point",
    "steadiness": "steady energy from start to finish",
    "energy": "high energy",
    "calm": "a mellow, laid-back feel",
    "tight": "a tight, grid-locked rhythm",
}

# Suggested stem levels (0-1) for the sampled loop, per genre: what a producer
# in that genre usually keeps. Stems that are nearly silent in the loop are
# muted on top of this, so separation bleed doesn't come along.
MIX_PROFILE: dict[str, dict[str, float]] = {
    "HIP_HOP": {"vocals": 0.0, "drums": 0.0, "bass": 1.0, "guitar": 0.9, "piano": 0.7, "other": 0.9},
    "RNB": {"vocals": 0.0, "drums": 0.0, "bass": 0.9, "guitar": 1.0, "piano": 0.9, "other": 1.0},
    "LOFI": {"vocals": 0.0, "drums": 0.0, "bass": 0.8, "guitar": 1.0, "piano": 1.0, "other": 1.0},
    "POP": {"vocals": 0.4, "drums": 0.3, "bass": 0.9, "guitar": 0.9, "piano": 0.8, "other": 0.9},
    "ELECTRONIC": {"vocals": 0.0, "drums": 0.3, "bass": 1.0, "guitar": 0.8, "piano": 0.7, "other": 1.0},
    "ROCK": {"vocals": 0.0, "drums": 0.4, "bass": 1.0, "guitar": 1.0, "piano": 0.6, "other": 0.8},
    "JAZZ": {"vocals": 0.0, "drums": 0.3, "bass": 1.0, "guitar": 0.9, "piano": 1.0, "other": 0.9},
    "OTHER": {"vocals": 0.0, "drums": 0.3, "bass": 1.0, "guitar": 1.0, "piano": 0.8, "other": 1.0},
}
MIX_REASON = {
    "HIP_HOP": "Vocals and drums muted: a clean bed of chords and bass for your own drums",
    "RNB": "Vocals and drums muted: lush chords and bass, room for your drums and a singer",
    "LOFI": "Vocals and drums muted: keep the warm keys, add your own dusty drums",
    "ELECTRONIC": "Vocals muted, original drums low under your own: the synths and bass carry it",
    "ROCK": "Vocals muted, original drums low: the riff and bass lead",
    "JAZZ": "Vocals muted, original drums low: keys and bass up front",
    "POP": "Vocal hook kept low as a chop, original drums low under your own",
    "OTHER": "Vocals muted, original drums low: the music is the sample",
}
SILENT_PRESENCE = 0.08  # stems below this presence in the loop are muted (it's mostly bleed)


def _suggest_mix(genre: str, presence: dict[str, float]) -> tuple[dict[str, float], list[str]]:
    """Per-stem levels for the loop, and short notes explaining them."""
    mix = dict(MIX_PROFILE[genre])
    notes = [MIX_REASON[genre]]
    quiet = [s for s in STEM_NAMES if presence[s] < SILENT_PRESENCE and mix[s] > 0]
    for s in quiet:
        mix[s] = 0.0
    if quiet:
        notes.append("Muted because they're nearly silent here: " + ", ".join(quiet))
    if 0 < mix["piano"] < 1:
        notes.append("Piano kept lower: it's the least reliable stem")
    return {s: round(mix[s], 2) for s in STEM_NAMES}, notes


PITCHES = ("C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B")
# Albrecht & Shanahan (2013) key profiles, fit to pop/rock corpora. They weigh the
# third far more than Krumhansl-Kessler, which mislabels minor songs whose third
# is quieter than the root and fourth (common when the bass doubles the root).
KEY_MAJOR = np.array([0.238, 0.006, 0.111, 0.006, 0.137, 0.094, 0.016, 0.214, 0.009, 0.080, 0.008, 0.081])
KEY_MINOR = np.array([0.220, 0.006, 0.104, 0.123, 0.019, 0.103, 0.012, 0.214, 0.062, 0.022, 0.061, 0.052])


# --- Exceptions ---------------------------------------------------------------

class LoopDetectionError(Exception):
    """Base class for every error raised by this module."""


class UnsupportedGenreError(LoopDetectionError, ValueError):
    """The genre is not one of GENRES (or a UI label for one)."""


class StemFileError(LoopDetectionError, FileNotFoundError):
    """A stem or the mix is missing or cannot be read as audio."""


class StemMismatchError(LoopDetectionError, ValueError):
    """Stems (and the mix) disagree on sample rate or length."""


class TrackTooShortError(LoopDetectionError, ValueError):
    """The track cannot hold even one 4-bar loop."""


class NoBeatError(LoopDetectionError, ValueError):
    """No reliable beat was found (silence, noise, free time)."""


class LoopTimeoutError(LoopDetectionError, TimeoutError):
    """Analysis did not finish within the timeout."""


# --- Helpers ------------------------------------------------------------------

def normalize_genre(genre: str) -> str:
    """Accept Prisma enum values (HIP_HOP) and UI labels (Hip-Hop, R&B, Lo-Fi)."""
    key = str(genre).strip().upper().replace("&", "N").replace("-", "_").replace(" ", "_")
    key = {"R_N_B": "RNB", "RN_B": "RNB", "LO_FI": "LOFI", "HIPHOP": "HIP_HOP"}.get(key, key)
    if key not in GENRES:
        raise UnsupportedGenreError(f"Unsupported genre {genre!r}; expected one of {', '.join(GENRES)}")
    return key


class _Deadline:
    def __init__(self, seconds: float):
        self.end = time.monotonic() + seconds

    def check(self, step: str) -> None:
        if time.monotonic() > self.end:
            raise LoopTimeoutError(f"Loop detection timed out during {step}")


def _read(path: str | Path, what: str) -> tuple[np.ndarray, int]:
    """Read audio as mono float32 at its own rate."""
    p = Path(path)
    if not p.is_file():
        raise StemFileError(f"{what} not found: {p}")
    try:
        data, sr = sf.read(str(p), dtype="float32", always_2d=True)
    except Exception as e:  # soundfile raises its own error types for bad files
        raise StemFileError(f"Cannot read {what} ({p.name}): {e}") from e
    return data.mean(axis=1), sr


def _to_analysis_rate(y: np.ndarray, sr: int) -> np.ndarray:
    import librosa

    return y if sr == SR else librosa.resample(y, orig_sr=sr, target_sr=SR)


def _window_mean(cum: np.ndarray, f0: int, f1: int) -> float:
    """Mean of a frame series over [f0, f1) from its cumulative sum."""
    f1 = max(f1, f0 + 1)
    return float((cum[f1] - cum[f0]) / (f1 - f0))


def _cumsum(x: np.ndarray) -> np.ndarray:
    return np.concatenate([[0.0], np.cumsum(x, dtype=np.float64)])


def _cos(a: np.ndarray, b: np.ndarray) -> float:
    na, nb = np.linalg.norm(a), np.linalg.norm(b)
    if na < 1e-9 or nb < 1e-9:
        return 1.0 if na < 1e-9 and nb < 1e-9 else 0.0
    return float(np.dot(a, b) / (na * nb))


# --- Analysis steps -------------------------------------------------------------

def _pulse_strength(oenv: np.ndarray, bpms: np.ndarray) -> np.ndarray:
    """Normalised onset autocorrelation at each tempo's beat period (0-1)."""
    import librosa

    ac = librosa.autocorrelate(oenv - oenv.mean())
    if len(ac) < 3 or ac[0] <= 0:
        return np.zeros_like(bpms)
    ac = np.clip(ac / ac[0], 0.0, None)
    return np.interp(60.0 * SR / HOP / bpms, np.arange(len(ac)), ac, right=0.0)


def _pick_tempo(oenv: np.ndarray, body_oenv: np.ndarray, genre: str) -> tuple[float, float]:
    """Return (bpm, pulse clarity 0-1).

    Scans the onset autocorrelation over 60-180 BPM and takes the strongest
    peak. Its half and double tempos then compete on the kick/snare band
    (`body_oenv`, below ~1.5 kHz): people hear tempo from kick and snare, while
    hi-hats on 8ths make double tempo look as strong as the real one. A soft
    genre prior (one octave wide) breaks near-ties; a 3:2 cousin never competes.
    """
    bpms = np.arange(MIN_BPM, MAX_BPM + 0.25, 0.25)
    strength = _pulse_strength(oenv, bpms)
    body = _pulse_strength(body_oenv, bpms)
    peaks = [i for i in range(1, len(bpms) - 1) if strength[i] >= strength[i - 1] and strength[i] >= strength[i + 1]]
    if not peaks:
        return 0.0, 0.0
    # The strongest peak is the pulse. Only its half/double siblings compete with
    # it, and the genre prior picks among those; a 3:2 cousin never can.
    top = max(peaks, key=lambda i: strength[i])

    def near_peak(target: float) -> int | None:
        close = [i for i in peaks if abs(bpms[i] - target) <= 0.03 * target]
        return max(close, key=lambda i: strength[i]) if close else None

    family = [i for i in (near_peak(bpms[top] / 2), top, near_peak(bpms[top] * 2)) if i is not None]
    prior = np.exp(-0.5 * (np.log2(bpms / GENRE_TEMPO[genre]) / 1.0) ** 2)
    best = max(family, key=lambda i: body[i] * prior[i])
    return float(bpms[best]), float(strength[best])


def _attack_time(y: np.ndarray, t: float, search: float = 0.06) -> float:
    """Exact transient time near t: the sharpest rise in a 2 ms energy envelope.

    Onset frames are 23 ms wide and peak just after the hit; this moves a loop
    boundary onto the hit itself so the loop starts on the transient, not after it.
    """
    lo, hi = max(0, int((t - search) * SR)), min(len(y), int((t + search) * SR))
    seg = y[lo:hi]
    win = max(1, int(0.002 * SR))
    if len(seg) < 4 * win:
        return t
    env = np.sqrt(np.convolve(seg.astype(np.float64) ** 2, np.ones(win) / win, mode="same"))
    # Leading edge of the window's biggest event: from its peak, walk back to
    # where the energy first rose 30% of the way up from the quiet before it.
    # (Taking the sharpest rise instead is fooled by the flicker inside noisy
    # hits such as snares, landing 10+ ms into the hit.)
    p = int(np.argmax(env))
    base = float(env[: p + 1].min())
    if env[p] < 1e-6 or env[p] < 2.0 * base:
        return t  # no clear transient: keep the beat grid time
    threshold = base + 0.3 * (env[p] - base)
    # Walk back past brief dips inside the hit; stop only at a quiet gap of >= 3 ms.
    gap = max(1, int(0.003 * SR))
    i, quiet = p, 0
    while i > 0:
        quiet = quiet + 1 if env[i - 1] < threshold else 0
        if quiet >= gap:
            return (lo + i - 1 + gap) / SR
        i -= 1
    return (lo + max(0, i)) / SR


SNAP_TOLERANCE = 0.025  # a click moves onto a real kick/snare hit only this close to the grid


def _snap_beats(t0: float, p: float, count: int, hits: np.ndarray) -> list[float]:
    """Beat times on the fitted grid, each moved onto the real kick/snare hit
    within SNAP_TOLERANCE of it, so the metronome follows the song's groove."""
    out = []
    for i in range(count):
        g = t0 + i * p
        j = int(np.searchsorted(hits, g))
        near = hits[max(0, j - 1):j + 1]
        h = float(near[np.argmin(np.abs(near - g))]) if len(near) else g
        out.append(h if abs(h - g) <= SNAP_TOLERANCE else g)
    return out


def _fit_grid(tracked: np.ndarray, hits: np.ndarray, period: float) -> tuple[float, float] | None:
    """Fit beat_time = t0 + i * p through the drum hits nearest each tracked beat.

    `tracked` are the beat-tracker's times for i = 0, 1, 2, ...; `hits` are
    kick/snare attack times. A straight line through all of them gives a loop
    that is exactly a whole number of beats and sits on the music from start to
    end, instead of trusting the two transients at its edges (one hi-hat in the
    wrong place there makes the loop a few tens of ms short and the seam stutter).
    Returns (t0, p), or None when too few beats have a clear hit.
    """
    tol = min(0.07, 0.3 * period)
    need = max(4, int(0.5 * len(tracked)))
    idx, ts = [], []
    for i, tb in enumerate(tracked):
        j = int(np.searchsorted(hits, tb))
        near = hits[max(0, j - 1):j + 1]
        if len(near):
            h = float(near[np.argmin(np.abs(near - tb))])
            if abs(h - tb) <= tol:
                idx.append(i)
                ts.append(h)
    if len(idx) < need:
        return None
    x, y = np.array(idx, dtype=float), np.array(ts)
    for _ in range(4):  # drop syncopated/flammed hits, refit
        p, t0 = np.polyfit(x, y, 1)
        keep = np.abs(y - (t0 + p * x)) <= 0.025
        if keep.all():
            break
        if keep.sum() < need:
            return None
        x, y = x[keep], y[keep]
    if abs(p / period - 1) > 0.03:
        return None
    return float(t0), float(p)


def _regularize(beats: np.ndarray) -> np.ndarray:
    """Fill single missed beats and drop doubled ones, so every 4th beat stays a downbeat."""
    if len(beats) < 3:
        return beats
    ibi = float(np.median(np.diff(beats)))
    out = [int(beats[0])]
    for b in beats[1:]:
        gap = b - out[-1]
        if gap < 0.6 * ibi:
            continue  # a doubled beat
        k = int(round(gap / ibi))
        prev = out[-1]
        for j in range(1, k):  # missed beats: fill them in evenly
            out.append(int(round(prev + gap * j / k)))
        out.append(int(b))
    return np.array(out, dtype=int)


def _key(chroma: np.ndarray) -> str:
    profile = chroma.sum(axis=1)
    if profile.max() <= 0:
        return "unknown"
    best, best_r = "C major", -2.0
    for tonic in range(12):
        for mode, template in (("major", KEY_MAJOR), ("minor", KEY_MINOR)):
            r = np.corrcoef(profile, np.roll(template, tonic))[0, 1]
            if r > best_r:
                best, best_r = f"{PITCHES[tonic]} {mode}", r
    return best


# --- Public API -----------------------------------------------------------------

def find_loop(
    mix_path: str | Path,
    stems: dict[str, str],
    genre: str,
    top_k: int = 3,
    timeout: float = 120,
    *,
    on_stage: Callable[[str], None] | None = None,
    context: dict | None = None,
) -> dict:
    """Find the best 4 or 8 bar loop in the mix for the given genre.

    `stems` maps vocals, drums, bass, guitar, piano, other to WAV paths that
    match the mix (as returned by separate_stems). `on_stage` is called with
    "beats", "scoring" and "matching" as analysis progresses.

    Returns {bpm, key, genre, duration, best, candidates}; see README.md.
    If `context` is a dict, it is filled with every scored window and the
    bar-by-bar measurements, for loop_agent.py to reason over.
    Raises a LoopDetectionError subclass on any failure; never returns a
    partial result.
    """
    import librosa

    deadline = _Deadline(timeout)
    genre = normalize_genre(genre)
    stage = on_stage or (lambda _s: None)

    # 1. Load and validate.
    missing = [s for s in STEM_NAMES if s not in stems]
    if missing:
        raise StemFileError(f"Missing stems: {', '.join(missing)}")
    mix_raw, mix_sr = _read(mix_path, "mix")
    raw = {s: _read(stems[s], f"{s} stem") for s in STEM_NAMES}
    rates = {sr for _, sr in raw.values()}
    if len(rates) > 1:
        raise StemMismatchError(f"Stems have different sample rates: {sorted(rates)}")
    stem_sr = rates.pop()
    lengths = {s: len(y) / stem_sr for s, (y, _) in raw.items()}
    duration = len(mix_raw) / mix_sr
    for s, d in lengths.items():
        if abs(d - duration) > LENGTH_TOLERANCE_S:
            raise StemMismatchError(f"{s} stem is {d:.2f}s but the mix is {duration:.2f}s")
    if duration < 4 * 4 * 60 / MAX_BPM:
        raise TrackTooShortError(f"Track is {duration:.1f}s; too short for a 4-bar loop")
    deadline.check("loading")

    stage("beats")
    mix = _to_analysis_rate(mix_raw, mix_sr)
    y = {s: _to_analysis_rate(raw[s][0], stem_sr) for s in STEM_NAMES}
    n = min(len(mix), *(len(v) for v in y.values()))
    mix = mix[:n]
    y = {s: v[:n] for s, v in y.items()}
    if float(np.max(np.abs(mix))) < 1e-4:
        raise NoBeatError("The track is silent")

    # 2. Frame-level energy per stem and the mix.
    rms = {s: librosa.feature.rms(y=y[s], hop_length=HOP)[0] for s in STEM_NAMES}
    mix_rms = librosa.feature.rms(y=mix, hop_length=HOP)[0]
    n_frames = len(mix_rms)
    deadline.check("energy")

    # 3. Tempo and beats. The drums stem gives the cleanest pulse when it has real content.
    drums_ratio = float(rms["drums"].mean() / (mix_rms.mean() + 1e-9))
    beat_src = y["drums"] if drums_ratio > 0.15 else mix
    oenv = librosa.onset.onset_strength(y=beat_src, sr=SR, hop_length=HOP)
    mix_oenv = oenv if beat_src is mix else librosa.onset.onset_strength(y=mix, sr=SR, hop_length=HOP)
    body_oenv = librosa.onset.onset_strength(y=beat_src, sr=SR, hop_length=HOP, fmax=1500, n_mels=64)
    bpm, clarity = _pick_tempo(oenv, body_oenv, genre)
    if bpm <= 0 or clarity < 0.05:
        raise NoBeatError("No steady beat found")
    _, beat_frames = librosa.beat.beat_track(
        onset_envelope=oenv, sr=SR, hop_length=HOP, bpm=bpm, tightness=200, trim=False
    )
    beat_frames = np.asarray(beat_frames, dtype=int)
    # The tracker smooths for tempo stability and can sit a frame or three off
    # the actual hit (worst at the start of a track). Snap each beat to the
    # strongest onset within ±2 frames (~46 ms) so loops start on the transient.
    snapped = []
    for f in beat_frames:
        lo, hi = max(0, f - 2), min(len(oenv), f + 3)
        snapped.append(lo + int(np.argmax(oenv[lo:hi])) if hi > lo else f)
    beat_frames = np.unique(np.array(snapped, dtype=int))
    # Beats before the music starts are the tracker extrapolating into silence.
    first_onset = int(np.argmax(oenv > 0.3 * oenv.max()))
    beat_frames = _regularize(beat_frames[beat_frames >= first_onset - 2])
    if len(beat_frames) < 16:
        raise NoBeatError("Too few beats found to place a loop")
    beat_times = librosa.frames_to_time(beat_frames, sr=SR, hop_length=HOP)
    deadline.check("beat tracking")

    # 4. Downbeats: the bar phase whose beats carry the strongest low-end accents.
    low_src = y["drums"] if drums_ratio > 0.15 else mix
    low_oenv = librosa.onset.onset_strength(y=low_src, sr=SR, hop_length=HOP, fmax=200, n_mels=32)
    bass_oenv = librosa.onset.onset_strength(y=y["bass"], sr=SR, hop_length=HOP, fmax=300, n_mels=32)
    def best_phase(frames: np.ndarray) -> tuple[int, float]:
        scores = [low_oenv[frames[p::4]].mean() + 0.5 * bass_oenv[frames[p::4]].mean() for p in range(4)]
        return int(np.argmax(scores)), float(max(scores))

    phase, accent = best_phase(beat_frames)
    # Trackers sometimes lock onto the backbeat (snares on 2 and 4), most often
    # when they settle on half tempo. If the grid shifted by half a beat carries
    # clearly stronger kicks, that shifted grid is the real one.
    offbeats = (beat_frames[:-1] + beat_frames[1:]) // 2
    off_phase, off_accent = best_phase(offbeats)
    if off_accent > 1.15 * accent:
        beat_frames, phase = offbeats, off_phase
        beat_times = librosa.frames_to_time(beat_frames, sr=SR, hop_length=HOP)
    downbeats = beat_frames[phase::4]
    n_bars = len(downbeats) - 1  # bars that end on a detected downbeat
    if n_bars < 4:
        raise TrackTooShortError("Not enough complete bars for a 4-bar loop")
    # Report the tempo of the bar grid itself, so bars * 4 * 60 / bpm matches loop lengths.
    bpm = float(4 * 60.0 * n_bars / (beat_times[phase + 4 * n_bars] - beat_times[phase]))

    # Downbeat times, refined from frame resolution to the actual transient
    # (the fallback when a loop's beat grid can't be fitted, see below).
    downbeat_times = np.array([_attack_time(beat_src, float(t)) for t in beat_times[phase::4]])

    # Kick/snare attacks, for fitting each loop's beat grid. A zero-phase
    # low-pass keeps hi-hats (sharp but bright) from being taken for the beat.
    from scipy.signal import butter, sosfiltfilt

    body = sosfiltfilt(butter(4, 1500, btype="low", fs=SR, output="sos"), beat_src).astype(np.float32)
    hit_frames = librosa.onset.onset_detect(onset_envelope=body_oenv, sr=SR, hop_length=HOP)
    if len(hit_frames):
        hit_frames = hit_frames[body_oenv[hit_frames] >= np.percentile(body_oenv[hit_frames], 30)]
    hits = np.sort([_attack_time(body, float(t), search=0.03) for t in librosa.frames_to_time(hit_frames, sr=SR, hop_length=HOP)])
    beat_period = 60.0 / bpm

    # 5. Key, from everything but the drums.
    harmonic = y["vocals"] * 0.5 + y["bass"] + y["guitar"] + y["piano"] * PIANO_TRUST + y["other"]
    chroma = librosa.feature.chroma_cqt(y=harmonic, sr=SR, hop_length=HOP)
    key = _key(chroma)
    deadline.check("key detection")

    stage("scoring")
    # 6. Bar features for repetition: per beat, chroma (what's played) + a
    #    4-step onset pattern (how it's played).
    beat_bounds = np.append(beat_frames, min(n_frames - 1, beat_frames[-1] + int(np.median(np.diff(beat_frames)))))
    beat_chroma, beat_rhythm = [], []
    for i in range(len(beat_frames)):
        f0, f1 = beat_bounds[i], max(beat_bounds[i] + 1, beat_bounds[i + 1])
        beat_chroma.append(chroma[:, f0:f1].mean(axis=1))
        steps = np.linspace(f0, f1, 5)[:4].astype(int)
        beat_rhythm.append(mix_oenv[np.clip(steps, 0, len(mix_oenv) - 1)])
    beat_chroma = np.array(beat_chroma)
    beat_rhythm = np.array(beat_rhythm)
    bar_chroma = np.array([beat_chroma[phase + 4 * k: phase + 4 * k + 4].ravel() for k in range(n_bars)])
    bar_rhythm = np.array([beat_rhythm[phase + 4 * k: phase + 4 * k + 4].ravel() for k in range(n_bars)])

    def unit(m: np.ndarray) -> np.ndarray:
        return m / (np.linalg.norm(m, axis=1, keepdims=True) + 1e-9)

    bar_sim = 0.6 * (unit(bar_chroma) @ unit(bar_chroma).T) + 0.4 * (unit(bar_rhythm) @ unit(bar_rhythm).T)
    bar_energy = np.array([mix_rms[downbeats[k]:max(downbeats[k] + 1, downbeats[k + 1])].mean() for k in range(n_bars)])
    deadline.check("repetition map")

    # 7. Score every 4- and 8-bar window that starts on a downbeat.
    cum = {s: _cumsum(rms[s]) for s in STEM_NAMES}
    cum_mix = _cumsum(mix_rms)
    p95 = {s: float(np.percentile(rms[s], 95)) + 1e-6 for s in STEM_NAMES}
    mix_p90 = float(np.percentile(mix_rms, 90)) + 1e-6
    grid_steps = 4  # 16th notes

    def window_sim(a: int, b: int, length: int) -> float:
        return float(np.mean([bar_sim[a + j, b + j] for j in range(length)]))

    candidates = []
    for length in LOOP_BARS:
        for b in range(0, n_bars - length + 1):
            f0, f1 = int(downbeats[b]), int(downbeats[b + length])
            energy_s = {s: _window_mean(cum[s], f0, f1) for s in STEM_NAMES}
            total = sum(energy_s.values()) + 1e-9
            share = {s: energy_s[s] / total for s in STEM_NAMES}
            presence = {s: min(1.0, energy_s[s] / p95[s]) for s in STEM_NAMES}
            if presence["drums"] < 0.05 and presence["bass"] < 0.05 and presence["other"] < 0.05 and share["vocals"] < 0.05:
                continue  # silence

            # Repetition: other non-overlapping places where the same material recurs.
            others = [(window_sim(b, c, length), c) for c in range(0, n_bars - length + 1) if abs(c - b) >= length]
            repeats, taken = 1, []
            for sim, c in sorted(others, reverse=True):
                if sim < REPEAT_SIMILARITY:
                    break
                if all(abs(c - t) >= length for t in taken):
                    taken.append(c)
                    repeats += 1
            best_other = max((s for s, _ in others), default=0.0)
            repetition = 0.7 * min(1.0, (repeats - 1) / 4) + 0.3 * max(0.0, best_other)

            # Seam: does the loop flow back into its start as naturally as the song flows on?
            seam_parts = []
            if b + length < n_bars:
                seam_parts.append(max(0.0, bar_sim[b + length, b]))
            if b > 0:
                seam_parts.append(max(0.0, bar_sim[b - 1, b + length - 1]))
            last_beat = slice(int(beat_frames[phase + 4 * (b + length) - 1]), f1)
            first_beat = slice(f0, int(beat_frames[phase + 4 * b + 1]))
            e_last, e_first = float(mix_rms[last_beat].mean()), float(mix_rms[first_beat].mean())
            seam_parts.append(1.0 - abs(e_last - e_first) / (max(e_last, e_first) + 1e-9))
            seam = float(np.mean(seam_parts))

            seg_energy = bar_energy[b:b + length]
            steadiness = float(1.0 - min(1.0, seg_energy.std() / (seg_energy.mean() + 1e-9)))
            energy = min(1.0, _window_mean(cum_mix, f0, f1) / mix_p90)

            # Tightness: share of onset energy that lands on the 16th-note grid.
            win_beats = beat_frames[phase + 4 * b: phase + 4 * (b + length) + 1]
            grid = np.concatenate([np.linspace(win_beats[i], win_beats[i + 1], grid_steps + 1)[:-1] for i in range(len(win_beats) - 1)]).astype(int)
            near = np.zeros(f1 - f0, dtype=bool)
            for g in grid:
                near[max(0, g - 1 - f0):max(0, g + 2 - f0)] = True
            seg_on = mix_oenv[f0:f1]
            tight = float(seg_on[near[:len(seg_on)]].sum() / (seg_on.sum() + 1e-9)) if len(seg_on) else 0.0

            harmony_presence = sorted([presence["guitar"], presence["piano"] * PIANO_TRUST, presence["other"]], reverse=True)
            harmony = float(np.mean(harmony_presence[:2]))
            features = {
                "drums": presence["drums"],
                "drums_iso": min(1.0, share["drums"] / 0.5),
                "bass": presence["bass"],
                "guitar": presence["guitar"],
                "piano": presence["piano"] * PIANO_TRUST,
                "harmony": harmony,
                # Music to build on (not drums, not vocals): chords/keys/guitar, or a bass line.
                "bed": max(harmony_presence[0], 0.8 * presence["bass"]),
                "vocals": presence["vocals"],
                "low_vocals": 1.0 - min(1.0, share["vocals"] / 0.4),
                "repetition": repetition,
                "seam": seam,
                "steadiness": steadiness,
                "energy": energy,
                "calm": 1.0 - energy,
                "tight": tight,
            }
            # Exact loop bounds: the fitted beat grid if there is one, else the downbeats.
            # The loop starts on beat 1's real hit (so its transient is never cut) and
            # is exactly a whole number of fitted beats long. Clicks follow the hits.
            n_beats = 4 * length
            fit = _fit_grid(beat_times[phase + 4 * b: phase + 4 * (b + length) + 1], hits, beat_period)
            if fit:
                # n_beats + 1: the extra one is the next bar's downbeat, where the loop
                # ends. Ending on its real kick (kick to kick) keeps the seam clean
                # even when the kicks aren't perfectly evenly spaced.
                snapped = _snap_beats(fit[0], fit[1], n_beats + 1, hits)
                clicks = snapped[:n_beats]
                loop_start, loop_end = snapped[0], snapped[n_beats]
            else:
                loop_start, loop_end = float(downbeat_times[b]), float(downbeat_times[b + length])
                step = (loop_end - loop_start) / n_beats
                clicks = [loop_start + i * step for i in range(n_beats)]
            candidates.append({
                "bar": b, "bars": length, "f0": f0, "f1": f1,
                "start": loop_start,
                "end": loop_end,
                "beats": [t - loop_start for t in clicks],
                "repeats": repeats, "share": share, "presence": presence, "features": features,
            })
        deadline.check("scoring")
    if not candidates:
        raise NoBeatError("No audible loop candidates")

    stage("matching")
    # 8. Genre weighting, then keep distinct sections (no overlapping picks).
    weights = WEIGHTS[genre]
    wsum = sum(weights.values())
    for c in candidates:
        contrib = {f: w * c["features"][f] for f, w in weights.items()}
        c["contrib"] = contrib
        gate = LOOP_FLOOR + (1 - LOOP_FLOOR) * loopability(c["features"])
        c["score"] = 100.0 * gate * sum(contrib.values()) / wsum
    candidates.sort(key=lambda c: (c["score"], c["repeats"], c["bars"]), reverse=True)
    picked: list[dict] = []
    for c in candidates:
        overlaps = any(min(c["end"], p["end"]) - max(c["start"], p["start"]) > 0.5 * min(c["end"] - c["start"], p["end"] - p["start"]) for p in picked)
        if not overlaps:
            picked.append(c)
        if len(picked) == max(1, top_k):
            break

    if context is not None:
        context.update({
            "candidates": candidates,  # every 4/8-bar window, best rule score first
            "n_bars": n_bars,
            "bar_times": [float(t) for t in downbeat_times[:n_bars + 1]],
            "bar_energy": (bar_energy / (bar_energy.max() + 1e-9)).tolist(),
            "bar_presence": {
                s: [min(1.0, _window_mean(cum[s], int(downbeats[k]), int(downbeats[k + 1])) / p95[s]) for k in range(n_bars)]
                for s in STEM_NAMES
            },
            "bar_sim": bar_sim,
        })
    out = [_describe(c, genre) for c in picked]
    return {
        "bpm": round(bpm, 1),
        "key": key,
        "genre": genre,
        "duration": round(duration, 3),
        "best": out[0],
        "candidates": out,
    }


def _describe(c: dict, genre: str) -> dict:
    """Public shape of one candidate, with its explanation."""
    f, share = c["features"], c["share"]
    ranked = sorted(c["contrib"].items(), key=lambda kv: kv[1], reverse=True)
    # Lead with the music the producer is getting (chords, bass, ...), then the strongest other trait.
    music = [k for k, v in ranked if k in ("harmony", "guitar", "piano", "bass") and v > 0][:1]
    picks = music + [k for k, _ in ranked if k not in ("repetition", *music)][:2 - len(music)]
    traits = " and ".join(PHRASE[k] for k in picks) if picks else "a balanced mix"
    label = GENRE_LABEL[genre]
    if c["repeats"] > 1:
        reason = f"This section repeats {c['repeats']} times and has {traits}, a strong {label} pick."
    else:
        reason = f"This section has {traits}, a strong {label} pick."

    reasons = []
    reasons.append("Loops cleanly: no jump at the seam" if f["seam"] >= 0.7 else "Starts on a downbeat")
    if c["repeats"] > 1:
        reasons.append(f"Repeats {c['repeats']} times in the song")
    if share["vocals"] < 0.1:
        reasons.append("Low vocal bleed" + (" in the drum stem" if f["drums"] > 0.5 else ""))
    elif f["vocals"] > 0.6:
        reasons.append("Carries the vocal hook")
    if f["tight"] > 0.8 and genre in ("ELECTRONIC", "HIP_HOP"):
        reasons.append("Locked tightly to the grid")
    if f["steadiness"] > 0.8 and len(reasons) < 4:
        reasons.append(f"Energy matches typical {label} arrangements")

    mix, mix_notes = _suggest_mix(genre, c["presence"])
    loop_stems = [s for s in sorted(share, key=share.get, reverse=True)
                  if share[s] >= (0.25 if s == "piano" else 0.12) and c["presence"][s] >= 0.15]
    return {
        "start": round(c["start"], 3),
        "end": round(c["end"], 3),
        "bars": c["bars"],
        "score": int(round(c["score"])),
        "repeats": c["repeats"],
        "reason": reason,
        "reasons": reasons[:4],
        "loop_stems": [s.upper() for s in loop_stems] or ["OTHER"],
        # Metronome click times within the loop (seconds from its start), one per beat.
        "beats": [round(t, 4) for t in c["beats"]],
        # Suggested level per stem (0 = muted, 1 = full) and why.
        "mix": mix,
        "mix_notes": mix_notes,
    }
