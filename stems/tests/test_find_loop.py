"""Checks for find_loop.py and analyze.py.

The find_loop tests use synthetic multitracks with a known tempo, key and
downbeats (tests/synth.py), so they need no Demucs and run in seconds. The
CLI tests run the real pipeline on a short synthetic clip (~15 s of CPU).
Set SONOSCOPE_TEST_AUDIO=/path/to/song.mp3 to also run a real song.
"""

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

STEMS_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(STEMS_DIR))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import find_loop as fl  # noqa: E402
from find_loop import (  # noqa: E402
    LoopTimeoutError,
    NoBeatError,
    StemFileError,
    StemMismatchError,
    TrackTooShortError,
    UnsupportedGenreError,
    find_loop,
)
from synth import STEMS, make_key_song, make_song  # noqa: E402

DOWNBEAT_TOLERANCE_S = 0.05


@pytest.fixture(scope="module")
def song(tmp_path_factory):
    """16 bars at 92 BPM in A minor, starting 0.37 s in."""
    return make_song(tmp_path_factory.mktemp("song"), bpm=92, bars=16, offset=0.37)


@pytest.fixture(scope="module")
def sectioned(tmp_path_factory):
    """8 bars of loud drums, then 8 bars of chords + bass with soft hats."""
    return make_song(
        tmp_path_factory.mktemp("sectioned"), bpm=92, bars=16, offset=0.37,
        sections=["drums", "drums", "harmonic", "harmonic"],
    )


def nearest_downbeat_error(t: float, truth: dict) -> float:
    return min(abs(t - d) for d in truth["downbeats"])


# --- Tempo, key, bars ---------------------------------------------------------

def test_tempo_key_and_loop_grid(song):
    r = find_loop(song["mix"], song["stems"], "HIP_HOP")
    assert abs(r["bpm"] - 92) <= 1
    assert r["key"] == "A minor"
    assert r["genre"] == "HIP_HOP"
    assert 1 <= len(r["candidates"]) <= 3
    assert r["best"] == r["candidates"][0]
    for c in r["candidates"]:
        assert c["bars"] in (4, 8)
        assert nearest_downbeat_error(c["start"], song) <= DOWNBEAT_TOLERANCE_S
        expected = c["bars"] * song["bar"]
        assert abs((c["end"] - c["start"]) - expected) <= 0.01 * expected
        assert 0 <= c["score"] <= 100
        assert c["repeats"] >= 1
        assert c["reason"] and 2 <= len(c["reasons"]) <= 4
        assert set(c["loop_stems"]) <= {"VOCALS", "DRUMS", "BASS", "GUITAR", "PIANO", "OTHER"}
        # The score's breakdown for the result page: every factor the genre weighs,
        # weights summing to 1, ranked against the other windows.
        assert c["considered"] > 1
        assert {"seam", "unity", "phrase", "harmony"} <= {f["key"] for f in c["factors"]}
        assert abs(sum(f["weight"] for f in c["factors"]) - 1) < 0.01
        assert all(0 <= f["value"] <= 1 and 0 <= f["beats"] <= 1 and f["label"] for f in c["factors"])


# Keys picked to hit both spellings (flats in major, sharps in minor), and
# keys whose relative / subdominant neighbour is the classic wrong answer.
@pytest.mark.parametrize(
    "tonic,mode,expected",
    [
        (0, "major", "C major"),
        (7, "major", "G major"),
        (3, "major", "E♭ major"),
        (1, "major", "D♭ major"),
        (9, "minor", "A minor"),
        (6, "minor", "F♯ minor"),
        (0, "minor", "C minor"),
        (10, "minor", "B♭ minor"),
    ],
)
def test_key_from_the_chords(tmp_path, tonic, mode, expected):
    """I-V-vi-IV and i-VI-III-VII share their notes with the relative key:
    only the chords (what the bass sits under, where phrases start) tell them apart."""
    truth = make_key_song(tmp_path, tonic, mode, bpm=100, bars=12)
    assert find_loop(truth["mix"], truth["stems"], "POP")["key"] == expected


