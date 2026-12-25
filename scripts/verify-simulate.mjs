import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = Number(process.env.PORT || 3474);
const BASE = `http://127.0.0.1:${PORT}`;
const POOL = "0xCe56168C09f4B7FCa30523822C48008705C01156";

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(BASE);
      if (res.ok) return;
    } catch {
      /* still starting */
    }
    await sleep(250);
  }
  throw new Error("server did not start");
}

let child = null;
try {
  const res = await fetch(BASE);
  if (!res.ok) throw new Error("not ready");
} catch {
  child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], { stdio: "ignore" });
}
const failures = [];
try {
  await waitForServer();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`${BASE}/?pool=${POOL}&timeframe=1h`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-chart-canvas]", { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector("[data-chart-canvas]")?.dataset.barCount, null, { timeout: 30000 });
  await page.click("[data-simulate-toggle]");
  await page.waitForSelector("[data-simulate-panel]", { timeout: 20000 });
  try {
    await page.waitForSelector("[data-sim-range]", { timeout: 45000 });
  } catch (error) {
    const text = await page.locator("[data-simulate-panel]").innerText().catch(() => "no panel");
    throw new Error(`${error instanceof Error ? error.message : error}\n${text}`);
  }
  const before = await page.locator("[data-chart-canvas]").evaluate((el) => ({
    from: el.dataset.logicalFrom,
    to: el.dataset.logicalTo,
    priceFrom: el.dataset.priceFrom,
    priceTo: el.dataset.priceTo,
  }));
  const aprBefore = await page.locator("[data-sim-unstaked-apr]").getAttribute("data-sim-unstaked-apr");
  const splitBefore = await page.locator("[data-sim-split]").innerText();
  await page.fill("[data-sim-pmin]", "10.4");
  await page.fill("[data-sim-pmax]", "12.1");
  await page.fill("[data-sim-deposit]", "2500");
  await page.waitForTimeout(400);
  const after = await page.locator("[data-chart-canvas]").evaluate((el) => ({
    from: el.dataset.logicalFrom,
    to: el.dataset.logicalTo,
    priceFrom: el.dataset.priceFrom,
    priceTo: el.dataset.priceTo,
  }));
  const aprAfter = await page.locator("[data-sim-unstaked-apr]").getAttribute("data-sim-unstaked-apr");
  const splitAfter = await page.locator("[data-sim-split]").innerText();
  const range = await page.locator("[data-sim-range]").innerText();
  const lowerIl = await page.locator("[data-sim-edge='lower'] [data-sim-il]").innerText();
  const upperSwap = await page.locator("[data-sim-edge='upper'] [data-sim-swap]").innerText();
  if (before.from !== after.from || before.to !== after.to) failures.push(`logical range moved ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  if (before.priceFrom !== after.priceFrom || before.priceTo !== after.priceTo) failures.push(`price range moved ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  if (!aprAfter || aprAfter === aprBefore) failures.push(`unstaked APR did not update (${aprBefore} -> ${aprAfter})`);
  if (splitAfter === splitBefore) failures.push("deposit split did not update");
  if (!range.includes("ticks")) failures.push("snapped range missing");
  if (!lowerIl || !upperSwap) failures.push("edge metrics missing");
  mkdirSync("proof/verify", { recursive: true });
  await page.screenshot({ path: "proof/verify/simulate.png", fullPage: true });
  await browser.close();
  console.log(JSON.stringify({ before, after, aprBefore, aprAfter, splitBefore, splitAfter, range, lowerIl, upperSwap, failures }, null, 2));
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
  console.error(error);
} finally {
  child?.kill("SIGTERM");
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
