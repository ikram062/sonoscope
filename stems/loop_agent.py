"""The agentic step: Claude decides which loop to sample and explains why.

find_loop() measures every 4- and 8-bar window of the song: which stems play
and how loud, how often the material repeats, how cleanly it loops, energy,
groove. Here a Claude agent works through those measurements with tools: it
reads the song's structure, shortlists windows, inspects the ones it finds
promising (any window, not only the shortlist) and then decides on the loop,
writes the explanation and sets the stem mix for the genre.

Claude can't hear the audio. It reasons over what find_loop measured, the way
a producer reads stem meters and an arrangement view. The audio work itself
(stems, beat grid, loop bounds, metronome clicks) stays in find_loop.

If Claude can't be reached (no credentials, no network, timeout), the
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
from typing import TypedDict

import numpy as np

from find_loop import GENRE_LABEL, REPEAT_SIMILARITY, SILENT_PRESENCE, STEM_NAMES, _describe

MODEL = "claude-opus-5-5"
MAX_TURNS = 12  # API round trips; a typical decision takes 4-6
DEFAULT_TIMEOUT_S = 150.0
SHORTLIST = 10

# What a producer sampling for each genre is after. Given to Claude as context.
GENRE_BRIEF = {
    "HIP_HOP": "A loop to rap over: punchy, clean drums and a solid bass line, ideally an instrumental "
               "stretch with little or no lead vocal. Material that repeats and loops seamlessly.",
    "RNB": "Lush chords and a smooth bass line with room for a singer. Drums can sit back. "
           "Avoid sections dominated by a lead vocal.",
    "LOFI": "Warm, mellow harmonic material (keys, guitar, pads) that loops seamlessly. The producer "
            "adds their own dusty drums, so drums in the loop matter little. Calm beats busy.",
    "POP": "The catchiest, most recognisable part, usually the chorus hook, vocals included, at full energy.",
    "ELECTRONIC": "A tight, steady, grid-locked groove that repeats, mostly instrumental, with energy "
                  "and a perfect seam.",
    "ROCK": "A strong guitar riff over driving drums, instrumental.",
    "JAZZ": "Expressive keys and a walking bass, harmonically rich, soft drums, instrumental.",
    "OTHER": "The most musical, loopable section: a strong groove that repeats and loops cleanly.",
}

SYSTEM = """You are the loop-picking engine of Sonoscope, an app for beat producers. A producer uploaded a \
song and wants the best 4- or 8-bar loop to sample for a {label} beat. You decide which loop, explain the \
choice to the producer, and set the stem mix.

What a {label} producer is after: {brief}

