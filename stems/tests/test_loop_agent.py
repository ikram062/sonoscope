"""Tests for the loop agent: tools, provider choice, Claude and Gemini loops (no API calls)."""

from __future__ import annotations

import json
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
    ok = t.choose_loop(9, 4, "Chords and bass with the drums out: flip it.", ["Clean harmonic stretch", "Repeats"],
                       140, mix, ["Vocals off"], [{"start_bar": 1, "bars": 8, "why": "The drum break.", "match_score": 70},
                                                  {"start_bar": 11, "bars": 4, "why": "Overlaps, dropped.", "match_score": 60}])
    assert ok.startswith("Recorded")
    out = t.apply("claude-opus-5-5")

    best = out["best"]
    window = next(c for c in analysed[1]["candidates"] if (c["bar"], c["bars"]) == (8, 4))
    assert best["start"] == round(window["start"], 3) and best["bars"] == 4
    assert best["reason"] == "Chords and bass with the drums out: flip it."
    assert best["reasons"] == ["Clean harmonic stretch", "Repeats"]
    assert best["score"] == 100  # clamped
    assert best["mix"]["vocals"] == 0.0 and best["mix"]["piano"] == 1.0  # clamped
    assert len(best["beats"]) == 16  # the measured beat grid is kept

    assert out["candidates"][0] == best
    # The drum break isn't loopable material to build on, and the other one overlaps: both dropped.
    assert all(c["reason"] not in ("The drum break.", "Overlaps, dropped.") for c in out["candidates"])
    assert len(out["candidates"]) <= 3
    assert out["decided_by"]["kind"] == "ai" and out["decided_by"]["steps"][-1] == "Chose bars 9-12"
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

    out = choose_with_ai(result, ctx, "HIP_HOP", client=Broken(), provider="claude")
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
        ("choose_loop", {"start_bar": 1, "bars": 4, "headline": "The drum break.", "reasons": ["Drums alone"],
                         "match_score": 50, "mix": FULL_MIX, "mix_notes": [], "alternatives": []}),
        ("choose_loop", {"start_bar": 9, "bars": 4, "headline": "Chords and bass on loop: build on it.",
                         "reasons": ["Keys and bass", "Loops cleanly"], "match_score": 88,
                         "mix": {**FULL_MIX, "vocals": 0, "drums": 0}, "mix_notes": ["Drums off: add yours"],
                         "alternatives": [{"start_bar": 12, "bars": 4, "why": "The same chords, one bar later.",
                                           "match_score": 61}]}),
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

    out = choose_with_ai(result, ctx, "HIP_HOP", client=FakeClient(), provider="claude")
    assert seen["model"] == "claude-opus-5-5" and "Hip-Hop" in seen["system"]
    assert {t.to_dict()["name"] for t in seen["tools"]} == {"song_overview", "list_candidates", "inspect_window", "choose_loop"}
    assert seen["outputs"][3].startswith("Error")
    assert "nothing to build" in seen["outputs"][4]  # the drum break is refused
    assert out["decided_by"]["kind"] == "ai" and out["decided_by"]["provider"] == "claude"
    assert out["best"]["reason"] == "Chords and bass on loop: build on it." and out["best"]["score"] == 88
    assert out["best"]["mix"]["drums"] == 0
    assert out["candidates"][1]["reason"] == "The same chords, one bar later."
    assert len(out["decided_by"]["steps"]) == 4  # the failed inspect isn't a step

    # Gemini gets the same tools: same names, parameters and required arguments as Claude's.
    claude = {t.to_dict()["name"]: t.to_dict()["input_schema"] for t in seen["tools"]}
    for spec in loop_agent.TOOL_SPECS:
        schema = claude[spec["name"]]
        assert set(spec["parameters"]["properties"]) == set(schema["properties"]), spec["name"]
        assert set(spec["parameters"].get("required", [])) == set(schema.get("required", [])), spec["name"]


# --- provider choice -------------------------------------------------------

