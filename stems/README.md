# Stem separation (Sonoscope)

This is the first step of the Sonoscope pipeline. It splits a song into six stems (vocals, drums, bass, guitar, piano, other) using the pretrained Demucs model **`htdemucs_6s`**. Demucs is called through its own command line (`python -m demucs`) in a subprocess. Nothing is trained or fine-tuned.

## Install

Requirements: Python 3.10+ (tested on 3.12) and ffmpeg.

```bash
# 1. ffmpeg (provides ffmpeg + ffprobe)
ffmpeg -version            # check whether it's installed
brew install ffmpeg        # macOS
sudo apt install ffmpeg    # Ubuntu / Debian / Colab

# 2. Python environment
cd stems
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

The first run downloads the model weights (53 MB) to `~/.cache/torch/hub/checkpoints/`. Later runs work offline.

**Version pins.** Demucs is unmaintained, so the versions matter. The reasons are written at the top of [requirements.txt](requirements.txt). In short:
- `torch==2.5.1` and `torchaudio==2.5.1`: torchaudio 2.9+ changed how wav files are saved, and Demucs 4.0.1 relies on the old `torchaudio.save`.
- `soundfile`: a reliable wav backend for torchaudio.
- `certifi`: fixes the `CERTIFICATE_VERIFY_FAILED` error on the first model download with python.org builds of Python on macOS.

On a CUDA machine, install the CUDA build of torch 2.5.1 first (the command is in requirements.txt).

## Usage

### Command line

```bash
python separate.py song.mp3 --out ./stems/job-123 [--clip 30] [--device cpu] [--timeout 300]
```

```
vocals  /abs/path/stems/job-123/vocals.wav
drums   /abs/path/stems/job-123/drums.wav
bass    /abs/path/stems/job-123/bass.wav
guitar  /abs/path/stems/job-123/guitar.wav
piano   /abs/path/stems/job-123/piano.wav
other   /abs/path/stems/job-123/other.wav
runtime 56.1s on cpu
```

Add `--json` to get one JSON object on stdout instead: `{"ok": true, "stems": {...}, "runtime_s": 14.3, "device": "cpu"}` or `{"ok": false, "error": {"type": "AudioTooShortError", "message": "..."}}`. The Express server uses this. SIGTERM (or Ctrl-C) kills the Demucs child and removes partial output.

The exit code is 0 on success. On failure it is 1 and the error is printed as `error (<ExceptionName>): message` on stderr.

### Python

```python
from separate import separate_stems, StemSeparationError

try:
    stems = separate_stems("song.mp3", "/tmp/sonoscope/job-123",
                           device="auto", clip_seconds=None, timeout=300)
except StemSeparationError as e:
    ...  # see "Errors" below