@pytest.mark.parametrize("bpm,pickup", [(84, 0), (100, 2), (128, 3)])
def test_song_grid_follows_the_beats(tmp_path, bpm, pickup):
    """The whole-song grid: every beat within 15 ms of a true beat, none missed,
    and the downbeat index lands on bar 1, not on the pickup."""
    truth = make_key_song(tmp_path, 7, "major", bpm=bpm, bars=12, offset=0.43, pickup=pickup)
    grid = find_loop(truth["mix"], truth["stems"], "POP")["grid"]
    beats = np.array(grid["beats"])
    true_beats = np.array(truth["beats"])
    assert np.all(np.diff(beats) > 0)
    inside = beats[(beats > true_beats[0] - 0.1) & (beats < true_beats[-1] + 0.1)]
    for t in inside:
        assert np.min(np.abs(true_beats - t)) <= 0.015, f"grid beat at {t:.3f}s is off the beat"
    for t in true_beats[pickup:]:  # every beat of the song proper is on the grid
        assert np.min(np.abs(beats - t)) <= 0.015, f"true beat at {t:.3f}s has no grid beat"
    downbeats = beats[grid["first_downbeat"]::4]
    for t in truth["downbeats"]:
        assert np.min(np.abs(downbeats - t)) <= 0.015, f"bar at {t:.3f}s isn't on a downbeat"


@pytest.mark.parametrize("bpm", [75, 92, 124])
def test_metronome_clicks_land_on_the_beats(tmp_path, bpm):
    """Every click is on a real beat (±5 ms), and the loop runs downbeat to downbeat."""
    truth = make_song(tmp_path, bpm=bpm, bars=16, offset=0.31)
    beat = 60.0 / bpm
    true_beats = np.array([truth["offset"] + k * beat for k in range(16 * 4 + 1)])
    for c in find_loop(truth["mix"], truth["stems"], "HIP_HOP")["candidates"]:
        clicks = np.array(c["beats"])
        assert len(clicks) == 4 * c["bars"]
        assert clicks[0] == 0 and np.all(np.diff(clicks) > 0) and clicks[-1] < c["end"] - c["start"]
        for t in c["start"] + clicks:
            assert np.min(np.abs(true_beats - t)) <= 0.005, f"click at {t:.3f}s is off the beat"
        assert nearest_downbeat_error(c["start"], truth) <= 0.005
        assert nearest_downbeat_error(c["end"], truth) <= 0.005


def test_suggested_mix(song):
    hiphop = find_loop(song["mix"], song["stems"], "HIP_HOP")["best"]
    assert set(hiphop["mix"]) == set(STEMS)
    assert all(0 <= v <= 1 for v in hiphop["mix"].values())
    # A sample to build on: the producer brings their own drums, so the original ones start muted.
    assert hiphop["mix"]["vocals"] == 0 and hiphop["mix"]["drums"] == 0 and hiphop["mix"]["bass"] == 1
    assert hiphop["mix_notes"] and "Vocals and drums muted" in hiphop["mix_notes"][0]
    lofi = find_loop(song["mix"], song["stems"], "LOFI")["best"]
    assert lofi["mix"]["drums"] == 0
    # The synthetic song has no vocals or piano at all: never turn silence up.
    pop = find_loop(song["mix"], song["stems"], "POP")["best"]
    assert pop["mix"]["vocals"] == 0 and pop["mix"]["piano"] == 0


def test_candidates_are_distinct_sections(song):
    r = find_loop(song["mix"], song["stems"], "OTHER", top_k=3)
    spans = [(c["start"], c["end"]) for c in r["candidates"]]
    for i, (a0, a1) in enumerate(spans):
        for b0, b1 in spans[i + 1:]:
            overlap = min(a1, b1) - max(a0, b0)
            assert overlap <= 0.5 * min(a1 - a0, b1 - b0)


@pytest.mark.parametrize("bpm", [75, 100, 124])
def test_other_tempos(tmp_path, bpm):
    truth = make_song(tmp_path, bpm=bpm, bars=16, offset=0.2)
    r = find_loop(truth["mix"], truth["stems"], "OTHER")
    assert abs(r["bpm"] - bpm) <= 1
    assert nearest_downbeat_error(r["best"]["start"], truth) <= DOWNBEAT_TOLERANCE_S


# --- Genre weighting ----------------------------------------------------------

@pytest.mark.parametrize("genre", ["HIP_HOP", "RNB", "LOFI", "POP", "ELECTRONIC", "ROCK", "JAZZ", "OTHER"])
def test_every_genre_picks_a_bed_to_build_on(sectioned, genre):
    """8 bars of a drum break, then 8 bars of chords + bass: the sample is the music, not the drum break."""
    half = sectioned["offset"] + 8 * sectioned["bar"]
    best = find_loop(sectioned["mix"], sectioned["stems"], genre)["best"]
    assert (best["start"] + best["end"]) / 2 > half
    assert "BASS" in best["loop_stems"] and "DRUMS" not in best["loop_stems"]
    assert best["mix"]["drums"] <= 0.4  # the producer adds their own


