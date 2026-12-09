/**
 * Capture helpers: a signed-in 1920x1080 @2x browser, a clean on-screen
 * cursor, eased mouse moves and scrolls, natural typing, and lossless-ish
 * recording (screencast JPEG frames → H.264 via ffmpeg, constant 60 fps).
 */
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const APP = process.env.APP_URL ?? "http://localhost:5173";
export const API = process.env.API_URL ?? "http://127.0.0.1:3000";
export const ROOT = path.resolve(import.meta.dirname, "..");
export const CLIPS = path.join(ROOT, "public", "clips");
export const SHOTS = path.join(ROOT, "public", "shots");
export const TRACKS = path.join(import.meta.dirname, "tracks");

export const VIEWPORT = { width: 1920, height: 1080 };
export const SCALE = 2;
const FPS = 60;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export async function launch(): Promise<Browser> {
  return chromium.launch({
    headless: !process.env.HEADED,
    channel: process.env.CHANNEL ?? "chromium",
    args: [
      "--force-color-profile=srgb",
      "--hide-scrollbars",
      "--autoplay-policy=no-user-gesture-required",
      ...(process.env.NO_GPU ? [] : ["--enable-gpu", "--use-angle=metal", "--ignore-gpu-blocklist"]),
    ],
  });
}

export async function login(): Promise<{ accessToken: string; refreshToken: string }> {
  const email = process.env.DEMO_EMAIL ?? "nova@example.com";
  const password = process.env.DEMO_PASSWORD;
  if (!password) throw new Error("Set DEMO_PASSWORD for the demo account.");
  const res = await fetch(`${API}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Login failed: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as { data: { tokens: { accessToken: string; refreshToken: string } } };
  return json.data.tokens;
}

/** The cursor: a crisp white arrow with a soft shadow, and a quiet press ring. */
const CURSOR_SCRIPT = `
(() => {
  if (window.__demoCursor) return;
  window.__demoCursor = true;
  const install = () => {
    const style = document.createElement('style');
    style.textContent = \`
      *, *::before, *::after { cursor: none !important; }
      #demo-cursor { position: fixed; left: 0; top: 0; width: 26px; height: 26px; z-index: 2147483647;
        pointer-events: none; transform: translate(-100px, -100px); will-change: transform;
        filter: drop-shadow(0 2px 6px rgba(0,0,0,.45)); }
      #demo-ring { position: fixed; left: 0; top: 0; width: 36px; height: 36px; margin: -18px 0 0 -18px;
        border-radius: 50%; border: 1.5px solid rgba(244,241,234,.7); z-index: 2147483646; pointer-events: none;
        opacity: 0; transform: translate(-100px,-100px) scale(.4); }
      nextjs-portal, vite-error-overlay, [data-tanstack-devtools] { display: none !important; }
    \`;
    document.documentElement.appendChild(style);
    const c = document.createElement('div');
    c.id = 'demo-cursor';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M5 3.2v17.4c0 .5.6.8 1 .4l4.1-4.3 2.7 6.3c.2.4.6.6 1 .4l2.3-1c.4-.2.6-.6.4-1l-2.7-6.2h5.9c.5 0 .8-.6.4-1L5.9 2.8c-.3-.4-.9-.1-.9.4z" fill="#f4f1ea" stroke="#07070a" stroke-width="1.2" stroke-linejoin="round"/></svg>';
    const ring = document.createElement('div');
    ring.id = 'demo-ring';
    document.documentElement.appendChild(ring);
    document.documentElement.appendChild(c);
    let x = -100, y = -100;
    addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; c.style.transform = 'translate(' + (x - 4) + 'px,' + (y - 2) + 'px)'; }, true);
    addEventListener('mousedown', () => {
      ring.animate([
        { opacity: .9, transform: 'translate(' + x + 'px,' + y + 'px) scale(.4)' },
        { opacity: 0, transform: 'translate(' + x + 'px,' + y + 'px) scale(1.15)' },
      ], { duration: 520, easing: 'cubic-bezier(.16,1,.3,1)' });
    }, true);
  };
  if (document.documentElement) install(); else addEventListener('DOMContentLoaded', install);
})();
`;

export async function newContext(browser: Browser, opts: { signedIn?: boolean } = {}): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: SCALE,
    colorScheme: "dark",
    reducedMotion: "no-preference",
    locale: "en-US",
  });
  const prefs = { defaultGenre: "Hip-Hop", muteVocals: false, autoplay: false, animatedBackground: true, reduceMotion: false };
  const session = opts.signedIn === false ? null : await login();
  await ctx.addInitScript(
    ([s, p]) => {
      if (s) localStorage.setItem("sonoscope:session", JSON.stringify(s));
      else localStorage.removeItem("sonoscope:session");
      localStorage.setItem("sonoscope:preferences", JSON.stringify(p));
    },
    [session, prefs] as const,
  );
  await ctx.addInitScript(CURSOR_SCRIPT);
  return ctx;
}

// ---- motion -------------------------------------------------------------

const mouse = new WeakMap<Page, { x: number; y: number }>();

/** Glide the cursor to (x, y) with ease-in-out, at ~60 steps/s. */
export async function moveTo(page: Page, x: number, y: number, ms = 900) {
  const from = mouse.get(page) ?? { x: VIEWPORT.width * 0.62, y: VIEWPORT.height * 0.72 };
  const steps = Math.max(2, Math.round(ms / 16));
  const t0 = Date.now();
  for (let i = 1; i <= steps; i++) {
    const k = easeInOut(i / steps);
    await page.mouse.move(from.x + (x - from.x) * k, from.y + (y - from.y) * k);
    const due = t0 + (ms * i) / steps;
    const wait = due - Date.now();
    if (wait > 0) await sleep(wait);
  }
  mouse.set(page, { x, y });
}

/** Put the cursor somewhere without animating (before recording starts). */
export async function placeCursor(page: Page, x: number, y: number) {
  await page.mouse.move(x, y);
  mouse.set(page, { x, y });
}

export async function moveToEl(page: Page, el: Locator, ms = 900, at: { fx?: number; fy?: number } = {}) {
  await el.waitFor({ state: "visible" });
  const b = await el.boundingBox();
  if (!b) throw new Error("No box for element");
  const x = b.x + b.width * (at.fx ?? 0.5);
  const y = b.y + b.height * (at.fy ?? 0.5);
  await moveTo(page, x, y, ms);
  return { x, y };
}

/** Move to an element, settle, press. */
export async function clickEl(page: Page, el: Locator, ms = 900, settle = 220) {
  await moveToEl(page, el, ms);
  await sleep(settle);
  await page.mouse.down();
  await sleep(90);
  await page.mouse.up();
}

/** Eased scroll of the window to `y` (px) over `ms`. */
export async function scrollTo(page: Page, y: number, ms = 1600) {
  // A string, not a function: tsx would wrap named inner functions in a
  // `__name` helper that doesn't exist in the page.
  await page.evaluate(`new Promise((done) => {
    const to = ${y}, dur = ${ms};
    const from = window.scrollY;
    const t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      window.scrollTo(0, from + (to - from) * ease(t));
      if (t < 1) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  })`);
}

/** Type like a person: ~70–140 ms per key, a little longer after spaces. */
export async function typeNaturally(page: Page, text: string) {
  for (const ch of text) {
    await page.keyboard.type(ch);
    await sleep(70 + Math.random() * 70 + (ch === " " ? 60 : 0));
  }
}

// ---- recording ------------------------------------------------------------

export type Recording = {
  /** Note a moment (seconds into the clip) in public/clips/<name>.json, for the edit. */
  mark: (label: string) => number;
  stop: () => Promise<string>;
};

/**
 * Record the page into public/clips/<name>.mp4 at a constant 60 fps.
 *
 * Frames arrive as the page paints. Each one is held until the next arrives:
 * on every new frame, the previous one is written as many times as the 60 fps
 * clock has ticked. Frames stream straight into ffmpeg, so nothing but the
 * finished clip touches the disk.
 */
export async function record(page: Page, name: string): Promise<Recording> {
  fs.mkdirSync(CLIPS, { recursive: true });
  const out = path.join(CLIPS, `${name}.mp4`);
  const W = VIEWPORT.width * SCALE;
  const H = VIEWPORT.height * SCALE;
  const ff = spawn(
    "ffmpeg",
    [
      "-y", "-loglevel", "error",
      "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-vf", `scale=${W}:${H}:flags=lanczos,format=yuv420p`,
      "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-tune", "film",
      "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
      "-movflags", "+faststart", out,
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const done = new Promise<void>((resolve, reject) =>
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code} for ${name}`)))),
  );

  const marks: Record<string, number> = {};
  let last: Buffer | null = null;
  let written = 0; // output frames written so far
  let received = 0;
  const started = Date.now();
  const elapsed = () => (Date.now() - started) / 1000;
  // Never fill the disk: stop feeding frames if free space drops below 150 MB.
  let halted = false;
  ff.stdin.on("error", () => (halted = true));
  const guard = setInterval(() => {
    const s = fs.statfsSync(CLIPS);
    if (s.bavail * s.bsize < 150 * 1024 * 1024 && !halted) {
      halted = true;
      console.log(`  ! ${name}: under 150 MB of disk left, recording stopped early`);
    }
  }, 1000);
  const fill = (until: number) => {
    // Write `last` until the output reaches `until` seconds.
    const target = Math.floor(until * FPS);
    while (last && written < target && !halted) {
      ff.stdin.write(last);
      written++;
    }
  };

  await page.screencast.start({
    size: { width: W, height: H },
    quality: 95,
    onFrame: ({ data }) => {
      received++;
      fill(elapsed());
      if (!last) written = Math.floor(elapsed() * FPS); // the clip starts at the first frame
      last = Buffer.from(data);
    },
  });

  return {
    mark: (label) => (marks[label] = Math.round(elapsed() * 1000) / 1000),
    stop: async () => {
      const ended = elapsed();
      await page.screencast.stop();
      fill(ended);
      clearInterval(guard);
      ff.stdin.end();
      await done;
      if (halted) throw new Error(`${name} stopped early: the disk is nearly full`);
      fs.writeFileSync(path.join(CLIPS, `${name}.json`), JSON.stringify({ duration: ended, marks }, null, 2));
      console.log(
        `  ${name}: ${ended.toFixed(1)}s, ${received} frames painted (${(received / ended).toFixed(1)} fps) → ${path.relative(ROOT, out)}`,
      );
      return out;
    },
  };
}

/** 2x full-page PNG of the current state, as a fallback still. */
export async function shot(page: Page, name: string, fullPage = true) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const out = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: out, fullPage, animations: "allow" });
  console.log(`  shot → ${path.relative(ROOT, out)}`);
  return out;
}

/** Wait for fonts, images and the page's entrance animation. */
export async function settle(page: Page, ms = 1200) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await sleep(ms);
}