@pytest.mark.parametrize("env, claude_creds, expected", [
    ({}, False, None),                                                  # nothing: rules
    ({}, True, "claude"),                                               # Anthropic key or `ant auth login`
    ({"GEMINI_API_KEY": "g-key-123456"}, True, "gemini"),               # Gemini wins when both exist
    ({"GEMINI_API_KEY": "  "}, True, "claude"),                         # blank in .env means unset
    ({"GEMINI_API_KEY": "g-key-123456", "SONOSCOPE_AI_PROVIDER": "claude"}, False, "claude"),
    ({"SONOSCOPE_AI_PROVIDER": "Gemini"}, True, None),                  # forced, but no key
    ({"GEMINI_API_KEY": "g-key-123456", "SONOSCOPE_AI_PROVIDER": "gemini"}, True, "gemini"),
    ({"SONOSCOPE_AI_PROVIDER": "auto"}, True, "claude"),
    ({"SONOSCOPE_AI_PROVIDER": "openai"}, True, None),
])
def test_provider_selection(monkeypatch, env, claude_creds, expected):
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(loop_agent, "_claude_credentials", lambda: claude_creds)
    provider, why = loop_agent.pick_provider()
    assert provider == expected
    assert bool(why) == (expected is None)
    if env.get("SONOSCOPE_AI_PROVIDER") == "Gemini":
        assert "GEMINI_API_KEY" in why
    if not env and not claude_creds:
        assert "GEMINI_API_KEY" in why and "ANTHROPIC_API_KEY" in why


def test_no_credentials_and_off(analysed, monkeypatch):
    result, ctx = analysed
    monkeypatch.setattr(loop_agent, "_claude_credentials", lambda: False)
    monkeypatch.setenv("GEMINI_API_KEY", "g-key-123456")
    assert "SONOSCOPE_AI=off" in choose_with_ai(result, ctx, "HIP_HOP")["decided_by"]["why"]  # off beats a key

    monkeypatch.setenv("SONOSCOPE_AI", "on")
    monkeypatch.delenv("GEMINI_API_KEY")
    out = choose_with_ai(result, ctx, "HIP_HOP")
    assert out["decided_by"]["kind"] == "rules" and "No AI credentials" in out["decided_by"]["why"]
    out = choose_with_ai(result, ctx, "HIP_HOP", provider="gemini")  # forced in code, no key, no client
    assert out["decided_by"]["kind"] == "rules" and "GEMINI_API_KEY" in out["decided_by"]["why"]


# --- the provider-independent dispatcher ------------------------------------

def test_call_dispatch(analysed):
    t = tools(analysed)
    assert t.call("song_overview", None).startswith("92")
    shortlist = json.loads(t.call("list_candidates", {"bars": 8.0}))  # JSON numbers may arrive as floats
    assert shortlist and all(c["bars"] == 8 for c in shortlist)
    assert json.loads(t.call("inspect_window", {"start_bar": 1.0, "bars": 4}))["repeats_at_bars"] == [5]
    assert t.call("inspect_window", {"start_bar": 1}).startswith("Error: missing argument bars")
    assert t.call("inspect_window", {"start_bar": "one", "bars": 4}).startswith("Error: bad arguments")
    assert t.call("play_audio", {}).startswith("Error: there is no tool")
    # choose_loop's own validation, unchanged
    assert "nothing to build" in t.call("choose_loop", {"start_bar": 1, "bars": 4, "headline": "Drums.",
                                                        "reasons": ["x"], "match_score": 80, "mix": FULL_MIX})
    good = {"start_bar": 9, "bars": 4, "headline": "Chords.", "reasons": ["Clean"], "match_score": 80,
            "mix": FULL_MIX, "mix_notes": [], "alternatives": []}
    assert t.call("choose_loop", {**good, "start_bar": 99}).startswith("Error: no 4-bar window")
    assert t.call("choose_loop", {**good, "mix": {"drums": 1}}).startswith("Error: mix needs a level")
    assert t.call("choose_loop", {**good, "headline": None, "reasons": []}).startswith("Error: give a headline")
    assert t.call("choose_loop", {**good, "mix": "loud"}).startswith("Error: mix must be an object")
    assert t.call("choose_loop", {**good, "mix": {**FULL_MIX, "bass": "lots"}}).startswith("Error: bad arguments")
    assert t.decision is None
    assert t.call("choose_loop", {**good, "match_score": 80.0}).startswith("Recorded")
    assert t.decision["match_score"] == 80


# --- Gemini ----------------------------------------------------------------

def _gemini_reply(*parts, model="gemini-3.8-flash-001"):
    from google.genai import types

    return types.GenerateContentResponse(
        model_version=model,
        candidates=[types.Candidate(content=types.Content(role="model", parts=list(parts)))],
    )


def _call(name, **args):
    from google.genai import types

    return types.Part(function_call=types.FunctionCall(id=f"call-{name}", name=name, args=args))


class FakeGemini:
    """Stands in for genai.Client: replays scripted model turns (the last one repeats) and records every request."""

    def __init__(self, replies):
        self.requests: list[dict] = []
        replies = list(replies)
        outer = self

        class Models:
            @staticmethod
            def generate_content(*, model, contents, config):
                outer.requests.append({"model": model, "contents": list(contents), "config": config})
                reply = replies.pop(0) if len(replies) > 1 else replies[0]
                if isinstance(reply, BaseException):
                    raise reply
                return reply

        self.models = Models()