def test_loop_starts_where_the_section_starts(sectioned):
    """The sample begins on bar 1 of the chord section, not a bar or two into it."""
    ctx: dict = {}
    best = find_loop(sectioned["mix"], sectioned["stems"], "HIP_HOP", context=ctx)["best"]
    assert abs(best["start"] - sectioned["downbeats"][8]) <= DOWNBEAT_TOLERANCE_S
    assert abs(ctx["bar_times"][0] - sectioned["offset"]) <= DOWNBEAT_TOLERANCE_S  # the song's first bar counts too
    assert 8 in ctx["section_starts"]


def test_a_loop_across_a_section_change_is_not_loopable(sectioned):
    ctx: dict = {}
    find_loop(sectioned["mix"], sectioned["stems"], "HIP_HOP", context=ctx)
    across = next(c for c in ctx["candidates"] if (c["bar"], c["bars"]) == (6, 4))  # 2 bars of drums, 2 of chords
    inside = next(c for c in ctx["candidates"] if (c["bar"], c["bars"]) == (8, 4))
    assert not fl.is_loopable(across["features"]) and across["features"]["unity"] < fl.LOOP_UNITY[0]
    assert fl.is_loopable(inside["features"]) and inside["features"]["unity"] > 0.8


def test_the_instance_without_singing_wins(tmp_path):
    """The same chords five times, sung over all but the third: the sample is the
    clean one, since a muted vocal still bleeds into the other stems."""
    truth = make_song(tmp_path, bpm=92, bars=20, offset=0.37, sections=["harmonic"] * 5, sung=[0, 1, 3, 4])
    best = find_loop(truth["mix"], truth["stems"], "HIP_HOP")["best"]
    assert abs(best["start"] - truth["downbeats"][8]) <= DOWNBEAT_TOLERANCE_S
    assert best["bars"] == 4


def test_seamless_loop_wraps_without_a_jump():
    from analyze import seamless

    t = np.arange(44100) / 44100
    song = np.sin(2 * np.pi * 110 * t)[:, None]
    a, b, n = 10_000, 30_123, 882  # the loop ends mid-cycle: a hard cut would click
    out = seamless(song[a:b], song[a - n:a])
    assert out.shape == (b - a, 1)
    assert np.allclose(out[:-n], song[a:b - n])  # untouched but for the last 20 ms
    # Wrapping from the end back to the start carries on the waveform as the song does.
    assert abs(out[-1, 0] - song[a - 1, 0]) < 1e-3
    wrapped = np.concatenate([out[:, 0], out[:200, 0]])
    assert np.max(np.abs(np.diff(wrapped))) <= 1.01 * np.max(np.abs(np.diff(song[:, 0])))


def test_seamless_loop_has_no_hole_when_nothing_leads_in():
    """A loop at the very start of a song (silence before it): the end must not
    fade out for 20 ms before every downbeat, only for the 5 ms that stops a click."""
    from analyze import SEAM_SHORT_S, seamless

    sr = 44100
    t = np.arange(sr) / sr
    pad = np.sin(2 * np.pi * 110 * t)[:, None] * 0.5  # a sustained note across the whole loop
    n = int(0.02 * sr)
    out = seamless(pad[: 30_123], np.zeros((n, 1)), sr)
    short = int(round(SEAM_SHORT_S * sr))
    assert np.allclose(out[:-short], pad[: 30_123 - short])  # full level until the last 5 ms
    assert abs(out[-1, 0]) < 1e-3  # and lands on the silence the song starts from: no click
    # With a lead-in at the same level the full 20 ms crossfade is kept.
    kept = seamless(pad[n: n + 30_123], pad[:n], sr)
    assert not np.allclose(kept[-n:-short], pad[n + 30_123 - n: n + 30_123 - short])


def test_bed_pick_explains(sectioned):
    best = find_loop(sectioned["mix"], sectioned["stems"], "Hip-Hop")["best"]
    assert "Hip-Hop" in best["reason"] and "chords" in best["reason"]


def test_loopability_gate():
    from find_loop import is_loopable, loopability

    good = {"seam": 0.8, "bed": 0.5}
    assert loopability(good) == 1.0 and is_loopable(good)
    assert loopability({"seam": 0.3, "bed": 0.5}) == 0.0  # jumps at the seam
    assert loopability({"seam": 0.8, "bed": 0.02}) == 0.0  # vocals or drums alone: nothing to build on
    assert not is_loopable({"seam": 0.8, "bed": 0.02}) and not is_loopable({"seam": 0.3, "bed": 0.5})
    assert 0 < loopability({"seam": 0.55, "bed": 0.2}) < 1


