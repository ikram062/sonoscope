"""Tests for the Claude loop agent's tools and decision handling (no API calls)."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import loop_agent  # noqa: E402
from find_loop import STEM_NAMES, find_loop  # noqa: E402
from loop_agent import LoopAgentTools, choose_with_ai  # noqa: E402
from synth import make_song  # noqa: E402

FULL_MIX = {s: 1.0 for s in STEM_NAMES}


@pytest.fixture(scope="module")
def analysed(tmp_path_factory):
    """8 bars of drums, then 8 bars of chords + bass: find_loop's result and context."""
    truth = make_song(tmp_path_factory.mktemp("agent"), bpm=92, bars=16, offset=0.37,
                      sections=["drums", "drums", "harmonic", "harmonic"])
    ctx: dict = {}
    result = find_loop(truth["mix"], truth["stems"], "HIP_HOP", context=ctx)
    return result, ctx


def tools(analysed) -> LoopAgentTools:
    result, ctx = analysed
    return LoopAgentTools(result, ctx, "HIP_HOP")


def test_context_covers_every_window(analysed):
    _, ctx = analysed
    n = ctx["n_bars"]
    assert len(ctx["bar_times"]) == n + 1
    assert all(len(ctx["bar_presence"][s]) == n for s in STEM_NAMES)
    assert {(c["bar"], c["bars"]) for c in ctx["candidates"]} == {
        (b, length) for length in (4, 8) for b in range(n - length + 1)
    }


def test_overview_and_sections(analysed):
    t = tools(analysed)
    text = t.song_overview()
    _, ctx = analysed
    assert len(text.strip().splitlines()) == 3 + ctx["n_bars"]  # 2 header lines + column row + one per bar
    # The drum half and the harmonic half are different material.
    assert set(t.sections[:6]).isdisjoint(t.sections[10:])
    assert t.steps and "arrangement" in t.steps[0]


def test_shortlist_is_distinct(analysed):
    t = tools(analysed)
    picks = t.list_candidates()
    spans = [(p["start_bar"], p["end_bar"]) for p in picks]
    for i, a in enumerate(spans):
        for b in spans[i + 1:]:
            overlap = min(a[1], b[1]) - max(a[0], b[0]) + 1
            assert overlap <= 0.5 * min(a[1] - a[0] + 1, b[1] - b[0] + 1)
    assert all(p["bars"] == 8 for p in t.list_candidates(8))
    assert set(picks[0]["stems"]) == set(STEM_NAMES)


def test_inspect_window(analysed):
    t = tools(analysed)
    d = t.inspect_window(9, 4)
    assert isinstance(d, dict)
    assert [row["bar"] for row in d["per_bar"]] == [9, 10, 11, 12]
    # Same chords in the drum half, but different stems playing: not a repeat.
    assert d["repeats_at_bars"] == []
    assert t.inspect_window(1, 4)["repeats_at_bars"] == [5]
    assert t.inspect_window(15, 4).startswith("Error")  # runs past the last bar
    assert t.inspect_window(1, 5).startswith("Error")


def test_choose_loop_validates(analysed):
    t = tools(analysed)
    assert t.choose_loop(99, 4, "x", ["y"], 80, FULL_MIX, [], []).startswith("Error")
    assert t.choose_loop(1, 4, "x", ["y"], 80, {"drums": 1}, [], []).startswith("Error")
    assert t.choose_loop(1, 4, " ", [], 80, FULL_MIX, [], []).startswith("Error")
    assert t.decision is None