def test_gemini_plumbing(analysed, monkeypatch):
    from google.genai import types

    result, ctx = analysed
    monkeypatch.setenv("SONOSCOPE_AI", "on")
    choice = {"start_bar": 9.0, "bars": 4.0, "headline": "Chords and bass on loop: build on it.",
              "reasons": ["Keys and bass", "Loops cleanly"], "match_score": 88.0,
              "mix": {**FULL_MIX, "vocals": 0, "drums": 0.2}, "mix_notes": ["Drums low: add yours"],
              "alternatives": [{"start_bar": 12, "bars": 4, "why": "The same chords, one bar later.", "match_score": 61}]}
    fake = FakeGemini([
        _gemini_reply(types.Part.from_text(text="Let me think about it.")),         # no call: gets nudged
        _gemini_reply(_call("song_overview"), _call("list_candidates", bars=4.0)),  # parallel calls
        _gemini_reply(_call("inspect_window", start_bar=1, bars=4), _call("inspect_window", start_bar=99, bars=4)),
        _gemini_reply(_call("choose_loop", **choice)),
    ])

    out = choose_with_ai(result, ctx, "HIP_HOP", client=fake, provider="gemini")

    assert out["decided_by"] == {"kind": "ai", "provider": "gemini", "model": "gemini-3.8-flash-001",
                                 "steps": out["decided_by"]["steps"]}
    assert len(out["decided_by"]["steps"]) == 4  # overview, shortlist, one good inspect, choice
    assert out["best"]["reason"] == "Chords and bass on loop: build on it." and out["best"]["score"] == 88
    assert out["best"]["mix"]["vocals"] == 0.0 and out["best"]["mix"]["drums"] == 0.2
    assert out["candidates"][1]["reason"] == "The same chords, one bar later."
    assert out["best"]["beats"] == result["candidates"][0]["beats"] or len(out["best"]["beats"]) == 16

    assert len(fake.requests) == 4  # stops as soon as choose_loop is recorded
    first = fake.requests[0]
    assert first["model"] == loop_agent.GEMINI_MODEL
    cfg = first["config"]
    assert "Hip-Hop" in cfg.system_instruction
    assert cfg.automatic_function_calling.disable is True
    assert {d.name for d in cfg.tools[0].function_declarations} == {
        "song_overview", "list_candidates", "inspect_window", "choose_loop"}
    assert 5_000 <= cfg.http_options.timeout <= 90_000

    # Turn 2 was sent with: ask, the model's text, the nudge.
    sent = fake.requests[1]["contents"]
    assert sent[-1].parts[0].text == loop_agent.NUDGE
    # Turn 3 carries both function responses as JSON text, paired by id and name.
    sent = fake.requests[2]["contents"]
    assert sent[-2].role == "model"  # the model's own turn goes back unchanged
    responses = [p.function_response for p in sent[-1].parts]
    assert [(r.name, r.id) for r in responses] == [("song_overview", "call-song_overview"),
                                                   ("list_candidates", "call-list_candidates")]
    assert all(isinstance(r.response["output"], str) for r in responses)
    assert all(c["bars"] == 4 for c in json.loads(responses[1].response["output"]))
    # Turn 4: the bad window comes back as an error the model can fix.
    responses = [p.function_response for p in fake.requests[3]["contents"][-1].parts]
    assert json.loads(responses[0].response["output"])["start_bar"] == 1
    assert responses[1].response["error"].startswith("Error: no 4-bar window")


def test_gemini_gives_up_after_max_turns(analysed, monkeypatch):
    from google.genai import types

    result, ctx = analysed
    monkeypatch.setenv("SONOSCOPE_AI", "on")
    fake = FakeGemini([_gemini_reply(types.Part.from_text(text="Hmm.")) for _ in range(loop_agent.MAX_TURNS)])
    out = choose_with_ai(result, ctx, "HIP_HOP", client=fake, provider="gemini")
    assert len(fake.requests) == loop_agent.MAX_TURNS
    assert out["decided_by"] == {"kind": "rules", "why": "Gemini didn't settle on a loop"}
    assert out["best"] == result["best"]

    out = choose_with_ai(result, ctx, "HIP_HOP", client=FakeGemini([]), provider="gemini", timeout=0)
    assert out["decided_by"]["why"] == "Gemini ran out of time"


