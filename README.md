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

## CI and deployment

GitHub Actions runs on every branch push. It builds the React frontend and the
Docker image (`Dockerfile.render`; the root `Dockerfile` belongs to Docker Compose), runs the API and Python tests, applies the Prisma migrations to a
temporary Postgres database, and checks that the app starts and serves a frontend
route. View the results in the repository's **Actions** tab.

### One-time Render setup

1. After this configuration is merged and CI passes on `main`, connect the
   team repository to a Render Blueprint using `render.yaml`. The Blueprint
   uses a paid Pro web service for the memory needed by audio processing. Review
   the plan before applying it.
2. Enter `DATABASE_URL` for a PostgreSQL database that the Render service can
   reach. Use a new database or one already managed by Sonoscope's Prisma
   migrations. Enter `CLOUDINARY_URL` for saved loops. Render generates the two
   JWT secrets. The optional integration settings are in
   [`server/.env.example`](server/.env.example).
3. Confirm the service is linked to `main` and shows **After CI Checks Pass**
   under **Auto-Deploy**. After setup, Render builds each passing `main` commit
   and runs its Prisma migrations before starting it. Feature branch pushes run
   CI only. Check Render's **Events** for deployment results and open the
   service URL to verify the app.

<sub>Demo music: "Tech" by Kulakovka and "City Stroll" by 9JackJack8, from Pixabay Music under the Pixabay Content License.</sub>
