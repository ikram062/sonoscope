"""The agentic step: an AI model decides which loop to sample and explains why.

find_loop() measures every 4- and 8-bar window of the song: which stems play
and how loud, how often the material repeats, how cleanly it loops, energy,
groove. Here an agent works through those measurements with tools: it reads
the song's structure, shortlists windows, inspects the ones it finds promising
(any window, not only the shortlist) and then decides on the loop, writes the
explanation and sets the stem mix for the genre.

Two providers run the same agent (same system prompt, same four tools, same
choose_loop contract); only the API loop differs:

    Gemini  (GEMINI_MODEL, google-genai function calling)   if GEMINI_API_KEY is set
    Claude  (CLAUDE_MODEL, Anthropic SDK tool runner)       else, if Anthropic credentials exist
    rules   (find_loop's own pick)                          otherwise

SONOSCOPE_AI_PROVIDER=gemini|claude forces one; SONOSCOPE_AI=off turns the AI off.

The model can't hear the audio. It reasons over what find_loop measured, the
way a producer reads stem meters and an arrangement view. The audio work itself
(stems, beat grid, loop bounds, metronome clicks) stays in find_loop.

If the model can't be reached (no credentials, quota, network, timeout), the
rule-based pick from find_loop is kept and result["decided_by"] says why.

    from loop_agent import choose_with_ai
    ctx = {}
    result = find_loop(mix, stems, genre, context=ctx)
    result = choose_with_ai(result, ctx, genre)
"""

from __future__ import annotations

import json
import os
import time
from typing import Any, TypedDict

import numpy as np

from find_loop import GENRE_LABEL, LOOP_UNITY, REPEAT_SIMILARITY, SILENT_PRESENCE, STEM_NAMES, _describe, is_loopable

CLAUDE_MODEL = "claude-opus-5-5"
MODEL = CLAUDE_MODEL  # kept for older imports
# Stable, on the Gemini API free tier, supports function calling and thinking levels.
GEMINI_MODEL = "gemini-3.8-flash"
# Also on the free tier. Tried in order when the model before is overloaded, too slow or out of quota.
GEMINI_FALLBACK_MODELS = ("gemini-3.6-flash", "gemini-3.5-flash-lite")
PROVIDERS = ("gemini", "claude")
MAX_TURNS = 12  # API round trips; a typical decision takes 4-6
DEFAULT_TIMEOUT_S = 150.0
SHORTLIST = 10

# What a producer sampling for each genre is after. Given to the model as context.
# In every genre the sample is the foundation of a new song: the producer adds
# their own drums (and usually their own vocals) on top of it.
GENRE_BRIEF = {
    "HIP_HOP": "A soulful, melodic bed to flip into a beat: chords, keys, guitar or strings with a solid bass "
               "line, no lead vocal. The producer programs their own drums, so the original drums usually go.",
    "RNB": "Lush chords and a smooth bass line with room for a singer and new drums. No lead vocal.",
    "LOFI": "Warm, mellow harmonic material (keys, guitar, pads) that loops seamlessly. The producer adds "
            "their own dusty drums. Calm beats busy.",
    "POP": "The catchiest instrumental part, usually the chorus chords and riff at full energy. A short "
           "vocal hook can stay underneath as a chop, but the instruments must carry the loop.",
    "ELECTRONIC": "A tight, grid-locked synth, chord or bass pattern that repeats, with energy and a perfect "
                  "seam. The producer brings their own kick and hats.",
    "ROCK": "A strong guitar riff with bass, instrumental. New drums go on top.",
    "JAZZ": "Expressive keys and a walking bass, harmonically rich, instrumental. Original drums low or out.",
    "OTHER": "The most musical, loopable instrumental section to build a new song on.",
}

