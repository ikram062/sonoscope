/**
 * Records the five demo flows from the running app (http://localhost:5173)
 * into public/clips/, plus 2x full-page PNGs of each key state in
 * public/shots/. Run the web app, the API and the stems service first.
 *
 *   DEMO_PASSWORD=… npx tsx capture/record.ts [landing|flow|stems|library ...]
 *
 * "flow" records upload → analysis → result in two takes: flow-a (upload and
 * the first seconds of the analysis) and flow-b (the AI's decision through the
 * result page), with markers in their .json files. capture/cut.ts cuts them
 * into upload.mp4 and analysis.mp4.
 */
import path from "node:path";
import type { Page } from "playwright";
import {
  APP,
  clickEl,
  launch,
  moveTo,
  moveToEl,
  newContext,
  placeCursor,
  record,
  scrollTo,
  settle,
  shot,
  sleep,
  TRACKS,
} from "./lib";

const TRACK = path.join(TRACKS, "city-stroll.mp3");

async function landing(page: Page) {
  await page.goto(`${APP}/`);
  await settle(page, 2600);
  await placeCursor(page, 1560, 930);
  await shot(page, "landing-hero", false);
  const rec = await record(page, "landing");
  await sleep(1400);
  await moveTo(page, 1180, 560, 1700); // drift over the hero's loop window
  await sleep(900);
  await moveToEl(page, page.getByRole("link", { name: /Analyze a track/ }).first(), 1500);
  await sleep(1100);
  rec.mark("scroll");
  await scrollTo(page, 520, 2400);
  await sleep(1600);
  await rec.stop();
  await scrollTo(page, 0, 10);
  await shot(page, "landing-full");
}

/** Upload → processing (the analysis visual) → result → save, one continuous take. */
async function flow(page: Page) {
  await page.goto(`${APP}/upload`);
  await settle(page, 1600);
  await placeCursor(page, 1380, 760);
  const rec = await record(page, "flow-a");
  await sleep(900);

  // Pick the track through the real file dialog.
  const chooser = page.waitForEvent("filechooser");
  await clickEl(page, page.getByText("browse files"), 1500);
  await (await chooser).setFiles(TRACK);
  rec.mark("file");
  await page.getByText(/Sounds like|Could be/).waitFor({ timeout: 30_000 }).catch(() => {});
  rec.mark("detected");
  await sleep(700);
  await scrollTo(page, 330, 1500);
  await sleep(1300);
  await shot(page, "upload-ready", false);

  await clickEl(page, page.getByRole("button", { name: /Analyze track/ }), 1200);
  rec.mark("analyze");
  await moveTo(page, 1660, 760, 1600); // out of the way of the visual
  await sleep(6800); // the stem lanes filling, the scan starting
  await shot(page, "analysis-running", false);
  await rec.stop();

  // Don't record the minutes of separation: pick up again for the AI's
  // decision, the loop lighting up, and the result page.
  const stage = () =>
    page
      .evaluate(`(() => {
        if (document.body.innerText.includes("Your loop is")) return "ready";
        const items = [...document.querySelectorAll("ol li")];
        return "stage" + items.findIndex((li) => li.querySelector(".animate-spin"));
      })()`)
      .catch(() => "gone") as Promise<string>;
  const t0 = Date.now();
  while (!["stage3", "ready", "gone"].includes(await stage()) && !page.url().includes("/result/")) {
    if (Date.now() - t0 > 9 * 60_000) throw new Error("Analysis took over 9 minutes");
    await sleep(250);
  }
  const rec2 = await record(page, "flow-b");
  let last = "";
  while (!page.url().includes("/result/")) {
    const s = await stage();
    if (s !== last) {
      rec2.mark(s);
      last = s;
    }
    if (Date.now() - t0 > 9 * 60_000) throw new Error("Analysis took over 9 minutes");
    await sleep(100);
  }
  return resultPart(page, rec2);
}

async function resultPart(page: Page, rec: Awaited<ReturnType<typeof record>>) {
  rec.mark("result");
  await settle(page, 600);
  await sleep(1800);
  await shot(page, "result-full");
  await clickEl(page, page.getByRole("button", { name: /Play loop/ }), 1400);
  rec.mark("play");
  await sleep(4200);
  await clickEl(page, page.getByRole("button", { name: /Save to library/ }), 1500);
  rec.mark("save");
  await page.getByText("Saved to your library").waitFor({ timeout: 120_000 }).catch(() => {});
  rec.mark("saved");
  await sleep(2200);
  await page.getByRole("button", { name: /Pause loop/ }).click().catch(() => {});
  await rec.stop();
}

async function stems(page: Page) {
  await page.goto(`${APP}/stems`);
  await settle(page, 1600);
  await placeCursor(page, 1500, 820);
  const rec = await record(page, "stems-raw");
  await sleep(800);
  const chooser = page.waitForEvent("filechooser");
  await clickEl(page, page.getByText("browse", { exact: true }), 1500);
  await (await chooser).setFiles(TRACK);
  rec.mark("file");
  await sleep(1200);
  await clickEl(page, page.getByRole("radio", { name: "15 s", exact: true }), 1100);
  await sleep(600);
  await clickEl(page, page.getByRole("button", { name: /Separate stems/ }), 1300);
  rec.mark("separate");
  await moveTo(page, 1700, 700, 1500);
  await page.getByText("Stem mixer").waitFor({ timeout: 6 * 60_000 });
  rec.mark("ready");
  await settle(page, 300);
  await sleep(1400);
  await shot(page, "stems-mixer");
  await clickEl(page, page.getByRole("button", { name: "Play", exact: true }), 1400);
  rec.mark("play");
  await sleep(2600);
  await clickEl(page, page.getByRole("button", { name: /Solo drums/i }), 1300);
  rec.mark("solo-drums");
  await sleep(2600);
  await clickEl(page, page.getByRole("button", { name: /Solo vocals/i }), 1100);
  rec.mark("solo-vocals");
  await sleep(2600);
  await clickEl(page, page.getByRole("button", { name: /Solo vocals/i }), 900);
  rec.mark("all");
  await sleep(2200);
  await rec.stop();
  await page.getByRole("button", { name: "Pause", exact: true }).click().catch(() => {});
}

