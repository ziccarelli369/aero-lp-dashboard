/**
 * Pan and zoom, then sit through two refresh cycles.
 * The visible logical range and the price range must stay put.
 * Switching timeframe must fit the default window again.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const PORT = Number(process.env.PORT || 3471);
const BASE = `http://127.0.0.1:${PORT}`;
const POOL = "0xCe56168C09f4B7FCa30523822C48008705C01156";
const REFRESH = 400;

function readRange(page) {
  return page.evaluate(() => {
    const el = document.querySelector("[data-chart-canvas]");
    return {
      from: Number(el?.dataset.logicalFrom),
      to: Number(el?.dataset.logicalTo),
      priceFrom: Number(el?.dataset.priceFrom),
      priceTo: Number(el?.dataset.priceTo),
      bars: Number(el?.dataset.barCount),
    };
  });
}

async function drag(page, box, dx, dy) {
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  await page.mouse.up();
}

export async function checkViewport(page, base = BASE) {
  const url = `${base}/?pool=${POOL}&refresh=${REFRESH}`;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator("[data-chart-canvas][data-chart-ready='1']").waitFor();
  await page.waitForTimeout(200);
  const before = await readRange(page);
  const spot = await page.evaluate(() => {
    const frame = document.querySelector("[data-chart-canvas]").getBoundingClientRect();
    return { x: frame.x + frame.width / 2, y: frame.y + 180 };
  });
  let during = before;
  for (let attempt = 0; attempt < 6 && Math.abs(during.from - before.from) < 5; attempt++) {
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.mouse.move(spot.x + 320, spot.y, { steps: 10 });
    during = await readRange(page);
    await page.mouse.up();
    if (Math.abs(during.from - before.from) < 5) await page.waitForTimeout(80);
  }
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.wheel(0, -400);
  const scaleBox = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll("[data-chart-panel] canvas")].map((canvas) => {
      const r = canvas.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    return boxes.find((box) => box.width > 20 && box.width < 120 && box.height > 200) ?? null;
  });
  if (scaleBox) await drag(page, scaleBox, 0, -90);
  const held = await readRange(page);
  const userRange = Math.abs(held.from - before.from) > 5 ? held : during;
  const moved = Math.abs(userRange.from - before.from) > 5 || Math.abs(userRange.to - before.to) > 5;
  if (!moved) throw new Error(`pan did not move the range ${JSON.stringify({ before, during, held })}`);
  if (userRange.to < userRange.bars - 1) await page.locator("[data-scroll-latest]").waitFor();
  await page.waitForTimeout(REFRESH * 2 + 900);
  const after = await readRange(page);
  const logicalSame = Math.abs(after.from - userRange.from) < 1 && Math.abs(after.to - userRange.to) < 1;
  const priceSame = Math.abs(after.priceFrom - userRange.priceFrom) < 0.05 && Math.abs(after.priceTo - userRange.priceTo) < 0.05;
  await page.locator('[data-timeframe="4h"]').click();
  await page.locator("[data-chart-canvas][data-chart-ready='1'][data-frame='4h']").waitFor();
  await page.waitForTimeout(400);
  const refit = await readRange(page);
  const expectedFrom = Math.max(0, refit.bars - 160);
  const refitted = Math.abs(refit.from - expectedFrom) < 4 && Math.abs(refit.to - (refit.bars + 2)) < 4;
  return { before, during, held, userRange, after, refit, logicalSame, priceSame, refitted, moved };
}

async function main() {
  const { chromium } = await import("playwright");
  mkdirSync("proof/verify", { recursive: true });
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], { stdio: "ignore" });
  try {
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(BASE);
        if (res.ok) break;
      } catch {
        /* starting */
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(90000);
    const result = await checkViewport(page);
    writeFileSync("proof/verify/viewport.json", JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    await browser.close();
    if (!result.logicalSame || !result.priceSame || !result.refitted) {
      throw new Error(`viewport ${JSON.stringify({ logicalSame: result.logicalSame, priceSame: result.priceSame, refitted: result.refitted })}`);
    }
  } finally {
    server.kill("SIGTERM");
  }
}

if (process.argv[1] && process.argv[1].endsWith("verify-viewport.mjs")) {
  main();
}