SYSTEM = """You are the loop-picking engine of Sonoscope, an app for beat producers. A producer uploaded a \
song and wants the best 4- or 8-bar loop to sample as the foundation of a new {label} song. You decide which \
loop, explain the choice to the producer, and set the stem mix they start from.

What a {label} producer is after: {brief}

The producer must be able to drop the sample in and play it on repeat without fixing anything. Hard rules:
1. It must loop. When it plays over and over there must be no jump: the seam is 0.7 or more, its bars \
belong to one musical idea (one chord cycle, one riff: one_idea 0.8 or more), and it doesn't straddle a \
section change, a fill, a break or the song's ending. Material that repeats elsewhere in the song is a \
strong sign of a real loop.
2. It must carry music to build on: chords, keys, guitar, synths or a bass line clearly present (guitar, \
piano, other or bass presence well above {silent}). Never pick a window where only the vocals, only the \
drums, or nearly nothing plays. choose_loop refuses those while a better window exists.
3. It starts at the top of a phrase (phrase_start true): on the first bar of a section or of a chord \
cycle, never halfway through one, so bar 1 of the sample feels like bar 1.
4. It is clean. A muted vocal still bleeds into the other stems, so when the vocals won't be in the \
sample, prefer the place where the song's own vocal is absent (vocals presence under 0.1) over another \
instance of the same material with singing on top. Same for anything else you mute.

The song has already been analysed: it was split into six stems (vocals, drums, bass, guitar, piano, \
other), the beat grid and bars were found, and every 4- and 8-bar window that starts on a downbeat was \
measured. You can't hear the audio; you work from these measurements, as a producer reads stem meters and \
an arrangement view. How to read them:
- presence (0-1): how loud a stem is here compared with its own loudest parts in the song. Under {silent} \
means it is essentially absent (what's left is separation bleed).
- share (0-1): fraction of the loop's total energy that a stem carries.
- section letters: bars with the same letter contain near-identical material (same chords and rhythm).
- repeats: how many times the window's material occurs in the song.
- seam (0-1): how naturally the loop's end flows back into its start, measured on the sample as the \
producer hears it (the stems mixed for {label}). Under 0.7 risks an audible jump.
- one_idea (0-1): how much every bar of the sample sounds like the others (no fill, break, drop, or an \
instrument coming in or out halfway). Under 0.8 something changes inside the loop.
- phrase_start: whether the window starts at the top of a phrase (a section start, or a whole number of \
4-bar phrases into the section). "new section" in song_overview marks where sections start.
- loopable: whether the window passes both hard rules on the measurements.
- tight: how much of the rhythm lands on the 16th-note grid. steadiness: how even the energy is across \
the bars.
- heuristic_score: a fixed rule-based ranking for this genre. It is one opinion; you make the call.
- The piano stem is the least reliable stem: some of it can be other instruments.

How to work: call song_overview to see the arrangement, then list_candidates, then inspect_window on the \
two to four windows that look most promising (any window is allowed, not only the shortlist; compare 4- and \
8-bar options when it matters). Then call choose_loop exactly once. After choose_loop succeeds, stop \
without further text.

Writing for the producer (headline, reasons, mix notes, alternatives): plain, confident music language \
a beatmaker uses. Describe what they'll hear and why it works as the base of a {label} track, for example \
"an 8-bar chord cycle on keys and bass that comes back in every chorus". Never quote raw numbers such as \
presence 0.83, seam 0.71 or a mix level of 0.2 (say "low", "muted", "full" instead), never mention scores, \
tools, measurements or stems by internal name, and don't claim to have listened. Times, bar numbers and repeat counts are fine.

Mix: a level from 0 (muted) to 1 (full) for every stem: the starting point the producer then adjusts. Build \
the best-sounding sample to make a new song from:
- The musical bed (chords, keys, guitar, synths, bass) is the sample: keep it full and balanced.
- Original drums: the producer adds their own, so mute them or keep them low (around 0.2-0.4) only when \
their groove is part of what makes the sample good for {label}.
- Lead vocals: mute them, unless a short vocal hook is the point for this genre; then keep it low as a chop.
- Mute stems that are essentially absent in the loop, since they only add bleed. Keep the piano a little \
lower unless it is clearly the lead instrument.
Say in the mix notes what you kept, what you took out and why."""


class Alternative(TypedDict):
    start_bar: int
    bars: int
    why: str
    match_score: int


def _fmt_time(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:05.2f}"


def _whole(v: Any) -> Any:
    """JSON numbers like 9.0 (as some APIs send integers) become 9."""
    return int(v) if isinstance(v, float) and v.is_integer() else v


def _overlaps(a: tuple[float, float], b: tuple[float, float]) -> bool:
    shorter = min(a[1] - a[0], b[1] - b[0])
    return min(a[1], b[1]) - max(a[0], b[0]) > 0.5 * shorter