async function library(page: Page) {
  await page.goto(`${APP}/library`);
  await settle(page, 2000);
  await placeCursor(page, 1560, 900);
  await shot(page, "library-full");
  const rec = await record(page, "library");
  await sleep(1200);
  const first = page.getByRole("button", { name: /^Play / }).first();
  await clickEl(page, first, 1700);
  rec.mark("play");
  await sleep(2400);
  await moveTo(page, 1250, 640, 1500);
  await sleep(1400);
  await moveTo(page, 1300, 760, 1200);
  await sleep(1600);
  await page.getByRole("button", { name: /^Pause / }).first().click().catch(() => {});
  await rec.stop();
}

/** Signing in: the email typed in, the password, the cursor resting on "Sign in" (not submitted). */
async function signin(page: Page) {
  await page.goto(`${APP}/sign-in`);
  await settle(page, 1600);
  await placeCursor(page, 1500, 820);
  const rec = await record(page, "signin");
  await sleep(700);
  const email = page.getByLabel("Email").first();
  await clickEl(page, email, 1300);
  await email.pressSequentially("nova@sonoscope.com", { delay: 70 });
  rec.mark("email");
  await sleep(300);
  const password = page.getByLabel("Password").first();
  await clickEl(page, password, 800);
  await password.pressSequentially("loopdigger", { delay: 65 });
  rec.mark("password");
  await sleep(300);
  await moveToEl(page, page.getByRole("button", { name: /^Sign in/ }).first(), 1100);
  rec.mark("hover");
  await sleep(1600);
  await rec.stop();
}

/** Plans: the cards, the cursor drifting across them to the middle plan. */
async function pricing(page: Page) {
  await page.goto(`${APP}/pricing`);
  await settle(page, 2000);
  await placeCursor(page, 1500, 300);
  await shot(page, "pricing-full");
  const rec = await record(page, "pricing");
  await sleep(800);
  await scrollTo(page, 260, 1800);
  rec.mark("cards");
  await moveTo(page, 600, 620, 1400);
  await sleep(500);
  await moveTo(page, 960, 600, 1300);
  await sleep(500);
  await moveTo(page, 1320, 620, 1300);
  await sleep(1400);
  await rec.stop();
}

/** The account: sounds, then the plan and its usage. */
async function account(page: Page) {
  await page.goto(`${APP}/account/plan`);
  await settle(page, 2000);
  await placeCursor(page, 1500, 820);
  await shot(page, "account-plan");
  const rec = await record(page, "account");
  await sleep(1000);
  await moveTo(page, 1100, 520, 1500);
  await sleep(600);
  await scrollTo(page, 360, 1800);
  rec.mark("usage");
  await sleep(800);
  await moveTo(page, 820, 640, 1300);
  await sleep(1400);
  await rec.stop();
}

/**
 * The result page in depth: analysis runs off camera, then the take shows why
 * the AI chose the loop, the A/B against the original, re-scoring for another
 * genre, and adjusting and downloading the loop.
 */
async function details(page: Page) {
  await page.goto(`${APP}/upload`);
  await settle(page, 1000);
  await page.locator('input[type="file"]').setInputFiles(TRACK);
  await page.waitForTimeout(6000);
  await page.getByRole("button", { name: /Analyze track/ }).click();
  await page.waitForURL(/\/result\//, { timeout: 9 * 60_000 });
  await settle(page, 2500);
  await placeCursor(page, 1500, 700);
  const rec = await record(page, "details");
  await sleep(700);
  await clickEl(page, page.getByRole("radio", { name: "Original" }), 1300);
  rec.mark("original");
  await sleep(1300);
  await clickEl(page, page.getByRole("radio", { name: "Sample" }), 800);
  await sleep(500);
  await scrollTo(page, 640, 1900);
  rec.mark("why");
  await moveTo(page, 620, 560, 1300);
  await sleep(1600);
  await scrollTo(page, 1050, 1600);
  rec.mark("weighed");
  await sleep(1200);
  const chip = page.getByRole("button", { name: "R&B", exact: true }).last();
  await clickEl(page, chip, 1200);
  rec.mark("rescore");
  await sleep(2600);
  await moveToEl(page, page.getByRole("button", { name: /Adjust loop/ }).first(), 1300);
  rec.mark("adjust");
  await sleep(900);
  await moveToEl(page, page.getByRole("button", { name: "Download loop" }).first(), 900);
  rec.mark("download");
  await sleep(1500);
  await rec.stop();
}

const FLOWS: Record<string, (p: Page) => Promise<void>> = { landing, flow, stems, library, signin, pricing, account, details };
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(FLOWS);

const browser = await launch();
try {
  for (const name of wanted) {
    const run = FLOWS[name];
    if (!run) throw new Error(`Unknown flow "${name}". Flows: ${Object.keys(FLOWS).join(", ")}`);
    console.log(`→ ${name}`);
    const ctx = await newContext(browser, { signedIn: !["signin", "pricing"].includes(name) });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log("  pageerror:", e.message));
    await run(page);
    await ctx.close();
  }
} finally {
  await browser.close();
}
