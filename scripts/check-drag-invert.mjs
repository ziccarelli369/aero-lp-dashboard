/**
 * Pointer-drag Simulate handles and flip price direction.
 * Viewports: 1440x900, 1024x768, 390x844.
 */
import { chromium } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:3475";
const POOL = "0xCe56168C09f4B7FCa30523822C48008705C01156";
const VIEWPORTS = [
  ["desktop", { width: 1440, height: 900 }],
  ["tablet", { width: 1024, height: 768 }],
  ["mobile", { width: 390, height: 844 }],
];

function ticksOk(lower, upper, entry, spacing) {
  return [lower, upper, entry].every((tick) => Number.isInteger(tick) && Math.abs(tick % spacing) === 0) && upper - lower >= spacing;
}

async function readSim(page) {
  return page.evaluate(() => {
    const panel = document.querySelector("[data-simulate-panel]");
    const canvas = document.querySelector("[data-chart-canvas]");
    return {
      spacing: Number(panel?.getAttribute("data-tick-spacing")),
      lower: Number(panel?.getAttribute("data-tick-lower")),
      upper: Number(panel?.getAttribute("data-tick-upper")),
      entry: Number(panel?.getAttribute("data-entry-tick")),
      pct0: panel?.querySelector("[data-sim-split]")?.getAttribute("data-sim-pct0"),
      split: panel?.querySelector("[data-sim-split]")?.textContent ?? "",
      pmin: document.querySelector("[data-sim-pmin]")?.value ?? "",
      pmax: document.querySelector("[data-sim-pmax]")?.value ?? "",
      entryPrice: document.querySelector("[data-sim-entry]")?.value ?? "",
      staked: panel?.querySelector("[data-sim-staked-apr] .price")?.textContent ?? "",
      unstaked: panel?.querySelector("[data-sim-unstaked-apr] .price")?.textContent ?? "",
      logicalFrom: canvas?.dataset.logicalFrom ?? "",
      logicalTo: canvas?.dataset.logicalTo ?? "",
      priceFrom: canvas?.dataset.priceFrom ?? "",
      priceTo: canvas?.dataset.priceTo ?? "",
      inverted: panel?.getAttribute("data-inverted"),
    };
  });
}

async function dragHandle(page, id, dy) {
  const handle = page.locator(`[data-sim-handle="${id}"]`);
  await handle.waitFor({ timeout: 20000 });
  await handle.scrollIntoViewIfNeeded();
  const box = await handle.boundingBox();
  if (!box) throw new Error(`missing handle ${id}`);
  const x = box.x + Math.min(48, box.width / 2);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}

const browser = await chromium.launch();
const report = [];
let failed = 0;