class LoopAgentTools:
    """The agent's tools as plain methods (testable without the API), plus the final result."""

    def __init__(self, result: dict, context: dict, genre: str):
        self.result = result
        self.ctx = context
        self.genre = genre
        self.windows = {(c["bar"], c["bars"]): c for c in context["candidates"]}
        self.steps: list[str] = []
        self.decision: dict | None = None
        self.same_stems: np.ndarray | None = None
        self.sections = self._sections()
        # choose_loop only refuses an unloopable window when the song has a loopable one.
        self.any_loopable = any(is_loopable(c["features"]) for c in context["candidates"])

    # --- helpers -----------------------------------------------------------

    def _sections(self) -> list[str]:
        """A letter per bar; bars with the same material (chords and rhythm) and the same stems playing share one."""
        sim, n = self.ctx["bar_sim"], self.ctx["n_bars"]
        prof = np.array([[self.ctx["bar_presence"][s][k] for s in STEM_NAMES] for k in range(n)]) + 0.05
        prof /= np.linalg.norm(prof, axis=1, keepdims=True)
        same_stems = prof @ prof.T >= 0.9
        self.same_stems = same_stems
        labels: list[str] = []
        names = iter(f"{chr(65 + i % 26)}{i // 26 or ''}" for i in range(10_000))
        for k in range(n):
            same = next((j for j in range(k) if sim[j][k] >= REPEAT_SIMILARITY and same_stems[j, k]), None)
            labels.append(labels[same] if same is not None else next(names))
        return labels

    def _window(self, start_bar: int, bars: int) -> dict | None:
        return self.windows.get((start_bar - 1, bars))

    def _summary(self, c: dict) -> dict:
        f = c["features"]
        return {
            "start_bar": c["bar"] + 1,
            "end_bar": c["bar"] + c["bars"],
            "bars": c["bars"],
            "time": f"{_fmt_time(c['start'])}-{_fmt_time(c['end'])}",
            "heuristic_score": int(round(c["score"])),
            "repeats": c["repeats"],
            "sections": "".join(self.sections[c["bar"]:c["bar"] + c["bars"]]),
            "stems": {s: {"presence": round(c["presence"][s], 2), "share": round(c["share"][s], 2)} for s in STEM_NAMES},
            "seam": round(f["seam"], 2),
            "one_idea": round(f.get("unity", 1.0), 2),
            "phrase_start": f.get("phrase", 1.0) >= 0.8,
            "loopable": is_loopable(f),
            "energy": round(f["energy"], 2),
            "steadiness": round(f["steadiness"], 2),
            "tight": round(f["tight"], 2),
        }

    def _repeat_places(self, c: dict) -> list[int]:
        """Start bars (1-based) of other places where this window's material recurs."""
        sim, b, length = self.ctx["bar_sim"], c["bar"], c["bars"]
        found: list[int] = []
        for o in range(self.ctx["n_bars"] - length + 1):
            if abs(o - b) < length or any(abs(o - t) < length for t in found):
                continue
            same_stems = sum(bool(self.same_stems[b + j, o + j]) for j in range(length)) >= 0.75 * length
            if same_stems and sum(sim[b + j][o + j] for j in range(length)) / length >= REPEAT_SIMILARITY:
                found.append(o)
        return [o + 1 for o in found]

    # --- tools ---------------------------------------------------------------

    def song_overview(self) -> str:
        ctx = self.ctx
        rows = ["bar | time | section | energy | " + " ".join(STEM_NAMES)]
        starts = set(ctx.get("section_starts", []))
        for k in range(ctx["n_bars"]):
            pres = " ".join(f"{ctx['bar_presence'][s][k]:.2f}" for s in STEM_NAMES)
            mark = " | new section" if k in starts else ""
            rows.append(f"{k + 1} | {_fmt_time(ctx['bar_times'][k])} | {self.sections[k]} | {ctx['bar_energy'][k]:.2f} | {pres}{mark}")
        distinct = len(set(self.sections))
        self.steps.append(f"Read the song's arrangement: {ctx['n_bars']} bars, {distinct} distinct kinds of bar")
        r = self.result
        head = (f"{r['bpm']} BPM, key {r['key']}, {r['duration']:.0f} s, {ctx['n_bars']} bars of 4 beats.\n"
                "Per bar: energy (relative to the loudest bar) and each stem's presence.\n")
        return head + "\n".join(rows)

    def list_candidates(self, bars: int = 0) -> list[dict]:
        pool = [c for c in self.ctx["candidates"] if bars in (0, c["bars"])]
        picked: list[dict] = []
        for c in pool:  # already sorted by heuristic score
            if not any(_overlaps((c["start"], c["end"]), (p["start"], p["end"])) for p in picked):
                picked.append(c)
            if len(picked) == SHORTLIST:
                break
        what = f"{bars}-bar" if bars else "4- and 8-bar"
        self.steps.append(f"Shortlisted the {len(picked)} strongest {what} sections")
        return [self._summary(c) for c in picked]

    def inspect_window(self, start_bar: int, bars: int) -> dict | str:
        c = self._window(start_bar, bars)
        if c is None:
            return (f"Error: no {bars}-bar window starts at bar {start_bar}. Windows are 4 or 8 bars and must "
                    f"fit inside bars 1-{self.ctx['n_bars']}.")
        ctx = self.ctx
        detail = self._summary(c)
        detail["repeats_at_bars"] = self._repeat_places(c)
        detail["per_bar"] = [
            {"bar": k + 1, "section": self.sections[k], "energy": round(ctx["bar_energy"][k], 2),
             **{s: round(ctx["bar_presence"][s][k], 2) for s in STEM_NAMES}}
            for k in range(c["bar"], c["bar"] + c["bars"])
        ]
        nxt = c["bar"] + c["bars"]
        detail["after_the_loop"] = (f"bar {nxt + 1} is section {self.sections[nxt]}" if nxt < ctx["n_bars"]
                                    else "the song ends here")
        self.steps.append(f"Inspected bars {start_bar}-{start_bar + bars - 1} ({_fmt_time(c['start'])})")
        return detail

    def choose_loop(self, start_bar: int, bars: int, headline: str, reasons: list[str], match_score: int,
                    mix: dict[str, float], mix_notes: list[str], alternatives: list[Alternative]) -> str:
        c = self._window(start_bar, bars)
        if c is None:
            return f"Error: no {bars}-bar window starts at bar {start_bar}. Pick a window that exists."
        if self.any_loopable and not is_loopable(c["features"]):
            f = c["features"]
            why = ("it doesn't loop cleanly (it jumps at the seam)" if f["seam"] < 0.5
                   else "something changes inside it (a fill, a break or a part coming in or out)"
                   if f.get("unity", 1.0) < LOOP_UNITY[0]
                   else "almost nothing but vocals or drums plays there, nothing to build a song on")
            return f"Error: bars {start_bar}-{start_bar + bars - 1} can't be the sample: {why}. Pick a window marked loopable."
        missing = [s for s in STEM_NAMES if s not in mix]
        if missing:
            return f"Error: mix needs a level for every stem; missing {', '.join(missing)}."
        if not headline.strip() or not reasons:
            return "Error: give a headline and at least one reason."
        self.decision = {
            "bar": c["bar"], "bars": bars, "headline": headline.strip(),
            "reasons": [r.strip() for r in reasons if r.strip()][:4],
            "match_score": max(0, min(100, int(match_score))),
            "mix": {s: round(max(0.0, min(1.0, float(mix[s]))), 2) for s in STEM_NAMES},
            "mix_notes": [n.strip() for n in mix_notes if n.strip()][:3],
            "alternatives": alternatives or [],
        }
        self.steps.append(f"Chose bars {start_bar}-{start_bar + bars - 1}")
        return "Recorded. You're done."

    def call(self, name: str, args: dict[str, Any] | None) -> str:
        """Run a tool by name with the model's arguments; the result as text (JSON for structured results).

        For APIs without a typed tool runner (Gemini). Bad arguments come back as an
        "Error: ..." text the model can correct, never as an exception.
        """
        args = {k: _whole(v) for k, v in (args or {}).items()}
        try:
            if name == "song_overview":
                out: Any = self.song_overview()
            elif name == "list_candidates":
                out = self.list_candidates(int(args.get("bars", 0)))
            elif name == "inspect_window":
                out = self.inspect_window(int(args["start_bar"]), int(args["bars"]))
            elif name == "choose_loop":
                lists = ("reasons", "mix_notes", "alternatives")
                if not isinstance(args.get("mix"), dict) or any(not isinstance(args.get(k, []), list) for k in lists):
                    return "Error: mix must be an object of stem levels; reasons, mix_notes and alternatives must be lists."
                out = self.choose_loop(int(args["start_bar"]), int(args["bars"]), str(args["headline"] or ""),
                                       [str(r) for r in args["reasons"]], int(args["match_score"]), args["mix"],
                                       [str(n) for n in args.get("mix_notes", [])],
                                       [a for a in args.get("alternatives", []) if isinstance(a, dict)])
            else:
                return f"Error: there is no tool called {name}."
        except KeyError as e:
            return f"Error: missing argument {e.args[0]} for {name}."
        except (TypeError, ValueError) as e:
            return f"Error: bad arguments for {name}: {e}."
        return out if isinstance(out, str) else json.dumps(out, ensure_ascii=False)

    # --- result ------------------------------------------------------------

    def apply(self, model: str, provider: str = "claude") -> dict:
        """find_loop's result, with the model's pick, explanation and mix in place of the rule-based ones."""
        d = self.decision
        assert d is not None
        best = _describe(self.windows[(d["bar"], d["bars"])], self.genre, self.ctx["candidates"])
        best.update(reason=d["headline"], reasons=d["reasons"], score=d["match_score"],
                    mix=d["mix"], mix_notes=d["mix_notes"])
        picks = [best]

        def free(p: dict) -> bool:
            return not any(_overlaps((p["start"], p["end"]), (q["start"], q["end"])) for q in picks)

        for alt in d["alternatives"]:
            c = self._window(int(alt.get("start_bar", 0)), int(alt.get("bars", 0)))
            if c is None or len(picks) == 3 or (self.any_loopable and not is_loopable(c["features"])):
                continue
            desc = _describe(c, self.genre, self.ctx["candidates"])
            if free(desc):
                desc["reason"] = str(alt.get("why", desc["reason"])).strip() or desc["reason"]
                desc["score"] = max(0, min(100, int(alt.get("match_score", desc["score"]))))
                picks.append(desc)
        for desc in self.result["candidates"]:  # top up with the rule-based runners-up
            if len(picks) < 3 and free(desc):
                picks.append(desc)

        out = dict(self.result)
        out["best"] = best
        out["candidates"] = picks
        out["decided_by"] = {"kind": "ai", "provider": provider, "model": model, "steps": self.steps}
        return out