The song has already been analysed: it was split into six stems (vocals, drums, bass, guitar, piano, \
other), the beat grid and bars were found, and every 4- and 8-bar window that starts on a downbeat was \
measured. You can't hear the audio; you work from these measurements, as a producer reads stem meters and \
an arrangement view. How to read them:
- presence (0-1): how loud a stem is here compared with its own loudest parts in the song. Under {silent} \
means it is essentially absent (what's left is separation bleed).
- share (0-1): fraction of the loop's total energy that a stem carries.
- section letters: bars with the same letter contain near-identical material (same chords and rhythm).
- repeats: how many times the window's material occurs in the song. Material that comes back is a strong \
sign of a hook or main groove.
- seam (0-1): how naturally the loop's end flows back into its start. Under 0.6 risks an audible jump.
- tight: how much of the rhythm lands on the 16th-note grid. steadiness: how even the energy is across \
the bars.
- heuristic_score: a fixed rule-based ranking for this genre. It is one opinion; you make the call.
- The piano stem is the least reliable stem: some of it can be other instruments.

How to work: call song_overview to see the arrangement, then list_candidates, then inspect_window on the \
two to four windows that look most promising for this genre (any window is allowed, not only the \
shortlist; compare 4- and 8-bar options when it matters). Then call choose_loop exactly once. After \
choose_loop succeeds, stop without further text.

Writing for the producer (headline, reasons, mix notes, alternatives): plain, confident music language \
a beatmaker uses. Describe what they'll hear and why it works for {label}, for example "the drums drop to \
just kick and bass here" or "this 8-bar chord cycle comes back in every chorus". Never quote raw numbers \
such as presence 0.83 or seam 0.71, never mention scores, tools, measurements or stems by internal name, \
and don't claim to have listened. Times, bar numbers and repeat counts are fine.

Mix: a level from 0 (muted) to 1 (full) for every stem. Keep what a {label} producer would sample and \
mute what gets in the way (usually the lead vocal, unless the genre wants the hook). Mute stems that are \
essentially absent in the loop, since they only add bleed. Keep the piano a little lower unless it is \
clearly the lead instrument."""


class Alternative(TypedDict):
    start_bar: int
    bars: int
    why: str
    match_score: int


def _fmt_time(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:05.2f}"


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
        for k in range(ctx["n_bars"]):
            pres = " ".join(f"{ctx['bar_presence'][s][k]:.2f}" for s in STEM_NAMES)
            rows.append(f"{k + 1} | {_fmt_time(ctx['bar_times'][k])} | {self.sections[k]} | {ctx['bar_energy'][k]:.2f} | {pres}")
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

    # --- result ------------------------------------------------------------

    def apply(self, model: str) -> dict:
        """find_loop's result, with Claude's pick, explanation and mix in place of the rule-based ones."""
        d = self.decision
        assert d is not None
        best = _describe(self.windows[(d["bar"], d["bars"])], self.genre)
        best.update(reason=d["headline"], reasons=d["reasons"], score=d["match_score"],
                    mix=d["mix"], mix_notes=d["mix_notes"])
        picks = [best]

        def free(p: dict) -> bool:
            return not any(_overlaps((p["start"], p["end"]), (q["start"], q["end"])) for q in picks)

        for alt in d["alternatives"]:
            c = self._window(int(alt.get("start_bar", 0)), int(alt.get("bars", 0)))
            if c is None or len(picks) == 3:
                continue
            desc = _describe(c, self.genre)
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
        out["decided_by"] = {"kind": "ai", "model": model, "steps": self.steps}
        return out


def _rules(result: dict, why: str) -> dict:
    out = dict(result)
    out["decided_by"] = {"kind": "rules", "why": why}
    return out


def _ai_disabled() -> bool:
    return os.environ.get("SONOSCOPE_AI", "on").strip().lower() in ("0", "off", "false", "no")


def choose_with_ai(result: dict, context: dict, genre: str, *, timeout: float = DEFAULT_TIMEOUT_S, client=None) -> dict:
    """Let Claude choose and explain the loop. Never raises: falls back to the rule-based pick."""
    if _ai_disabled():
        return _rules(result, "AI turned off (SONOSCOPE_AI=off)")
    try:
        import anthropic
        from anthropic import beta_tool
    except ImportError:
        return _rules(result, "The anthropic package isn't installed (pip install -r stems/requirements.txt)")

    agent = LoopAgentTools(result, context, genre)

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

    label = GENRE_LABEL[genre]
    system = SYSTEM.format(label=label, brief=GENRE_BRIEF[genre], silent=SILENT_PRESENCE)
    ask = (f"Pick the best loop in this song for a {label} beat. It is {result['bpm']} BPM in {result['key']}, "
           f"{result['duration']:.0f} seconds long.")
    deadline = time.monotonic() + timeout
    try:
        client = client or anthropic.Anthropic(timeout=min(90.0, timeout), max_retries=1)
        runner = client.beta.messages.tool_runner(
            model=MODEL,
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
        model = MODEL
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
            return _rules(result, "The Claude account has no API credits (add some at platform.claude.com, Plans & Billing)")
        return _rules(result, f"Claude API error {e.status_code}: {e.message}")
    except Exception as e:  # noqa: BLE001 - the loop must still come back without the AI
        msg = str(e)
        if "authentication method" in msg or "api_key" in msg:
            return _rules(result, "No Claude credentials: set ANTHROPIC_API_KEY (or run `ant auth login`)")
        return _rules(result, f"Claude error ({type(e).__name__}): {msg[:200]}")
    if agent.decision is None:
        why = "Claude ran out of time" if time.monotonic() > deadline else "Claude didn't settle on a loop"
        return _rules(result, why)
    return agent.apply(model)