for (const [name, viewport] of VIEWPORTS) {
  const page = await browser.newPage({ viewport });
  const failures = [];
  try {
    await page.goto(`${BASE}/?pool=${POOL}&timeframe=1h&fixture=position`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-chart-canvas]", { timeout: 45000 });
    await page.waitForFunction(() => document.querySelector("[data-chart-canvas]")?.dataset.barCount, null, { timeout: 45000 });
    await page.click("[data-simulate-toggle]");
    await page.waitForSelector("[data-sim-handle='entry']", { timeout: 70000 });
    await page.waitForSelector("[data-sim-range]", { timeout: 70000 });
    const before = await readSim(page);
    if (!ticksOk(before.lower, before.upper, before.entry, before.spacing)) failures.push("initial ticks are not on spacing");

    await dragHandle(page, "max", -36);
    const afterMax = await readSim(page);
    if (afterMax.upper === before.upper && afterMax.lower === before.lower) failures.push("Sim Max drag did not move a bound");
    if (!ticksOk(afterMax.lower, afterMax.upper, afterMax.entry, afterMax.spacing)) failures.push("Sim Max drag left ticks off spacing");

    const lockedSplit = afterMax.pct0;
    const width = afterMax.upper - afterMax.lower;
    await dragHandle(page, "entry", 28);
    const afterEntry = await readSim(page);
    if (afterEntry.entry === afterMax.entry) failures.push("Sim Entry drag did not move entry");
    if (afterEntry.upper - afterEntry.lower !== width) failures.push("locked entry drag changed range width");
    if (Math.abs(Number(afterEntry.pct0) - Number(lockedSplit)) > 1) failures.push(`locked entry drag changed split ${lockedSplit} -> ${afterEntry.pct0}`);
    if (!ticksOk(afterEntry.lower, afterEntry.upper, afterEntry.entry, afterEntry.spacing)) failures.push("Sim Entry drag left ticks off spacing");

    await dragHandle(page, "min", 36);
    const afterMin = await readSim(page);
    if (afterMin.lower === afterEntry.lower && afterMin.upper === afterEntry.upper) failures.push("Sim Min drag did not move a bound");
    if (!ticksOk(afterMin.lower, afterMin.upper, afterMin.entry, afterMin.spacing)) failures.push("Sim Min drag left ticks off spacing");
    if (
      afterMin.logicalFrom !== before.logicalFrom ||
      afterMin.logicalTo !== before.logicalTo ||
      afterMin.priceFrom !== before.priceFrom ||
      afterMin.priceTo !== before.priceTo
    ) {
      failures.push("drag reset the chart viewport");
    }

    const typed = String(Number(afterMin.pmin) * 1.013);
    await page.fill("[data-sim-pmin]", typed);
    await page.locator("[data-sim-pmin]").blur();
    await page.waitForTimeout(200);
    const afterType = await readSim(page);
    if (!ticksOk(afterType.lower, afterType.upper, afterType.entry, afterType.spacing)) failures.push("typed min did not snap to spacing");
    if (afterType.pmin === typed) failures.push("typed min stayed off the snapped tick");

    await page.click("[data-sim-lock]");
    await page.fill("[data-sim-entry]", String(Number(afterType.pmax) * 1.04));
    await page.locator("[data-sim-entry]").blur();
    await page.waitForTimeout(300);
    const outside = await readSim(page);
    if (!(outside.entry > outside.upper || outside.entry < outside.lower)) failures.push("entry did not leave the range");
    if (!outside.split.includes("100%") && !outside.split.includes("0%")) failures.push(`single-sided split missing: ${outside.split}`);
    if (outside.staked !== "0.00%" || outside.unstaked !== "0.00%") failures.push(`out of range APR ${outside.staked} / ${outside.unstaked}`);

    const canonical = await readSim(page);
    await page.click("[data-invert-pair]");
    await page.waitForTimeout(300);
    const flipped = await readSim(page);
    if (flipped.inverted !== "1") failures.push("flip did not invert");
    if (flipped.lower !== canonical.lower || flipped.upper !== canonical.upper || flipped.entry !== canonical.entry) {
      failures.push("flip mutated canonical ticks");
    }
    const axis = await page.evaluate(() => {
      const canvas = document.querySelector("[data-chart-canvas]");
      return { from: Number(canvas?.dataset.priceFrom), to: Number(canvas?.dataset.priceTo), close: Number(document.querySelector("[data-sim-handle='entry']")?.getAttribute("data-price")) };
    });
    if (!(axis.close > 0) || axis.close < axis.from || axis.close > axis.to) failures.push("flipped chart scale does not include the flipped entry");
    const flippedMin = Number(flipped.pmin);
    const canonicalMax = Number(canonical.pmax);
    if (!(flippedMin > 0) || Math.abs(flippedMin * canonicalMax - 1) > 0.02) failures.push("flipped min is not the reciprocal of canonical max");

    await page.click("[data-invert-pair]");
    await page.waitForTimeout(300);
    const restored = await readSim(page);
    if (restored.pmin !== canonical.pmin || restored.pmax !== canonical.pmax || restored.entryPrice !== canonical.entryPrice) {
      failures.push("flip round-trip drifted");
    }
    if (restored.lower !== canonical.lower || restored.upper !== canonical.upper || restored.entry !== canonical.entry) {
      failures.push("flip round-trip changed ticks");
    }
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (failures.length) failed += failures.length;
  report.push({ viewport: name, failures });
  await page.close();
}

await browser.close();
console.log(JSON.stringify({ failed, report }, null, 2));
if (failed) process.exit(1);
