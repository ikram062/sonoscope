r"""Eval: Story 3, "Get one recommended loop", run 5 times on the live AI agent.

Test case 1 (typical), on a synthetic song so the truth is exact: Hip-Hop selected,
16 bars at 88 BPM, an 8-bar drum break then 8 bars of chords and bass. The song's
bar grid stands in for the producers' tapped grid, and the chord half for the
region a producer marks as acceptable for hip-hop (a melodic bed, not the drums).

A run passes when all four criteria from our evals deliverable hold:
  C1  exactly one loop, chosen by the AI (not the rule-based fallback)
  C2  4 or 8 bars long, entirely inside the song
  C3  starts and ends on a bar line, within 50 ms
  C5  at least half its bars lie in the acceptable region

Needs GEMINI_API_KEY (or Anthropic credentials) in the environment or in server/.env.
    cd stems
    .venv\Scripts\python.exe evals\eval_loop_pick.py
"""

import copy
import os
import sys
import tempfile
import json
import datetime
from pathlib import Path

STEMS_DIR = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(STEMS_DIR), str(STEMS_DIR / "tests")]

from find_loop import find_loop  # noqa: E402
from loop_agent import choose_with_ai  # noqa: E402
from synth import make_song  # noqa: E402

RUNS = 5
GENRE = "HIP_HOP"
BAR_LINE_TOLERANCE_S = 0.05


def load_keys() -> None:
    """Take the AI keys from server/.env unless the environment already has them."""
    env = STEMS_DIR.parent / "server" / ".env"
    if not env.exists():
        return
    for line in env.read_text(encoding="utf-8").splitlines():
        name, sep, value = line.partition("=")
        if sep and name.strip() in ("GEMINI_API_KEY", "ANTHROPIC_API_KEY", "SONOSCOPE_AI_PROVIDER"):
            os.environ.setdefault(name.strip(), value.strip().strip('"\''))


def grade(out: dict, truth: dict) -> list[str]:
    """The criteria this run failed; empty means PASS."""
    if out["decided_by"]["kind"] != "ai":
        return [f"C1 the AI didn't decide: {out['decided_by']['why']}"]
    best, bar, lines = out["best"], truth["bar"], truth["downbeats"]
    failed = []
    if not isinstance(best, dict) or "start" not in best:
        failed.append("C1 no single loop returned")
        return failed
    start, end = best["start"], best["end"]
    bars = round((end - start) / bar)
    if bars not in (4, 8) or start < lines[0] - BAR_LINE_TOLERANCE_S or end > lines[-1] + BAR_LINE_TOLERANCE_S:
        failed.append(f"C2 {bars} bars at {start:.2f}-{end:.2f} s")
    off = max(min(abs(t - d) for d in lines) for t in (start, end))
    if off > BAR_LINE_TOLERANCE_S:
        failed.append(f"C3 edge {off * 1000:.0f} ms off a bar line")
    half = lines[8]  # the chords start at bar 9
    inside = sum(start + (k + 0.5) * bar > half for k in range(bars))
    if inside * 2 < bars:
        failed.append(f"C5 only {inside} of {bars} bars in the chord section")
    return failed


def main() -> int:
    load_keys()
    os.environ.pop("SONOSCOPE_AI", None)  # the unit tests turn the AI off; the eval needs it on
    with tempfile.TemporaryDirectory() as tmp:
        truth = make_song(Path(tmp), bpm=88, bars=16, sections=["drums", "drums", "harmonic", "harmonic"])
        ctx: dict = {}
        result = find_loop(truth["mix"], truth["stems"], GENRE, context=ctx)
        passed = 0
        for run in range(1, RUNS + 1):
            out = choose_with_ai(copy.deepcopy(result), copy.deepcopy(ctx), GENRE)
            failed = grade(out, truth)
            best = out["best"]
            pick = f"loop {best['start']:.2f}-{best['end']:.2f} s"
            if failed:
                print(f"run {run}: FAIL  {pick}  ({'; '.join(failed)})")
            else:
                passed += 1
                d = out["decided_by"]
                print(f"run {run}: PASS  {pick}  by {d['provider']} {d['model']}: {best['reason']}")
    print(f"\n{passed} / {RUNS} passed")
    out_file = STEMS_DIR.parent / "web" / "public" / "eval-results.json"
    out_file.write_text(json.dumps({
        "passed": passed,
        "runs": RUNS,
        "date": datetime.date.today().isoformat(),
    }))
    return 0


if __name__ == "__main__":
    sys.exit(main())