```

### In the web app

The **Stem Separator** page (`/stems`) uploads a song to the Express server. The server runs `separate.py --json` as a background job, and the page plays the six stems in a mixer (volume, mute, solo, A/B against the original, download).

```bash
cd server && npm run dev        # API on :3000 (PORT=3001 npm run dev if 3000 is taken)
cd web && npm run dev           # API_TARGET=http://localhost:3001 npm run dev to match
```

API (server/src/routes/stems.routes.ts): `POST /api/stems?clip=30&device=auto` (raw file body, `X-Filename` header) → `GET /api/stems/:id` (poll) → `GET /api/stems/:id/<stem>.wav` → `DELETE /api/stems/:id`. Only one job runs at a time (409 otherwise). Files live in the OS temp dir and are deleted on DELETE, after 1 hour, or on server restart. The server finds Python at `stems/.venv/bin/python`; override it with `STEMS_PYTHON`.

## Return format (contract for the next pipeline steps)

`separate_stems` returns a `dict[str, str]` with **exactly these six keys, in this order**:

```python
{
    "vocals": "/abs/out_dir/vocals.wav",
    "drums":  "/abs/out_dir/drums.wav",
    "bass":   "/abs/out_dir/bass.wav",
    "guitar": "/abs/out_dir/guitar.wav",
    "piano":  "/abs/out_dir/piano.wav",
    "other":  "/abs/out_dir/other.wav",
}
```

- Paths are absolute strings, always `<out_dir>/<stem>.wav`. Demucs' own `htdemucs_6s/<track>/` folder and the temp files are removed, so `out_dir` contains only these six files (plus anything that was there before).
- WAV, **16-bit PCM, stereo** (mono input comes back as two identical channels), at the **same sample rate as the input**, and **the same length as the input** (or the clip), within 50 ms.
- Existing `<stem>.wav` files in `out_dir` are overwritten. **Use one `out_dir` per job.**
- Results are all or nothing: either all six files exist, or an exception is raised and none of the six were written.
- The stem names are also exported as `separate.STEM_NAMES`.

## Errors

All errors inherit from `StemSeparationError`:

| Exception | When | Also a subclass of |
|---|---|---|
| `InputNotFoundError` | path doesn't exist / isn't a file | `FileNotFoundError` |
| `UnsupportedAudioError` | extension not in `.mp3 .wav .flac .m4a .aac .ogg .aif .aiff`, no audio stream, or ffmpeg can't decode it | `ValueError` |
| `AudioTooShortError` | audio to process < 10 s | `ValueError` |
| `AudioTooLongError` | audio to process > 10 min | `ValueError` |
| `DemucsError` | Demucs (or ffmpeg resampling) exited non-zero or didn't write all stems. The message includes the end of its stderr | `RuntimeError` |
| `SeparationTimeoutError` | the whole job took longer than `timeout` (default 300 s). The Demucs process group is killed | `TimeoutError` |
| `FFmpegNotFoundError` | ffmpeg/ffprobe not on PATH | `RuntimeError` |

Passing an invalid `device` or `clip_seconds <= 0` raises a plain `ValueError` (programmer error).

The length limits apply to the audio that will actually be processed. A 15-minute file with `clip_seconds=30` is therefore accepted, and `clip_seconds=5` is rejected as too short.

## Devices

- `auto` (default): `cuda` if `torch.cuda.is_available()`, otherwise `cpu`.
- `cpu`, `cuda`, `cuda:N`: passed straight to Demucs.
- `mps` (Apple GPU): **does not work** with torch 2.5.1 (`NotImplementedError: Output channels > 65536 not supported at the MPS device`), even with `PYTORCH_ENABLE_MPS_FALLBACK=1`. Use `cpu` on Macs. CPU is fast enough there anyway (see below).

## Runtime

Measured on this machine: Apple M3 Pro (11 cores), 18 GB RAM, CPU, `htdemucs_6s`, end-to-end wall time including decode and model load (~3 s of fixed overhead).

| Input | Length | Device | Runtime | Speed |
|---|---|---|---|---|
| 30 s clip (`--clip 30`), song A | 0:30 | cpu | 14.3 s | 2.1× real time |
| 30 s clip (`--clip 30`), song B | 0:30 | cpu | 14.0 s | 2.1× real time |
| Full song A | 2:57 | cpu | 56.1 s | 3.1× real time |
| Full song B | 2:44 | cpu | 67.3 s | 2.4× real time |

**Verdict:** on a recent laptop CPU (Apple Silicon), full songs are fine, at roughly 1 minute for a 3-minute song. A 10-minute song (the maximum) would take about 3–4 minutes, which is close to the default 5-minute timeout. Raise `timeout` if long songs are expected.

Older or smaller CPUs (for example a 2-vCPU cloud VM or a free-tier server) can easily be 5–10× slower, which puts a full song past the timeout. Options there:

| Option | Speed | Trade-offs |
|---|---|---|
| **Clip mode** (`clip_seconds=30–60`) | fastest, any machine | Loop detection only sees part of the song, so the best loop might be elsewhere. Fine for demos. |
| **Google Colab (T4 GPU)** | typically well under real time | Free and easy for experiments, but sessions disconnect, there's no stable endpoint, and it isn't a production backend. |
| **Cloud GPU** (e.g. a small serverless GPU worker) | seconds per song | Costs money, needs a deployment and has cold starts. It's the right choice if many users process full songs. |

(GPU numbers were not measured; there's no CUDA device here.)

## Quality caveats: don't over-trust the stems

- **The piano stem is the weakest** in `htdemucs_6s`. It often contains leakage from guitar, synths and keys, or it's nearly silent when piano is present. On one test song its RMS was ~0.0003 while the other stems were 0.04–0.17. Loop detection should treat piano as low confidence. For example, don't pick a loop *because* of the piano stem alone.
- **The stems don't add up exactly to the mix.** On real songs the sum of the six stems differs from the original by about **6–8%** (relative L2 error). We measured that this comes from the model itself (it isn't trained to make the stems sum to the mix), not from our wav writing. We use `--clip-mode clamp`, which costs <0.1%; Demucs' default "rescale" mode would add about 3 points by turning down loud stems. Use the original mix for anything that needs the exact audio.
- Demucs applies a random time shift on each run, so two runs on the same file give slightly different stems.

## Disk usage and cleanup

Six 16-bit stereo 44.1 kHz WAVs take **~1 MB per second of audio**: about **180 MB for a 3-minute song** and up to ~1 GB for a 10-minute one. A 30-second clip is ~32 MB. During a run, the temp folder needs roughly the same space again, plus the decoded input.

Since the app deletes user audio after the session:
- Give every job its own `out_dir` (e.g. `/tmp/sonoscope/<job_id>/`), and `shutil.rmtree(out_dir)` as soon as the stems are uploaded and analysed, including on errors.
- Temp files (`out_dir/.stems-tmp-*`) are always removed by `separate_stems`, even on failure or timeout. The one exception is a hard kill (`SIGKILL`/power loss), so a periodic sweep of old job folders is a good safety net.
- The model cache (`~/.cache/torch/hub`, 53 MB) is not user data; keep it.

## Tests

```bash
cd stems
.venv/bin/python -m pytest -s tests                 # stems + loop detection, ~50 s total
SONOSCOPE_TEST_AUDIO=~/Music/song.mp3 .venv/bin/python -m pytest -s tests   # first 15 s of a real song
```

The tests check:
- exactly 6 stems are returned and every file exists, and no temp folders are left behind
- every stem has the same sample rate and duration as the input (including a 48 kHz input)
- clip mode trims correctly
- the stem-sum error: always printed, a warning if it's above 5%, and a failure above 20% (only with real audio, see below)
- every bad input raises its named exception and leaves `out_dir` empty: missing file, bad extension, corrupt mp3, too short, too long, Demucs failure, timeout, bad device

The synthetic clip (tones + noise) isn't real music. The model drops part of it, and its sum error varies between 6% and 25% from run to run. So with the synthetic clip the sum check only reports; it hard-fails only on real audio.


---

# Loop detection (Sonoscope)

The second step of the pipeline: given a song, its six stems and a genre, find the best 4 or 8 bar loop to sample and explain why. It has two parts:

1. **Measuring** (`find_loop.py`, deterministic signal processing with librosa + numpy): tempo, beat grid, bars, key, and measurements of every 4- and 8-bar window (which stems play, repetition, seam, energy, groove). It also produces a rule-based pick from per-genre weights.
2. **Deciding** (`loop_agent.py`, an AI agent run by Gemini or Claude): the model reads the measurements with tools, inspects the windows it finds promising, then chooses the loop, writes the explanation and sets the stem mix for the genre. It can't hear the audio; it reasons over the measurements. Loop bounds and metronome clicks always come from the measured beat grid.

- `find_loop.py`: `find_loop(mix_path, stems, genre, top_k=3, timeout=120, context=None)`, the measuring and the rule-based pick
- `loop_agent.py`: `choose_with_ai(result, context, genre)`, the agent (see "The AI decision" below)
- `analyze.py`: the whole job (separate → find the loop → cut the loop WAVs), with a CLI for the server
- `server/src/routes/analyze.routes.ts`: `/api/analyze`, a background job like `/api/stems`

## Usage

```bash
# One shot: separate, analyse, write result.json + WAVs into ./job
.venv/bin/python analyze.py song.mp3 --genre HIP_HOP --out ./job [--clip 30] [--device cpu] [--json] [--timeout 600]
```

```python
from separate import separate_stems
from find_loop import find_loop