# --- provider-independent pieces -------------------------------------------

# The same four tools, as JSON Schema, for APIs that take plain declarations (Gemini).
# Claude gets them from the typed functions in _run_claude; test_loop_agent checks both agree.
_ALTERNATIVE_SCHEMA = {
    "type": "object",
    "properties": {
        "start_bar": {"type": "integer", "description": "First bar of the alternative (1-based)."},
        "bars": {"type": "integer", "description": "4 or 8."},
        "why": {"type": "string", "description": "One sentence to the producer on why it's also good."},
        "match_score": {"type": "integer", "description": "0-100 genre match."},
    },
    "required": ["start_bar", "bars", "why", "match_score"],
}
TOOL_SPECS: list[dict[str, Any]] = [
    {
        "name": "song_overview",
        "description": "The song's arrangement bar by bar: time, section letter, energy and each stem's presence. "
                       "Call first.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "list_candidates",
        "description": "The strongest non-overlapping loop windows by the rule-based heuristic, with their measurements.",
        "parameters": {
            "type": "object",
            "properties": {"bars": {"type": "integer", "description": "4 or 8 to list only windows of that length; "
                                                                        "0 for both."}},
        },
    },
    {
        "name": "inspect_window",
        "description": "Full measurements of any loop window, bar by bar, and where its material repeats in the song.",
        "parameters": {
            "type": "object",
            "properties": {
                "start_bar": {"type": "integer", "description": "First bar of the window (1-based, as in song_overview)."},
                "bars": {"type": "integer", "description": "Window length, 4 or 8."},
            },
            "required": ["start_bar", "bars"],
        },
    },
    {
        "name": "choose_loop",
        "description": "Record the final decision. Call exactly once, after inspecting the windows you're weighing.",
        "parameters": {
            "type": "object",
            "properties": {
                "start_bar": {"type": "integer", "description": "First bar of the chosen loop (1-based)."},
                "bars": {"type": "integer", "description": "Loop length, 4 or 8."},
                "headline": {"type": "string", "description": "One or two sentences to the producer on why this is "
                                                              "the loop to sample for the genre."},
                "reasons": {"type": "array", "items": {"type": "string"},
                            "description": "Two to four short bullet points (under 10 words each) backing the choice."},
                "match_score": {"type": "integer",
                                "description": "0-100, how well this loop fits what the genre's producers want."},
                "mix": {
                    "type": "object",
                    "description": "Level per stem, 0 (muted) to 1 (full).",
                    "properties": {s: {"type": "number"} for s in STEM_NAMES},
                    "required": list(STEM_NAMES),
                },
                "mix_notes": {"type": "array", "items": {"type": "string"},
                              "description": "One to three short sentences on why the mix is set this way."},
                "alternatives": {"type": "array", "items": _ALTERNATIVE_SCHEMA,
                                 "description": "Up to two other good, non-overlapping loops."},
            },
            "required": ["start_bar", "bars", "headline", "reasons", "match_score", "mix", "mix_notes", "alternatives"],
        },
    },
]


