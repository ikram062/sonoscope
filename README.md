# Sonoscope

**Find the moment worth looping.** Loop discovery for producers.

[![Watch the Sonoscope demo](docs/demo-poster.jpg)](docs/sonoscope-demo.mp4)

<sub>▶ Click the image to watch the 1-minute demo.</sub>

## What it does

1. **Drop in any track.** Pick what you are making. Your first analysis is free, no account needed.
2. **AI finds the pocket.** The track is split into six stems and every bar is measured.
3. **The loop, chosen by AI.** Play it instantly, compare it with the original, see why it works, re-pick for another genre, adjust it and download it as a WAV.
4. **Stem Separator.** Split any track into stems, balance them live, or solo the drums.
5. **Every loop, saved.** Your library keeps genre, tempo and key with each loop.
6. **Start free.** Upgrade from your account whenever you need more. The BPM and key finder is free for everyone.

## Repository

| Folder | What's in it |
| --- | --- |
| [`web/`](web/) | The app (Vite + React) |
| [`server/`](server/) | The API (Node + Prisma) |
| [`stems/`](stems/) | Stem separation, analysis and loop picking (Python) |
| [`video/`](video/) | The demo video (Remotion) |

## Team

- Ikram Ghala
- Rayane Oubassou
- Hiba Ambari
- Sami Ennour Bouanani
- Nizar El Hamlaoui

## Live app

- App: https://sonoscope.duckdns.org
- Monitoring board: https://sonoscope.duckdns.org/monitoring.html

## Run it locally

You need Node 24, Python 3.12, ffmpeg and a PostgreSQL database.

**1. Python tools** (from the repository root):

```bash
cd stems
python -m venv .venv
.venv\Scripts\activate          # Windows
source .venv/bin/activate       # macOS / Linux (use this line instead)
pip install -r requirements.txt
```

**2. API:**

```bash
cd server
npm install
cp .env.example .env            # then fill it in, see below
npx prisma generate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts
npm run dev                     # http://localhost:3000
```

In `server/.env`, set `DATABASE_URL`, `JWT_SECRET` and `REFRESH_TOKEN_SECRET`.
`CLOUDINARY_URL` is needed to save loops. `GEMINI_API_KEY` (free) or
`ANTHROPIC_API_KEY` turns on the AI loop picker; without one, a rule-based pick
is used. [`server/.env.example`](server/.env.example) explains the other settings.

**3. Web app**, in a second terminal:

```bash
cd web
npm install
npm run dev                     # http://localhost:5173
```

## Tests and eval

**Unit tests:**

```bash
cd server
npx vitest run

cd ../stems
python -m pytest -q tests       # with the virtual environment active
```

**Eval:** the AI agent picks a loop from a test song 5 times, and the script
reports how many runs passed. It needs an AI key in `server/.env`.

```bash
cd server
npm run eval
```

A run passes when the AI returns exactly one loop, 4 or 8 bars long, starting and
ending on bar lines, with at least half of it in the expected section. The latest
saved result is in [`web/public/eval-results.json`](web/public/eval-results.json).

## Pipeline

GitHub Actions ([`ci.yml`](.github/workflows/ci.yml)) runs on every push, on
every branch:

1. **Build and test:** builds a Docker image (`Dockerfile.render`), runs the API
   and Python tests in it, applies the database migrations to a temporary
   Postgres, and checks that the app starts.
2. **Deploy:** only on `main`, and only if step 1 passes. It connects to the EC2
   server, pulls the new code, rebuilds with Docker Compose and checks
   `/api/health`.

The server runs the three services in [`docker-compose.yml`](docker-compose.yml):
the database, the API, and Caddy serving the web app over HTTPS. The deploy step
uses two repository secrets, `EC2_HOST` and `EC2_SSH_KEY`.

## Monitoring

Both KPIs are on the [monitoring board](https://sonoscope.duckdns.org/monitoring.html).

| KPI | What it measures | Worry if |
| --- | --- | --- |
| Uptime (technical) | Share of time the live API answers its health check | Below 99% over 7 days |
| Loop-pick eval pass rate (agent) | Runs out of 5 where the AI chose one valid loop | Fewer than 4 of 5 pass |

<sub>Demo music: "Tech" by Kulakovka and "City Stroll" by 9JackJack8, from Pixabay Music under the Pixabay Content License.</sub>
