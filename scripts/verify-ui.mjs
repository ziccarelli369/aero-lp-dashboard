/**
 * Screenshot and geometry checks for the public dashboard.
 * A view is verified only after its screenshot is read.
 * The old v1 page is checked first and must fail. The running app must pass.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { checkViewport } from "./verify-viewport.mjs";
import { missingTimeframes, themeContrastFailures, toolbarAgainstChart } from "../lib/verify.ts";

const PORT = 3460;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = "proof/verify";
const POOL = "0xCe56168C09f4B7FCa30523822C48008705C01156";
const REQUIRED = ["1m", "5m", "15m", "1h", "4h", "1D", "3D", "1W"];

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(BASE);
      if (res.ok) return;
    } catch {
      /* starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("server did not start");
}

function startServer() {
  return spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], { stdio: "ignore" });
}

async function geometry(page) {
  return page.evaluate(() => {
    const panel = document.querySelector("[data-chart-panel]");
    const toolbar = document.querySelector("[data-chart-toolbar]");
    const canvas = panel?.querySelector("canvas");
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, right: r.right, bottom: r.bottom, left: r.left };
    };
    return {
      labels: [...document.querySelectorAll("[data-timeframe]")].map((node) => node.getAttribute("data-timeframe")),
      toolbar: toolbar ? box(toolbar) : null,
      canvas: canvas ? box(canvas) : null,
    };
  });
}

const oldHtml = `<!doctype html><html><body style="margin:0;background:#0b1220;color:#fff">
<div data-chart-toolbar style="position:absolute;top:120px;left:40px;width:660px;height:40px;background:#141c2e">toolbar</div>
<canvas width="800" height="400" style="position:absolute;top:640px;left:40px;width:800px;height:400px;background:#0b1220"></canvas>
<button data-timeframe="15m">15m</button>
<button data-timeframe="1h">1h</button>
<button data-timeframe="4h">4h</button>
<button data-timeframe="1d">1d</button>
</body></html>`;

mkdirSync(OUT, { recursive: true });
const report = { old: {}, live: {}, chrome: {} };

const browser = await chromium.launch({ headless: true });
const old = await browser.newPage({ viewport: { width: 1100, height: 800 } });
await old.setContent(oldHtml);
const oldGeo = await geometry(old);
const oldPlace = oldGeo.toolbar && oldGeo.canvas ? toolbarAgainstChart(oldGeo.toolbar, oldGeo.canvas) : { ok: false, gap: null, detail: "missing" };
await old.screenshot({ path: `${OUT}/old-v1.png` });
report.old = {
  missingTimeframes: missingTimeframes(oldGeo.labels),
  geometry: oldPlace,
  fail: !oldPlace.ok || missingTimeframes(oldGeo.labels).length > 0,
};
if (!report.old.fail) throw new Error("old v1 page was not rejected");

const server = startServer();
try {
  await waitForServer();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(90000);

  await page.goto(`${BASE}/?pool=${POOL}&chrome=top`, { waitUntil: "domcontentloaded" });
  await page.locator("[data-chart-canvas][data-chart-ready='1']").waitFor();
  const walletValue = await page.locator("#wallet").inputValue();
  if (walletValue !== "") throw new Error(`wallet input started as ${walletValue}`);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/chrome-top.png`, fullPage: false });
  const topGeo = await geometry(page);
  report.chrome.top = toolbarAgainstChart(topGeo.toolbar, topGeo.canvas);
  if (!report.chrome.top.ok) throw new Error(report.chrome.top.detail);

  const views = [];
  for (const frame of REQUIRED) {
    await page.locator(`[data-timeframe="${frame}"]`).click();
    await page.locator(`[data-chart-canvas][data-chart-ready='1'][data-frame='${frame}']`).waitFor();
    await page.waitForTimeout(400);
    const shot = `${OUT}/${frame}.png`;
    await page.locator("[data-chart-panel]").screenshot({ path: shot });
    const geo = await geometry(page);
    const place = toolbarAgainstChart(geo.toolbar, geo.canvas);
    const problems = [];
    if (!place.ok) problems.push(place.detail);
    views.push({ frame, shot, geometry: place, problems });
    if (problems.length) throw new Error(`${frame}: ${problems.join("; ")}`);
  }

  await page.click("[data-simulate-toggle]");
  await page.waitForSelector("[data-sim-handles]", { timeout: 45000 });
  await page.screenshot({ path: `${OUT}/simulate.png`, fullPage: false });
  await page.click("[data-invert-pair]");
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/flipped.png`, fullPage: false });

  report.live = { views, theme: themeContrastFailures() };
  if (report.live.theme.length) throw new Error(report.live.theme.join("; "));
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  const viewport = await checkViewport(page, BASE);
  report.viewport = { logicalSame: viewport.logicalSame, priceSame: viewport.priceSame, refitted: viewport.refitted };
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  if (!viewport.logicalSame || !viewport.priceSame || !viewport.refitted) {
    throw new Error(`viewport ${JSON.stringify(report.viewport)}`);
  }
  console.log(JSON.stringify({ oldFail: report.old.fail, views: views.map((view) => view.frame), chrome: report.chrome, viewport: report.viewport }, null, 2));
} finally {
  server.kill("SIGTERM");
  await browser.close();
}
