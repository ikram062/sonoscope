import { launch, newContext, record, settle, APP, sleep } from "./lib";
const out = process.argv[2];
const browser = await launch();
const ctx = await newContext(browser);
const page = await ctx.newPage();
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 200)));
for (const r of ["/", "/upload", "/stems", "/library", "/pricing"]) {
  await page.goto(APP + r);
  await settle(page, 1800);
  await page.screenshot({ path: `${out}/recon${r.replace(/\//g, "_") || "_home"}.png` });
  console.log("ok", r);
}
await page.goto(APP + "/");
await settle(page, 1500);
const rec = await record(page, "_fps-test");
await sleep(3000);
await rec.stop();
await browser.close();