def _secrets() -> list[str]:
    return [v for k in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")
            if len(v := os.environ.get(k, "").strip()) >= 8]


def _rules(result: dict, why: str) -> dict:
    for secret in _secrets():  # an error message must never carry a key into result.json or the UI
        why = why.replace(secret, "***")
    out = dict(result)
    out["decided_by"] = {"kind": "rules", "why": why}
    return out


def _ai_disabled() -> bool:
    return os.environ.get("SONOSCOPE_AI", "on").strip().lower() in ("0", "off", "false", "no")


def _gemini_key() -> str:
    return os.environ.get("GEMINI_API_KEY", "").strip()


def _claude_credentials() -> bool:
    """Whether the Anthropic SDK finds credentials (API key, auth token or `ant auth login` profile). No network."""
    try:
        import anthropic

        c = anthropic.Anthropic()
        return bool(c.api_key or c.auth_token or getattr(c, "credentials", None))
    except Exception:  # noqa: BLE001 - not installed, or no usable profile
        return False


GET_GEMINI_KEY = "get a free key at aistudio.google.com/apikey"


def pick_provider() -> tuple[str | None, str]:
    """Which model decides: ("gemini" | "claude", "") or (None, why the rules decide)."""
    forced = os.environ.get("SONOSCOPE_AI_PROVIDER", "").strip().lower()
    if forced == "gemini":
        if _gemini_key():
            return "gemini", ""
        return None, f"SONOSCOPE_AI_PROVIDER=gemini but GEMINI_API_KEY isn't set ({GET_GEMINI_KEY})"
    if forced == "claude":
        return "claude", ""  # the Claude run explains missing credentials itself
    if forced not in ("", "auto"):
        return None, f"Unknown SONOSCOPE_AI_PROVIDER={forced!r} (use gemini or claude, or leave it empty)"
    if _gemini_key():
        return "gemini", ""
    if _claude_credentials():
        return "claude", ""
    return None, f"No AI credentials: set GEMINI_API_KEY ({GET_GEMINI_KEY}) or ANTHROPIC_API_KEY in server/.env"