def test_decision_replaces_the_rule_pick(analysed):
    result, _ = analysed
    t = tools(analysed)
    mix = {**FULL_MIX, "vocals": 0.0, "piano": 1.7}
    ok = t.choose_loop(7, 8, "Chords and bass with the drums out: flip it.", ["Clean harmonic stretch", "Repeats"],
                       140, mix, ["Vocals off"], [{"start_bar": 1, "bars": 8, "why": "The drum break.", "match_score": 70},
                                                  {"start_bar": 11, "bars": 4, "why": "Overlaps, dropped.", "match_score": 60}])
    assert ok.startswith("Recorded")
    out = t.apply("claude-opus-5-5")

    best = out["best"]
    window = next(c for c in analysed[1]["candidates"] if (c["bar"], c["bars"]) == (6, 8))
    assert best["start"] == round(window["start"], 3) and best["bars"] == 8
    assert best["reason"] == "Chords and bass with the drums out: flip it."
    assert best["reasons"] == ["Clean harmonic stretch", "Repeats"]
    assert best["score"] == 100  # clamped
    assert best["mix"]["vocals"] == 0.0 and best["mix"]["piano"] == 1.0  # clamped
    assert len(best["beats"]) == 32  # the measured beat grid is kept

    assert out["candidates"][0] == best
    assert out["candidates"][1]["reason"] == "The drum break."
    assert all(c["reason"] != "Overlaps, dropped." for c in out["candidates"])
    assert len(out["candidates"]) <= 3
    assert out["decided_by"]["kind"] == "ai" and out["decided_by"]["steps"][-1] == "Chose bars 7-14"
    assert result.get("decided_by") is None  # the original result isn't mutated


def test_fallbacks(analysed, monkeypatch):
    result, ctx = analysed
    assert choose_with_ai(result, ctx, "HIP_HOP")["decided_by"]["kind"] == "rules"  # SONOSCOPE_AI=off in tests

    monkeypatch.setenv("SONOSCOPE_AI", "on")

    class Broken:
        class beta:
            class messages:
                @staticmethod
                def tool_runner(**_):
                    raise RuntimeError("boom")

    out = choose_with_ai(result, ctx, "HIP_HOP", client=Broken())
    assert out["decided_by"]["kind"] == "rules" and "boom" in out["decided_by"]["why"]
    assert out["best"] == result["best"]


def test_prompt_mentions_genre():
    text = loop_agent.SYSTEM.format(label="Lo-Fi", brief=loop_agent.GENRE_BRIEF["LOFI"], silent=0.08)
    assert "Lo-Fi" in text and "dusty drums" in text
    assert set(loop_agent.GENRE_BRIEF) == set(loop_agent.GENRE_LABEL)


def test_runner_plumbing(analysed, monkeypatch):
    """Drive the real decorated tools the way the API would, through a scripted 'Claude'."""
    from types import SimpleNamespace

    from anthropic.lib.tools._tool_dispatch import tool_result_content

    result, ctx = analysed
    monkeypatch.setenv("SONOSCOPE_AI", "on")
    script = [
        ("song_overview", {}),
        ("list_candidates", {"bars": 4}),
        ("inspect_window", {"start_bar": 1, "bars": 4}),
        ("inspect_window", {"start_bar": 99, "bars": 4}),
        ("choose_loop", {"start_bar": 1, "bars": 4, "headline": "The drum break: hard and clean.",
                         "reasons": ["Drums alone", "Comes back twice"], "match_score": 88,
                         "mix": {**FULL_MIX, "vocals": 0}, "mix_notes": ["Vocals off"],
                         "alternatives": [{"start_bar": 9, "bars": 4, "why": "The chord section.", "match_score": 61}]}),
    ]
    seen: dict = {}

    class FakeClient:
        class beta:
            class messages:
                @staticmethod
                def tool_runner(**kw):
                    seen.update(kw)
                    tools = {t.name: t for t in kw["tools"]}
                    for name, args in script:
                        out = tool_result_content(tools[name].call(args))
                        assert isinstance(out, str), (name, type(out))
                        seen.setdefault("outputs", []).append(out)
                        yield SimpleNamespace(model="claude-opus-5-5", stop_reason="tool_use")

    out = choose_with_ai(result, ctx, "HIP_HOP", client=FakeClient())
    assert seen["model"] == "claude-opus-5-5" and "Hip-Hop" in seen["system"]
    assert {t.to_dict()["name"] for t in seen["tools"]} == {"song_overview", "list_candidates", "inspect_window", "choose_loop"}
    assert seen["outputs"][3].startswith("Error")
    assert out["decided_by"]["kind"] == "ai"
    assert out["best"]["reason"] == "The drum break: hard and clean." and out["best"]["score"] == 88
    assert out["candidates"][1]["reason"] == "The chord section."
    assert len(out["decided_by"]["steps"]) == 4  # the failed inspect isn't a step