@pytest.mark.parametrize(
    "label,expected",
    [("Hip-Hop", "HIP_HOP"), ("R&B", "RNB"), ("Lo-Fi", "LOFI"), ("pop", "POP"), ("ELECTRONIC", "ELECTRONIC"),
     ("Other", "OTHER"), ("ROCK", "ROCK"), ("jazz", "JAZZ"), ("hip_hop", "HIP_HOP")],
)
def test_genre_labels(label, expected):
    assert fl.normalize_genre(label) == expected


def test_every_genre_has_weights():
    assert set(fl.WEIGHTS) == set(fl.GENRES) == set(fl.GENRE_LABEL)


# --- Bad inputs ---------------------------------------------------------------

def test_unsupported_genre(song):
    with pytest.raises(UnsupportedGenreError):
        find_loop(song["mix"], song["stems"], "Polka")


def test_missing_stem_key(song):
    stems = dict(song["stems"])
    del stems["piano"]
    with pytest.raises(StemFileError):
        find_loop(song["mix"], stems, "POP")


def test_missing_stem_file(song, tmp_path):
    stems = dict(song["stems"], bass=str(tmp_path / "nope.wav"))
    with pytest.raises(StemFileError):
        find_loop(song["mix"], stems, "POP")


def test_unreadable_stem(song, tmp_path):
    bad = tmp_path / "bad.wav"
    bad.write_bytes(os.urandom(2048))
    with pytest.raises(StemFileError):
        find_loop(song["mix"], dict(song["stems"], drums=str(bad)), "POP")


def test_stem_length_mismatch(song, tmp_path):
    data, sr = sf.read(song["stems"]["guitar"])
    short = tmp_path / "guitar.wav"
    sf.write(short, data[: len(data) - sr], sr)
    with pytest.raises(StemMismatchError):
        find_loop(song["mix"], dict(song["stems"], guitar=str(short)), "POP")


def test_stem_rate_mismatch(song, tmp_path):
    data, sr = sf.read(song["stems"]["other"])
    other = tmp_path / "other.wav"
    sf.write(other, data[::2], sr // 2)
    with pytest.raises(StemMismatchError):
        find_loop(song["mix"], dict(song["stems"], other=str(other)), "POP")


def test_too_short(tmp_path):
    truth = make_song(tmp_path, bpm=92, bars=1, offset=0.0)
    with pytest.raises(TrackTooShortError):
        find_loop(truth["mix"], truth["stems"], "POP")


def test_no_beat_in_silence(tmp_path):
    silent = np.zeros((44100 * 20, 2), dtype=np.float32)
    paths = {}
    for s in STEMS:
        paths[s] = str(tmp_path / f"{s}.wav")
        sf.write(paths[s], silent, 44100)
    mix = tmp_path / "mix.wav"
    sf.write(mix, silent, 44100)
    with pytest.raises(NoBeatError):
        find_loop(mix, paths, "POP")


def test_timeout(song):
    with pytest.raises(LoopTimeoutError):
        find_loop(song["mix"], song["stems"], "POP", timeout=0.001)


# --- Real song (optional) -----------------------------------------------------

@pytest.mark.skipif(not os.environ.get("SONOSCOPE_TEST_AUDIO"), reason="set SONOSCOPE_TEST_AUDIO to run")
def test_real_song(tmp_path):
    from separate import separate_stems

    src = os.environ["SONOSCOPE_TEST_AUDIO"]
    mix = tmp_path / "mix.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", src, "-t", "60", "-c:a", "pcm_f32le", str(mix)], check=True)
    stems = separate_stems(src, tmp_path / "stems", clip_seconds=60)
    r = find_loop(mix, stems, "HIP_HOP")
    print("\n" + json.dumps(r, indent=2, ensure_ascii=False))
    assert 60 <= r["bpm"] <= 180
    assert 0 <= r["best"]["start"] < r["best"]["end"] <= r["duration"] + 0.05


# --- CLI: analyze.py ----------------------------------------------------------

ANALYZE = [sys.executable, str(STEMS_DIR / "analyze.py")]


@pytest.fixture(scope="module")
def clip(tmp_path_factory):
    """A 12-bar synthetic song as a single WAV (the CLI separates it itself)."""
    truth = make_song(tmp_path_factory.mktemp("clip"), bpm=92, bars=12, offset=0.3)
    return truth["mix"]