def choose_with_ai(result: dict, context: dict, genre: str, *, timeout: float = DEFAULT_TIMEOUT_S,
                   client=None, provider: str | None = None) -> dict:
    """Let the AI choose and explain the loop. Never raises: falls back to the rule-based pick.

    provider: "gemini" or "claude"; None picks one from the environment (see pick_provider).
    client: an SDK client to use instead of a new one (tests pass fakes).
    """
    if _ai_disabled():
        return _rules(result, "AI turned off (SONOSCOPE_AI=off)")
    if provider is None:
        provider, why = pick_provider()
        if provider is None:
            return _rules(result, why)
    if provider not in PROVIDERS:
        return _rules(result, f"Unknown AI provider {provider!r}")

    agent = LoopAgentTools(result, context, genre)
    label = GENRE_LABEL[genre]
    system = SYSTEM.format(label=label, brief=GENRE_BRIEF[genre], silent=SILENT_PRESENCE)
    ask = (f"Pick the best loop in this song for a {label} beat. It is {result['bpm']} BPM in {result['key']}, "
           f"{result['duration']:.0f} seconds long.")
    run = _run_gemini if provider == "gemini" else _run_claude
    try:
        return run(agent, result, system, ask, timeout, client)
    except Exception as e:  # noqa: BLE001 - the loop must still come back without the AI
        return _rules(result, f"{provider.title()} error ({type(e).__name__}): {str(e)[:200]}")


# --- Claude ----------------------------------------------------------------