def _api_error(cls_name, code, status, message, reason=None):
    from google.genai import errors

    body = {"error": {"code": code, "status": status, "message": message}}
    if reason:
        body["error"]["details"] = [{"@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": reason}]
    return getattr(errors, cls_name)(code, body)


@pytest.mark.parametrize("error, why", [
    (lambda: _api_error("ClientError", 400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.",
                        "API_KEY_INVALID"), "Gemini rejected the API key"),
    (lambda: _api_error("ClientError", 429, "RESOURCE_EXHAUSTED", "You exceeded your current quota."),
     "free-tier quota or rate limit"),
    (lambda: _api_error("ClientError", 403, "PERMISSION_DENIED", "Method doesn't allow unregistered callers."),
     "Gemini refused the API key"),
    (lambda: _api_error("ClientError", 404, "NOT_FOUND", "models/x is not found."), "isn't available"),
    (lambda: _api_error("ServerError", 503, "UNAVAILABLE", "The model is overloaded."), "HTTP 503"),
    (lambda: __import__("httpx2").ConnectError("nodename nor servname provided"), "Couldn't reach Gemini"),
    (lambda: __import__("httpx2").ReadTimeout("timed out"), "Couldn't reach Gemini"),
    (lambda: RuntimeError("boom"), "Gemini error (RuntimeError): boom"),
])
def test_gemini_fallback_reasons(analysed, monkeypatch, error, why):
    result, ctx = analysed
    monkeypatch.setenv("SONOSCOPE_AI", "on")
    fake = FakeGemini([error()])
    out = choose_with_ai(result, ctx, "HIP_HOP", client=fake, provider="gemini")
    assert out["decided_by"]["kind"] == "rules"
    assert why in out["decided_by"]["why"]
    assert out["best"] == result["best"]
    # Overloaded, slow, out of quota or missing: every free model is tried in turn. Anything else stops at once.
    models = [r["model"] for r in fake.requests]
    if any(code in why for code in ("quota", "isn't available", "HTTP 503")):
        assert models == [loop_agent.GEMINI_MODEL, *loop_agent.GEMINI_FALLBACK_MODELS]
        assert "(tried gemini-3.8-flash, " in out["decided_by"]["why"]
    else:
        assert models == [loop_agent.GEMINI_MODEL]


def test_gemini_falls_back_to_the_next_model(analysed, monkeypatch):
    result, ctx = analysed
    monkeypatch.setenv("SONOSCOPE_AI", "on")
    choice = {"start_bar": 9, "bars": 4, "headline": "Chords and bass.", "reasons": ["Loops"], "match_score": 80,
              "mix": FULL_MIX, "mix_notes": [], "alternatives": []}
    fake = FakeGemini([
        _gemini_reply(_call("song_overview")),                                   # first model: one good turn,
        _api_error("ServerError", 503, "UNAVAILABLE", "The model is overloaded."),  # then overloaded
        _gemini_reply(_call("song_overview"), model="gemini-3.6-flash"),
        _gemini_reply(_call("choose_loop", **choice), model="gemini-3.6-flash"),
    ])
    out = choose_with_ai(result, ctx, "HIP_HOP", client=fake, provider="gemini")
    assert [r["model"] for r in fake.requests] == ["gemini-3.8-flash"] * 2 + ["gemini-3.6-flash"] * 2
    assert out["decided_by"]["model"] == "gemini-3.6-flash"  # the model that actually decided
    assert len(out["decided_by"]["steps"]) == 2  # only the deciding conversation's steps
    assert fake.requests[0]["config"].thinking_config.thinking_level == "LOW"
    assert fake.requests[2]["config"].thinking_config is None


def test_gemini_blocked_and_keys_never_leak(analysed, monkeypatch):
    from google.genai import types

    result, ctx = analysed
    monkeypatch.setenv("SONOSCOPE_AI", "on")
    blocked = types.GenerateContentResponse(
        candidates=[], prompt_feedback=types.GenerateContentResponsePromptFeedback(block_reason="SAFETY"))
    out = choose_with_ai(result, ctx, "HIP_HOP", client=FakeGemini([blocked]), provider="gemini")
    assert out["decided_by"]["why"] == "Gemini returned no answer (SAFETY)"

    secret = "AIzaSy-test-secret-0123456789"
    monkeypatch.setenv("GEMINI_API_KEY", secret)
    out = choose_with_ai(result, ctx, "HIP_HOP", client=FakeGemini([RuntimeError(f"bad url ?key={secret}")]),
                         provider="gemini")
    assert secret not in json.dumps(out) and "***" in out["decided_by"]["why"]
