/**
 * Fills the demo account's library by running real analyses through the UI
 * (upload → analyze → Save to library). Nothing is recorded.
 *
 *   DEMO_PASSWORD=… npx tsx capture/seed.ts
 */
import path from "node:path";
import { launch, newContext, settle, APP, TRACKS } from "./lib";

const TRACKS_TO_SEED: { file: string; genre: string }[] = [
  { file: "tech-ambient.mp3", genre: "Electronic" },
  { file: "funky-midnight-club.mp3", genre: "Lo-Fi" },
  { file: "me-and-mr-almost.mp3", genre: "R&B" },
];

const browser = await launch();
const ctx = await newContext(browser);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));

for (const t of TRACKS_TO_SEED) {
  const t0 = Date.now();
  console.log(`→ ${t.file} (${t.genre})`);
  await page.goto(`${APP}/upload`);
  await settle(page, 800);
  await page.locator('input[type="file"]').setInputFiles(path.join(TRACKS, t.file));
  // Let genre detection finish first: it would otherwise override our pick.
  await page.waitForTimeout(6000);
  await page.getByRole("radio", { name: new RegExp(`^${t.genre.replace(/[&-]/g, ".")}`) }).click();
  await page.getByRole("button", { name: /Analyze track/ }).click();
  await page.waitForURL(/\/result\//, { timeout: 8 * 60_000 });
  await settle(page, 2500);
  await page.getByRole("button", { name: /Save to library/ }).click();
  await page.getByText("Saved to your library").waitFor({ timeout: 3 * 60_000 });
  console.log(`  saved in ${((Date.now() - t0) / 1000).toFixed(0)}s → ${page.url()}`);
}
await browser.close();