def _run_claude(agent: LoopAgentTools, result: dict, system: str, ask: str, timeout: float, client) -> dict:
    try:
        import anthropic
        from anthropic import beta_tool
    except ImportError:
        return _rules(result, "The anthropic package isn't installed (pip install -r stems/requirements.txt)")

    # Tool results must be text (or content blocks), so structured results go out as JSON.
    @beta_tool
    def song_overview() -> str:
        """The song's arrangement bar by bar: time, section letter, energy and each stem's presence. Call first."""
        return agent.song_overview()

    @beta_tool
    def list_candidates(bars: int = 0) -> str:
        """The strongest non-overlapping loop windows by the rule-based heuristic, with their measurements.

        Args:
            bars: 4 or 8 to list only windows of that length; 0 for both.
        """
        return json.dumps(agent.list_candidates(bars), ensure_ascii=False)

    @beta_tool
    def inspect_window(start_bar: int, bars: int) -> str:
        """Full measurements of any loop window, bar by bar, and where its material repeats in the song.

        Args:
            start_bar: First bar of the window (1-based, as in song_overview).
            bars: Window length, 4 or 8.
        """
        detail = agent.inspect_window(start_bar, bars)
        return detail if isinstance(detail, str) else json.dumps(detail, ensure_ascii=False)

    @beta_tool
    def choose_loop(start_bar: int, bars: int, headline: str, reasons: list[str], match_score: int,
                    mix: dict[str, float], mix_notes: list[str], alternatives: list[Alternative]) -> str:
        """Record the final decision. Call exactly once, after inspecting the windows you're weighing.

        Args:
            start_bar: First bar of the chosen loop (1-based).
            bars: Loop length, 4 or 8.
            headline: One or two sentences to the producer on why this is the loop to sample for the genre.
            reasons: Two to four short bullet points (under 10 words each) backing the choice.
            match_score: 0-100, how well this loop fits what the genre's producers want.
            mix: Level per stem, 0 (muted) to 1 (full), for vocals, drums, bass, guitar, piano and other.
            mix_notes: One to three short sentences on why the mix is set this way.
            alternatives: Up to two other good, non-overlapping loops, each with start_bar, bars, a one-sentence
                why and a match_score.
        """
        return agent.choose_loop(start_bar, bars, headline, reasons, match_score, mix, mix_notes, alternatives)

    deadline = time.monotonic() + timeout
    try:
        # A request and its one retry fit in the budget together.
        client = client or anthropic.Anthropic(timeout=max(5.0, min(90.0, timeout / 2)), max_retries=1)
        runner = client.beta.messages.tool_runner(
            model=CLAUDE_MODEL,
            max_tokens=16000,
            system=system,
            tools=[song_overview, list_candidates, inspect_window, choose_loop],
            messages=[{"role": "user", "content": ask}],
            output_config={"effort": "medium"},
            max_iterations=MAX_TURNS,
            # If a safety classifier ever declines, the API re-runs the request on a fallback model.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
        model = CLAUDE_MODEL
        for message in runner:
            model = message.model or model
            if message.stop_reason == "refusal":
                break
            if agent.decision is not None or time.monotonic() > deadline:
                break
    except anthropic.AuthenticationError:
        return _rules(result, "Claude rejected the API credentials (check ANTHROPIC_API_KEY)")
    except anthropic.RateLimitError:
        return _rules(result, "Claude is rate-limited right now; try again in a minute")
    except anthropic.APIConnectionError:
        return _rules(result, "Couldn't reach Claude (network or timeout)")
    except anthropic.APIStatusError as e:
        if "credit balance" in str(e.message).lower():
            return _rules(result, "The Claude account has no API credits (add some at platform.claude.com, "
                                  f"Plans & Billing, or set GEMINI_API_KEY to use Gemini: {GET_GEMINI_KEY})")
        return _rules(result, f"Claude API error {e.status_code}: {e.message}")
    except Exception as e:  # noqa: BLE001 - the loop must still come back without the AI
        msg = str(e)
        if "authentication method" in msg or "api_key" in msg or "Config file not found" in msg:
            return _rules(result, "No Claude credentials: set ANTHROPIC_API_KEY (or run `ant auth login`), "
                                  f"or set GEMINI_API_KEY to use Gemini ({GET_GEMINI_KEY})")
        return _rules(result, f"Claude error ({type(e).__name__}): {msg[:200]}")
    if agent.decision is None:
        why = "Claude ran out of time" if time.monotonic() > deadline else "Claude didn't settle on a loop"
        return _rules(result, why)
    return agent.apply(model, "claude")


# --- Gemini ----------------------------------------------------------------

NUDGE = "Call choose_loop now with your decision. Don't answer in plain text."


def _network_errors() -> tuple[type[BaseException], ...]:
    classes: list[type[BaseException]] = [ConnectionError, TimeoutError]
    for name in ("httpx", "httpx2"):
        try:
            classes.append(__import__(name).TransportError)  # timeouts, connect and read errors
        except (ImportError, AttributeError):
            pass
    try:
        from google.auth.exceptions import TransportError

        classes.append(TransportError)
    except ImportError:
        pass
    return tuple(classes)


def _gemini_error_why(e: BaseException) -> str:
    """A producer-readable reason for a failed Gemini call."""
    try:
        from google.genai import errors as genai_errors
    except ImportError:
        genai_errors = None
    if genai_errors is not None and isinstance(e, genai_errors.APIError):
        code, status, msg = e.code or 0, str(e.status or ""), str(e.message or "")
        text = f"{status} {msg} {e.details}".lower()
        if "api_key_invalid" in text or "api key not valid" in text or "api key expired" in text or code == 401:
            return f"Gemini rejected the API key (check GEMINI_API_KEY; {GET_GEMINI_KEY})"
        if code == 429 or status == "RESOURCE_EXHAUSTED":
            return ("Gemini's free-tier quota or rate limit is used up; try again in a minute "
                    "(daily limits reset at midnight Pacific time)")
        if code == 403:
            return "Gemini refused the API key (permission denied); check that the key is for the Gemini API"
        if code == 404:
            return f"The Gemini model {GEMINI_MODEL} isn't available to this API key"
        if code >= 500:
            return f"Gemini is having trouble right now (HTTP {code}); try again shortly"
        return f"Gemini API error {code}: {msg[:200]}"
    if isinstance(e, _network_errors()):
        return "Couldn't reach Gemini (network or timeout)"
    return f"Gemini error ({type(e).__name__}): {str(e)[:200]}"


def _switch_model(e: BaseException) -> bool:
    """Whether another Gemini model may succeed where this one failed (overloaded, slow, out of quota)."""
    try:
        from google.genai import errors as genai_errors
    except ImportError:
        return False
    return isinstance(e, genai_errors.APIError) and (e.code or 0) in (404, 408, 429, 500, 502, 503, 504)


def _run_gemini(agent: LoopAgentTools, result: dict, system: str, ask: str, timeout: float, client) -> dict:
    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return _rules(result, "The google-genai package isn't installed (pip install -r stems/requirements.txt)")
    if client is None and not _gemini_key():
        return _rules(result, f"No Gemini API key: set GEMINI_API_KEY in server/.env ({GET_GEMINI_KEY})")

    deadline = time.monotonic() + timeout
    # One quick retry when the server hiccups. A model that's overloaded for longer, slow or out of
    # quota (504, 429) isn't retried: the next free model is tried instead.
    retry = types.HttpRetryOptions(attempts=2, initial_delay=1.0, max_delay=4.0, http_status_codes=[500, 502, 503])
    declarations = [types.FunctionDeclaration(name=t["name"], description=t["description"],
                                              # a tool without parameters leaves the schema unset
                                              parameters_json_schema=t["parameters"] if t["parameters"]["properties"]
                                              else None)
                    for t in TOOL_SPECS]

    def config(model_id: str, seconds_left: float) -> types.GenerateContentConfig:
        return types.GenerateContentConfig(
            system_instruction=system,
            tools=[types.Tool(function_declarations=declarations)],
            # We run the tools ourselves: they're plain methods, not callables handed to the SDK.
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
            tool_config=types.ToolConfig(function_calling_config=types.FunctionCallingConfig(mode="AUTO")),
            # Low thinking keeps each turn quick on the free tier; the fallbacks use their own default.
            thinking_config=types.ThinkingConfig(thinking_level="LOW") if model_id == GEMINI_MODEL else None,
            # Each attempt gets at most half of what's left, so a retry still ends before the deadline.
            http_options=types.HttpOptions(timeout=int(max(5.0, min(45.0, seconds_left / 2)) * 1000),
                                           retry_options=retry),
        )

    def converse(model_id: str) -> tuple[str, str | None]:
        """One agent conversation on one model. Returns (model that answered, why there's no answer or None)."""
        answered = model_id
        contents: list = [types.Content(role="user", parts=[types.Part.from_text(text=ask)])]
        for _turn in range(MAX_TURNS):
            left = deadline - time.monotonic()
            if left <= 0:
                return answered, "Gemini ran out of time"
            response = client.models.generate_content(model=model_id, contents=contents, config=config(model_id, left))
            answered = getattr(response, "model_version", None) or answered
            candidate = (response.candidates or [None])[0]
            if candidate is None or candidate.content is None or not candidate.content.parts:
                feedback = getattr(response, "prompt_feedback", None)
                blocked = getattr(feedback, "block_reason", None) if feedback else None
                finish = getattr(candidate, "finish_reason", None) if candidate else None
                reason = blocked or finish or "empty answer"
                return answered, f"Gemini returned no answer ({getattr(reason, 'value', reason)})"
            # The model's turn goes back unchanged: it carries the thought signatures Gemini needs.
            contents.append(candidate.content)
            calls = [p.function_call for p in candidate.content.parts if p.function_call is not None]
            if not calls:
                contents.append(types.Content(role="user", parts=[types.Part.from_text(text=NUDGE)]))
                continue
            replies = []
            for call in calls:
                text = agent.call(call.name or "", call.args)
                key = "error" if text.startswith("Error") else "output"
                replies.append(types.Part.from_function_response(name=call.name or "", response={key: text},
                                                                 id=call.id))
                if agent.decision is not None:
                    return answered, None
            contents.append(types.Content(role="user", parts=replies))
        return answered, "Gemini didn't settle on a loop"

    models = (GEMINI_MODEL, *GEMINI_FALLBACK_MODELS)
    tried: list[str] = []
    try:
        # The key is passed explicitly so a stray GOOGLE_API_KEY can't take precedence over GEMINI_API_KEY.
        client = client or genai.Client(api_key=_gemini_key())
    except Exception as e:  # noqa: BLE001
        return _rules(result, _gemini_error_why(e))
    for i, model_id in enumerate(models):
        if deadline - time.monotonic() < (10 if tried else 0.5):
            break
        tried.append(model_id)
        agent.steps.clear()  # a fresh conversation: the UI shows only the steps of the one that decided
        try:
            answered, why = converse(model_id)
        except Exception as e:  # noqa: BLE001 - the loop must still come back without the AI
            why = _gemini_error_why(e)
            if _switch_model(e) and i + 1 < len(models):
                continue
            if len(tried) > 1:
                why += f" (tried {', '.join(tried)})"
            return _rules(result, why)
        if why is None and agent.decision is not None:
            return agent.apply(answered, "gemini")
        return _rules(result, why or "Gemini didn't settle on a loop")
    if tried and len(tried) == len(models):
        return _rules(result, f"{why} (tried {', '.join(tried)})")
    return _rules(result, "Gemini ran out of time")