def test_cli_json_stages_and_files(clip, tmp_path):
    out = tmp_path / "job"
    proc = subprocess.run(ANALYZE + [clip, "--genre", "HIP_HOP", "--out", str(out), "--device", "cpu", "--json"],
                          capture_output=True, text=True, timeout=300)
    assert proc.returncode == 0, proc.stderr
    lines = [json.loads(line) for line in proc.stdout.strip().splitlines()]
    assert [line["stage"] for line in lines] == ["separating", "beats", "scoring", "matching", "deciding", "done"]
    assert lines[3]["label"] == "Matching Hip-Hop"
    result = lines[-1]["result"]
    assert result["decided_by"] == {"kind": "rules", "why": "AI turned off (SONOSCOPE_AI=off)"}

    expected = {"result.json", "loop.wav", "loop_mix.wav", "mix.wav"} | {f"{s}.wav" for s in STEMS} | {f"loop_{s}.wav" for s in STEMS}
    assert {p.name for p in out.iterdir()} == expected
    assert json.loads((out / "result.json").read_text())["best"] == result["best"]
    loop_seconds = result["best"]["end"] - result["best"]["start"]
    for name in ["loop.wav", "loop_mix.wav"] + [f"loop_{s}.wav" for s in STEMS]:
        info = sf.info(str(out / name))
        assert abs(info.frames / info.samplerate - loop_seconds) <= 0.001
        assert info.subtype == "PCM_16"

    # --rescore: same stems, another genre, loop files replaced, nothing else touched.
    stem_mtime = (out / "drums.wav").stat().st_mtime_ns
    proc = subprocess.run(ANALYZE + ["--rescore", str(out), "--genre", "R&B", "--json"],
                          capture_output=True, text=True, timeout=120)
    assert proc.returncode == 0, proc.stderr
    lines = [json.loads(line) for line in proc.stdout.strip().splitlines()]
    assert [line["stage"] for line in lines] == ["beats", "scoring", "matching", "deciding", "done"]
    rescored = lines[-1]["result"]
    assert rescored["genre"] == "RNB"
    assert json.loads((out / "result.json").read_text())["genre"] == "RNB"
    assert {p.name for p in out.iterdir()} == expected
    assert (out / "drums.wav").stat().st_mtime_ns == stem_mtime
    info = sf.info(str(out / "loop.wav"))
    assert abs(info.frames / info.samplerate - (rescored["best"]["end"] - rescored["best"]["start"])) <= 0.001


def test_cli_bad_genre_fails_fast_and_writes_nothing(clip, tmp_path):
    out = tmp_path / "job"
    started = time.monotonic()
    proc = subprocess.run(ANALYZE + [clip, "--genre", "Polka", "--out", str(out), "--json"],
                          capture_output=True, text=True, timeout=60)
    assert proc.returncode == 1
    assert time.monotonic() - started < 20, "genre should be rejected before separation"
    line = json.loads(proc.stdout.strip().splitlines()[-1])
    assert line == {"stage": "error", "error": {"type": "UnsupportedGenreError", "message": line["error"]["message"]}}
    assert not out.exists() or list(out.iterdir()) == []


def test_cli_missing_input(tmp_path):
    proc = subprocess.run(ANALYZE + [str(tmp_path / "nope.mp3"), "--genre", "POP", "--out", str(tmp_path / "job"), "--json"],
                          capture_output=True, text=True, timeout=60)
    assert proc.returncode == 1
    assert json.loads(proc.stdout.strip().splitlines()[-1])["error"]["type"] == "InputNotFoundError"


def test_cli_timeout_leaves_nothing(clip, tmp_path):
    out = tmp_path / "job"
    proc = subprocess.run(ANALYZE + [clip, "--genre", "POP", "--out", str(out), "--device", "cpu", "--timeout", "3", "--json"],
                          capture_output=True, text=True, timeout=60)
    assert proc.returncode == 1
    assert "Timeout" in json.loads(proc.stdout.strip().splitlines()[-1])["error"]["type"]
    assert list(out.iterdir()) == []


def test_cli_sigterm_stops_everything(clip, tmp_path):
    out = tmp_path / "job"
    proc = subprocess.Popen(ANALYZE + [clip, "--genre", "POP", "--out", str(out), "--device", "cpu", "--json"],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert json.loads(proc.stdout.readline())["stage"] == "separating"
    time.sleep(3)  # let Demucs get going
    proc.send_signal(signal.SIGTERM)
    assert proc.wait(timeout=30) == 143
    time.sleep(1)
    leftover = subprocess.run(["pgrep", "-f", f"demucs.*{out}"], capture_output=True, text=True).stdout.strip()
    assert leftover == "", f"Demucs still running: {leftover}"
    assert list(out.iterdir()) == []