stems = separate_stems("song.mp3", "./job")
result = find_loop("song.wav", stems, "Hip-Hop")   # the mix must match the stems' length (decode it first)
```

Genres: the Prisma `Genre` values `ROCK, HIP_HOP, RNB, LOFI, POP, JAZZ, ELECTRONIC, OTHER`, or the UI labels `Hip-Hop, R&B, Lo-Fi, Pop, Electronic, Other` (case doesn't matter). The UI doesn't offer Rock and Jazz yet; the analysis supports them.

The first run after installing takes about 25 s longer while numba compiles librosa's internals. After that it's cached.

## How it works

1. **Load and check.** The mix and all six stems are read, checked to have the same length (±50 ms) and the stems the same sample rate, then converted to 22,050 Hz mono for analysis.
2. **Tempo.** An onset-strength envelope is computed from the drums stem (or the mix if the drums stem is nearly empty). Its autocorrelation is scanned from 60 to 180 BPM for peaks. Among the peaks that are a pulse in their own right, the one the **metre backs up** wins: a real beat also repeats at 2 and 4 beats (half a bar, a bar), while a 3:2 or 4:3 "cousin", which a dotted 3-3-2 kick pattern can make peak higher than the beat itself, falls between the bars. (On real pop songs this fixed 96 read as 64 and 86 read as 68.) That tempo's **half and double** then compete with it on a kick/snare band (below 1.5 kHz), because people hear tempo from kick and snare, while hi-hats on 8th notes make double tempo look as strong as the real one. A soft genre prior (typical BPM per genre, one octave wide) breaks near-ties.
3. **Beats.** librosa's beat tracker follows that tempo. The grid is extended back to the music's first onset (the tracker often starts a beat or two late, which used to lose the song's first bar), and each beat is snapped to the strongest onset within ±46 ms. A beat placed just ahead of the first hit is moved onto it; beats well before the music starts are dropped, and the list is regularised (a missed beat is filled in, a doubled one removed) so every 4th beat stays a downbeat.
4. **Downbeats.** Assuming 4/4, the bar phase is the one whose beats carry the strongest low-end (kick + bass) accents. If the tracker locked onto the backbeat (snares on 2 and 4, common at half tempo), the grid shifted by half a beat carries clearly stronger kicks and is used instead. Each downbeat is then moved from frame resolution (23 ms) onto the actual transient: the sharpest 2 ms energy rise within ±60 ms. On synthetic tracks downbeats land within 1 ms.
5. **Key**, from the chords. Each half bar gets a triad: its root from the bass stem's chroma (what the bass plays is what the ear takes as the chord), its quality (major/minor) from the harmony (everything but drums and bass). Each of the 24 keys is scored on how diatonic those chords are (borrowed chords such as ♭VII count part), how much time the tonic chord gets, and how often phrases start on it; a pitch-profile correlation (**Albrecht & Shanahan 2013**) breaks ties. Pitch profiles alone can't tell a key from its relative or its subdominant: I–V–vi–IV in C has exactly the notes of A minor and F major. The key is spelled the conventional way (D♭ major, C♯ minor). On synthetic songs in all 24 keys it is exact; on 10 real songs with a labelled key it went from 4 to 5 exact, with 3 more on the relative key (from 2).
6. **Candidates.** Every 4-bar and 8-bar window that starts on a downbeat and ends on one.
7. **Features** per candidate, each 0–1:

   | Feature | What it measures |
   |---|---|
   | `drums`, `bass`, `guitar`, `vocals` | how present the stem is, relative to its own loudest moments in the song |
   | `piano` | same, × 0.6: the piano stem is the model's least reliable and often leaks |
   | `harmony` | the two strongest of guitar / piano / other |
   | `drums_iso` | how much of the window's energy is drums ("isolated drums"); measured, not weighted by any genre |
   | `bed` | music to build on: the strongest of guitar / piano / other presence, or 0.8 × bass (used by the loopability gate) |
   | `low_vocals` | 1 − the vocals' share of the window's energy and how present they are: a muted vocal still bleeds into the other stems, so even light singing counts against a window |
   | `repetition` | how many other places in the song have the same material (bar-by-bar chroma + rhythm similarity ≥ 0.9), plus how close the best match is |
   | `seam` | does the loop wrap without a jump? Somewhere in the song a bar sounds like the loop's last bar and the bar after it like its first, so the song itself makes that move. Measured on the **sample the producer hears** (the stems at the genre's mix: lead vocal out, drums low or out), bar by bar (chords, groove) and on the beats either side of the cut (sound, level) |
   | `unity` | every bar of the sample sounds like the others: no fill, break, drop, or instrument coming in or out halfway (bed tone colour in 8 broad bands, level, stem presence vs the window's median bar) |
   | `phrase` | the loop starts at the top of a phrase: on a section start, or a whole number of loop lengths / 4-bar phrases into the section. Section starts are where tone colour, level or the set of instruments clearly changes (at least 4 bars apart); chord changes alone don't count |
   | `steadiness` | 1 − variation of bar energy inside the window |
   | `energy` / `calm` | loudness vs the song's loud parts / its opposite |
   | `tight` | share of onset energy that lands on the 16th-note grid |

8. **Score** = 100 × Σ(weight × feature) / Σ(weights) for the genre, × the **loopability gate**, × the **phrase factor** (1 at the top of a phrase, down to 0.7 mid-phrase). The top candidates that don't overlap by more than half are returned, best first.

   Every genre looks for **a sample to build a new song on**: a musical bed (chords, keys, guitar, synths, bass) that loops cleanly, under which the producer adds their own drums. The genre sets the flavour of that bed. A drum break or a vocal line on its own is not a sample to build on.

   The gate (`loopability()` in `find_loop.py`) needs three things. The window must flow back into its own start: `seam` gets no credit at 0.5 and full credit at 0.7. It must hold together: `unity` gets no credit at 0.3 and full credit at 0.6. And it must carry music: `bed`, the strongest of guitar / piano / other, or 0.8 × bass, gets no credit at 0.15 and full credit at 0.35. Separation bleed alone reaches about 0.1. The gate scales the score between 0.25 and 1, so a window that jumps at the seam, straddles a section change, or where only vocals or drums play, never wins while a real loop exists. `is_loopable()` is the pass/fail version the AI step uses.

### Genre weights

| Genre | Weights |
|---|---|
| HIP_HOP | harmony 3, seam 3, low_vocals 2.5, bass 2, repetition 2, steadiness 1 |
| RNB | harmony 3, seam 2.5, low_vocals 2, bass 1.5, repetition 1.5, steadiness 0.5, calm 0.5 |
| LOFI | harmony 3, seam 3, low_vocals 2, steadiness 1.5, piano 1, repetition 1, calm 1 |
| POP | repetition 3, harmony 2.5, seam 2.5, energy 1.5, bass 1, low_vocals 1 |
| ELECTRONIC | seam 2.5, harmony 2, tight 2, steadiness 2, repetition 2, bass 1.5, low_vocals 1.5, energy 1 |
| ROCK | guitar 3, seam 2.5, bass 1.5, energy 1.5, low_vocals 1.5, repetition 1 |
| JAZZ | piano 2, bass 2, harmony 2, seam 2, low_vocals 1.5, repetition 0.5, calm 0.5 |
| OTHER | seam 2, harmony 1.5, bass 1, repetition 1, low_vocals 1, steadiness 1, energy 0.5 |

The weights live in `WEIGHTS` in `find_loop.py`. They're a reasonable first guess, not tuned on user data. Adjust them once you can see which loops people keep.

### Suggested mix

Each pick comes with a starting level per stem (`MIX_PROFILE`): the bed full, lead vocals muted (Pop keeps the hook at 0.4 as a chop), and the original drums muted (Hip-Hop, R&B, Lo-Fi) or low (0.3–0.4 elsewhere), because the producer brings their own drums. Stems that are nearly silent in the loop are muted on top of that. When the AI decides, it sets these levels itself. The result page starts from them and the producer changes any of them.

9. **Explanation.** Leads with the music in the loop, then the strongest other trait (no LLM). Example: *"This section repeats 3 times and has rich chords to build on and almost no vocals in the way, a strong Hip-Hop pick."* Plus 2–4 short bullets such as "Loops cleanly: no jump at the seam".

## The AI decision (`loop_agent.py`)

After `find_loop`, an AI agent makes the call. Two providers run the same agent, with the same system prompt, the same four tools and the same `choose_loop` contract. Only the API loop differs:

| Provider | Model | How |
|---|---|---|
| Gemini | `gemini-3.8-flash` (`GEMINI_MODEL`), on the free tier | `google-genai` SDK, `generate_content` with function declarations; Sonoscope runs the tool loop itself (automatic function calling is off), thinking level `LOW` for quick turns. If it's overloaded, too slow or out of quota (HTTP 503, 504, 429, 404), the conversation starts over on `gemini-3.6-flash`, then `gemini-3.5-flash-lite` (`GEMINI_FALLBACK_MODELS`, also free) |
| Claude | `claude-opus-5-5` (`CLAUDE_MODEL`) | Anthropic SDK tool runner, effort `medium` |

The tools:

| Tool | What the model gets |
|---|---|
| `song_overview` | the arrangement bar by bar: time, a section letter (bars with the same chords, rhythm and stems share a letter), energy, each stem's presence |
| `list_candidates` | the 10 strongest non-overlapping windows by the rule-based score, with their measurements |
| `inspect_window` | any 4- or 8-bar window in detail, bar by bar, and where its material repeats |
| `choose_loop` | the decision: the window, a headline and 2–4 reasons for the producer, a 0–100 genre match, a level per stem with notes, up to two alternatives |

`LoopAgentTools` holds the tool logic, independent of the provider. Tool results go back as text (JSON for structured results). For Gemini, `LoopAgentTools.call(name, args)` dispatches a function call. It turns whole-number floats such as `9.0` back into integers, and returns bad or missing arguments as an `Error: …` text the model can correct. `choose_loop` validates the decision the same way for both providers. The Gemini declarations live in `TOOL_SPECS`, and a test checks they match the Claude tools' parameters.

The system prompt tells the model what producers of the chosen genre look for, how to read each measurement, and to write for a beatmaker (no raw numbers, no claims of having listened). A decision usually takes 4–6 round trips, about 20–60 s. The loop stops at 12 turns (`MAX_TURNS`) and 150 s in total. If Gemini answers in plain text instead of calling a tool, it is told once per turn to call `choose_loop`.

**Which provider decides.**

1. `SONOSCOPE_AI=off` (or `0`, `false`, `no`): no AI, the rules decide.
2. `SONOSCOPE_AI_PROVIDER=gemini` or `claude` forces one. Forcing Gemini without a key falls back to the rules and says so.
3. Otherwise, if `GEMINI_API_KEY` is set (not blank), Gemini decides.
4. Otherwise, if the Anthropic SDK finds credentials (`ANTHROPIC_API_KEY`, or a profile from `ant auth login`), Claude decides. This is checked locally, without an API call.
5. Otherwise the rules decide.

**Credentials.** Put the keys in `server/.env` (the server passes its environment to Python) and restart the server. Get a free Gemini key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey). The key is sent only as a request header and never ends up in `result.json` or the logs: any error text that might contain a key is redacted. Each analysis or re-score makes one agent run.

**Fallback.** Without credentials, on any API error, after 150 s, or with `SONOSCOPE_AI=off`, the rule-based pick is kept. The analysis never fails because of the AI step. `result.decided_by` says which way it went:

```jsonc
"decided_by": {"kind": "ai", "provider": "gemini", "model": "gemini-3.8-flash", "steps": ["Read the song's arrangement: …", "Inspected bars 17-24 (0:41.20)", "Chose bars 17-24"]}
"decided_by": {"kind": "rules", "why": "Gemini's free-tier quota or rate limit is used up; try again in a minute (daily limits reset at midnight Pacific time)"}
```

`model` is the model that actually answered, as the API reports it. The `why` texts for Gemini:

| Situation | `why` |
|---|---|
| No credentials at all | No AI credentials: set GEMINI_API_KEY (…) or ANTHROPIC_API_KEY in server/.env |
| Gemini forced, no key | SONOSCOPE_AI_PROVIDER=gemini but GEMINI_API_KEY isn't set (…) |
| Wrong or expired key | Gemini rejected the API key (check GEMINI_API_KEY; …) |
| 429, quota or rate limit | Gemini's free-tier quota or rate limit is used up; try again in a minute (…) |
| 403, 404 | Gemini refused the API key (…) / The Gemini model … isn't available to this API key |
| 5xx | Gemini is having trouble right now (HTTP 503); try again shortly |
| No network, timeout | Couldn't reach Gemini (network or timeout) |
| No `choose_loop` in 12 turns, or 150 s used up | Gemini didn't settle on a loop / Gemini ran out of time |

On HTTP 500, 502 and 503 the same model gets one quick retry first; each attempt gets at most half of the remaining time, so the whole step stays within 150 s. The Claude request opts into server-side refusal fallbacks (`fallbacks: "default"`), so if a safety classifier ever declined, the API would retry on a fallback model.

The result page shows who decided ("Chosen by Gemini" or "Chosen by Claude", with the model in the tooltip), "How Gemini decided" with the steps, and "Mixed by Gemini" over the mix notes. `decided_by.provider` drives these labels. Results from before Gemini support have no `provider`; the UI reads them as Claude.

## Return format (contract for the UI and the database)

`find_loop()` returns, and `analyze.py` writes to `result.json`:

```jsonc
{
  "bpm": 92.0,                 // tempo of the bar grid
  "key": "A minor",            // tonic uses ♯/♭, e.g. "C♯ minor", "B♭ major"; "unknown" if no pitched content
  "genre": "HIP_HOP",          // Prisma Genre value
  "duration": 272.4,           // seconds (the clip's length when --clip is used)
  "best": {
    "start": 81.3,             // seconds, on a downbeat
    "end": 123.0,              // seconds, on a downbeat
    "bars": 4,                 // 4 or 8
    "score": 94,               // 0–100, how well it fits the genre
    "repeats": 6,              // times this material occurs in the song (1 = only here)
    "reason": "This section repeats 6 times and has …, a strong Hip-Hop pick.",
    "reasons": ["Loops cleanly: no jump at the seam", "Low vocal bleed"],
    "loop_stems": ["DRUMS", "BASS"],  // Prisma StemType values that carry the loop, loudest first
    "factors": [               // the score, factor by factor (the result page's "What Sonoscope AI weighed")
      { "key": "seam", "label": "Seamless wrap", "value": 0.89, "weight": 0.16, "beats": 0.76 }
    ],                         // value 0-1; weight: share of the genre's weighting; beats: share of the other windows it beats
    "considered": 104          // how many 4/8-bar windows were weighed
  },
  "candidates": [ /* up to top_k (3) items like `best`, best first; candidates[0] == best */ ],
  "grid": {                    // the whole song's beat grid, for the metronome and bar lines wherever the loop is moved
    "beats": [0.43, 1.06, …],  // seconds; each on its kick/snare when one is within 25 ms, else on a local fit through the hits
    "first_downbeat": 2        // index into beats of bar 1 (earlier beats are a pickup); every 4th beat after it is a downbeat
  },
  "decided_by": { "kind": "ai", "provider": "gemini", "model": "…", "steps": ["…"] }   // or { "kind": "rules", "why": "…" }; set by analyze.py
}
```

When an AI decided, `best.reason`, `reasons`, `score` (its 0–100 genre match), `mix` and `mix_notes` are the model's; `start`, `end`, `beats` and `loop_stems` are always measured.

`analyze.py` adds `"files"` (absolute paths of the WAVs). The server strips it and returns URLs instead.

Mapping onto Prisma `Sonofile`: `loopStart` = `best.start`, `loopEnd` = `best.end`, `reason` = `best.reason`, `loopStems` = `best.loop_stems`, `genre` = `genre`.

## Genre detection (`genre.py`): off unless `SONOSCOPE_GENRE_MODEL=maest`

> **Licence.** MAEST's weights are CC BY-NC-SA 4.0: **no commercial use**. The server only runs it when `SONOSCOPE_GENRE_MODEL=maest` is set (research, local development). Without it, `POST /api/song/genre` answers with the Apple Music catalogue's genre when the file name names the song, else `null`, and the person picks the genre themselves (the analysis takes it as a prior; it doesn't need a detector). A commercial replacement would be a small classifier trained on licensed data, or a commercially licensed tagging API.

The upload page suggests a genre for the track before it's analysed. The web app cuts up to three 30 s excerpts (15-85% of the way through, mono, 16 kHz) and posts them to `POST /api/song/genre`, which (with the flag) runs:

```bash
python stems/genre.py song.mp3 [--json]
# POP (POP, 74%) in 5.5 s: K-pop 30%, Ballad 21%, Contemporary R&B 20%, Dance-pop 18%
```

It uses MTG's [MAEST](https://huggingface.co/mtg-upf/discogs-maest-30s-pw-129e) (a spectrogram transformer trained to tag music with 400 Discogs styles; weights ~350 MB, fetched once into the Hugging Face cache, **CC BY-NC-SA 4.0: non-commercial use only**). The styles' activations are folded into the app's genres (`SPLIT` maps the styles that straddle two, e.g. Dance-pop and Synth-pop to Pop, Jazzy Hip-Hop to Lo-Fi); Rock, Jazz and everything else are filed under Other. Below 40% the app shows the guess without selecting it.

The server prefers what it hears; when the model isn't sure it falls back to the Apple Music catalogue's genre, if the file name names the artist and the title (see `server/src/services/songinfo.services.ts`). On 13 full songs it named the expected genre for 11; the misses were R&B heard as Hip-Hop (Khalid) and an electronic track heard as R&B. Instrumentals of pop songs tend to read as Electronic (Downtempo, Chillwave): without the vocal, they are.

LAION's CLAP was tried first and dropped: `laion/larger_clap_music`'s published weights are an untrained initialisation (every text prompt embeds to the same vector), and the general `clap-htsat-fused` scored near chance zero-shot on this set.

## BPM and key finder (`bpm_key.py`)

The free tool at `/tools/bpm-key` (no account). The browser sends up to four minutes from the middle of the song, mono at 22.05 kHz, to `POST /api/song/bpm-key` (rate limited per IP: `BPM_KEY_PER_HOUR`, default 20; three at a time), which runs:

```bash
python stems/bpm_key.py song.mp3 [--json]
# 118.0 BPM (clarity 0.53), F major / 7B (100%; else D minor) in 7.3 s
```

No separation: it reuses `find_loop`'s tempo picker (`_pick_tempo`) on the mix's onset envelopes, then tracks the beats through the song and fits a line to their times to pin the tempo below the autocorrelation's ~0.5 BPM lag steps (snapped to a whole BPM within 0.25). The key is the best of `find_loop`'s major/minor profile correlations on the harmonic part of the mix (HPSS, margin 3), with the runner-up and a Camelot number. On six test tracks it took 6-10 s on CPU.

## `analyze.py` output

Into `--out`: `result.json`, `loop.wav` (cut from the mix), `loop_mix.wav`, `loop_<stem>.wav` for each stem, and the six full `<stem>.wav`.

`loop_mix.wav` is the finished sample: the loop's six stems summed at `best.mix` (the AI's levels, or the genre default when the rules decided), the same levels the result page starts from. It is peak-normalised to -1 dBFS, with at most +12 dB of boost so a quiet mix doesn't turn separation bleed up. `files.loop_mix` gives its path. Loops are cut sample-accurately at `start`/`end`, 16-bit, at the song's sample rate, and made **seamless**: the last 20 ms are crossfaded into the audio that leads into `start` in the song, so when the file loops the waveform carries on exactly as the song does (no click, and a note ringing into the downbeat sounds right). When that lead-in is much quieter than the loop's end (under a quarter of its level: the song starts there, or a break precedes the loop), the fade is cut to 5 ms, so there's no 20 ms hole before every downbeat; the downbeat masks the 5 ms. Each stem decides for itself. The result page plays and downloads the loop the same way (`seamlessChannels` in `web/src/lib/use-stem-player.ts`), and its WAVs also carry a `smpl` loop and an `acid` chunk (beats, 4/4, the tempo that makes the file exactly that many beats) so samplers and DAWs import them as a loop in time. On four real songs, the picked loop wraps exactly as the song plays at that downbeat (high-frequency energy at the wrap 0.99–1.00x the song's).

The result page also measures how smoothly the loop wraps *musically* as you edit it (`web/src/lib/seam.ts`): the loop's last beat against the beat that precedes its start in the song (and its first beat against the beat after its end), relative to the loop's own bar-to-bar changes. ≤1.6 is shown as "Loops seamlessly", ≤3 "Slight change at the loop point", above that "Jumps at the loop point". The picks on four real songs measure 0.83–1.54; the worst 4-bar windows of those songs 6–18. Either everything is written or nothing is: on any error, timeout or SIGTERM, partial output is removed (and separate.py stops Demucs).

With `--json`, one line per stage on stdout:

```jsonc
{"stage": "separating", "label": "Separating stems"}
{"stage": "beats",      "label": "Mapping repetition"}
{"stage": "scoring",    "label": "Scoring loops"}
{"stage": "matching",   "label": "Matching Hip-Hop"}
{"stage": "deciding",   "label": "AI choosing the loop"}
{"stage": "done", "runtime_s": 64.2, "result": { … }}      // or:
{"stage": "error", "error": {"type": "UnsupportedGenreError", "message": "…"}}
```

The Processing page shows four steps: separating, mapping, measuring (scoring + matching) and the AI decision.

## API (`/api/analyze`)

| | |
|---|---|
| `POST /api/analyze?genre=HIP_HOP&clip=30&device=auto` | Body: the raw audio file. Headers: `Content-Type: application/octet-stream`, `X-Filename: song.mp3`. Returns 202 with the job. 400 for a bad genre/clip/device, 409 if a separation or analysis is already running, 503 if the Python env is missing. |
| `GET /api/analyze/:id` | `{ id, status: running\|done\|error, stage, stageLabel, fileName, genre, clipSeconds, device, elapsedSeconds, runtimeSeconds, result \| null, files \| null, error \| null }`. Poll until `status !== "running"`. |
| `GET /api/analyze/:id/:file.wav` | `loop`, `<stem>` or `loop_<stem>`, e.g. `loop.wav`, `drums.wav`, `loop_drums.wav`. |
| `DELETE /api/analyze/:id` | Stops the job (Demucs included) and deletes its files. |

`files` = `{ loop: url, stems: { vocals: url, … }, loopStems: { vocals: url, … } }`.

The upload must be sent as `application/octet-stream`. `app.ts` installs a global form parser with a 100 KB limit, and a form-encoded upload is rejected before it reaches the route.

Lifecycle, same as `/api/stems`: jobs live in memory; files are in `$TMPDIR/sonoscope-analyze-<PORT>/`. The upload is deleted as soon as the job ends; everything else on `DELETE`, after 1 hour, or when the server restarts. Stems and analyze share one lock, because both run Demucs: only one heavy job at a time. Stopping the server (Ctrl-C, or `tsx watch` restarting) stops running jobs too.

## Runtime

Measured on an Apple M3 Pro, CPU:

| | Song | Time |
|---|---|---|
| Analysis alone (`find_loop`) | 2:43 song | 1.2–2.7 s |
| Analysis alone (`find_loop`) | 2:57 song | 1.4–1.5 s |
| Full `analyze.py`, 30 s clip | 2:43 song | 16.8 s |
| Full `analyze.py`, full song | 2:43 song | 64.2 s |

Separation is ~95% of the time; see "Runtime" above for GPU options.

## Known limits

- **4/4 only.** Waltzes and odd meters get 4-beat "bars" that don't line up with the music.
- **Half/double tempo is ambiguous** for some beats. A 140 BPM trap beat may read as 70, and 170 as 85. Loops still start on real downbeats; a "4-bar" loop at half tempo is 8 bars at full tempo. The genre prior decides near-ties, and the result page has a ½× / 2× switch next to the tempo that re-lays the bars and the metronome (`grid` is halved keeping the loop's start on bar 1, or doubled with midpoints). On 11 real songs, 5 read the labelled tempo, 3 read double (ballads at 73–86 BPM), and 3 read a tempo that is neither; the old picker had 4, 2 and 5.
- **The piano stem is unreliable** (see above), so piano is down-weighted everywhere. Jazz and Lo-Fi picks lean on it the most.
- **Key** is a single key for the whole song. Modulating songs get the dominant key.
- **The AI decides from measurements, not sound.** It sees which stems play, how loud, what repeats and how clean the seam is, but not timbre or vibe.
- **Weights are hand-set**, not learned (they drive the shortlist and the fallback pick). The synthetic tests check that genre changes the pick in the intended direction, not that the pick is musically "the best". Listening tests with real producers are the real check.
- Songs with long silent intros or free-time sections can get fewer candidates.

## Loop detection tests

`tests/test_find_loop.py` (part of `pytest tests`) uses synthetic multitracks from `tests/synth.py` with a known tempo, key and downbeats:
- 92 BPM in A minor: BPM within ±1, key exact, every candidate starts on a downbeat (±50 ms; in practice ±1 ms), lengths exactly 4/8 bars (±1%), candidates don't overlap; plus 75, 100 and 124 BPM
- a drums-then-chords song: every genre picks the chord half, starting exactly on its first bar; a window across the change isn't loopable; the song's first bar is in the grid
- the same chords five times, sung over four: the clean instance wins
- the key, from I–V–vi–IV and i–VI–III–VII songs in eight keys (both spellings; each shares its notes with the relative key)
- the song grid at 84/100/128 BPM with 0–3 pickup beats: every beat within 15 ms of a true beat, none missing, bar 1 on `first_downbeat`
- `seamless()`: the loop wraps without a jump and is untouched outside the last 20 ms; with silence before the loop (the song's start) it keeps full level until the last 5 ms
- every named error: unsupported genre, missing stem / missing file / corrupt file, length and sample-rate mismatch, too short, silence (no beat), timeout
- `analyze.py --json`: the five stages in order, the exact set of files, loop WAVs exactly `end − start` long; a bad genre fails before separation and writes nothing; missing input; `--timeout` leaves nothing; SIGTERM stops Demucs and leaves nothing
- `SONOSCOPE_TEST_AUDIO=song.mp3` adds a real-song run that prints the result

`tests/test_loop_agent.py` covers the agent without calling the API (`tests/conftest.py` sets `SONOSCOPE_AI=off`): the tools' output, section letters, input validation, how a decision replaces the rule-based pick (clamping, overlapping alternatives dropped, beat grid kept), the fallbacks, and the real decorated tools driven by a scripted runner.
