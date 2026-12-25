/**
 * Deterministic spacing audit for lp-ranges.
 * Viewports: 1440x900, 1024x768, 390x844.
 * States: default load, Simulate LP open, open-position matrix expanded.
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE || "http://127.0.0.1:3474";
const POOL = "0xCe56168C09f4B7FCa30523822C48008705C01156";
const OUT = process.env.OUT || "";

const VIEWPORTS = [
  ["desktop", { width: 1440, height: 900 }],
  ["tablet", { width: 1024, height: 768 }],
  ["mobile", { width: 390, height: 844 }],
];

function audit() {
  const failures = [];
  const metrics = {
    overlaps: 0,
    clipped: 0,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    minControlGap: Infinity,
    minPadding: Infinity,
    minSectionGap: Infinity,
  };
  if (metrics.overflow > 0) failures.push(`horizontal overflow ${metrics.overflow}px`);

  const visible = (el) => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };

  const controls = [...document.querySelectorAll("button, input, select, summary")].filter(visible);
  const parents = new Map();
  for (const el of controls) {
    const parent = el.parentElement;
    if (!parent) continue;
    if (!parents.has(parent)) parents.set(parent, []);
    parents.get(parent).push(el);
  }
  for (const group of parents.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i].getBoundingClientRect();
        const b = group[j].getBoundingClientRect();
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (overlapX > 1 && overlapY > 1) {
          metrics.overlaps += 1;
          failures.push(`overlap ${label(group[i])} / ${label(group[j])}`);
          continue;
        }
        const gapX = Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right));
        const gapY = Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));
        const sameRow = overlapY > 1 || (gapY === 0 && overlapX <= 1);
        const sameCol = overlapX > 1 || (gapX === 0 && overlapY <= 1);
        let gap = Infinity;
        if (sameRow && gapX > 0) gap = gapX;
        else if (sameCol && gapY > 0) gap = gapY;
        else if (gapX > 0 && gapY > 0) gap = Math.hypot(gapX, gapY);
        if (gap < metrics.minControlGap) metrics.minControlGap = gap;
        if (gap < 8) failures.push(`control gap ${gap.toFixed(1)}px ${label(group[i])} / ${label(group[j])}`);
      }
    }
  }

  for (const el of document.querySelectorAll(".card, .chart-panel, .sim-card, .position-details, .simulate, .chart-toolbar, .panel-foot")) {
    if (!visible(el)) continue;
    const style = getComputedStyle(el);
    const pads = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].map((value) => parseFloat(value));
    const min = Math.min(...pads);
    if (min < metrics.minPadding) metrics.minPadding = min;
    if (min < 12) failures.push(`padding ${min}px on ${label(el)}`);
  }

  const sections = [
    ["header", document.querySelector("header.top")],
    ["positions", document.querySelector("section.cards")],
    ["pools", document.querySelector("nav.pools")],
    ["chart", document.querySelector("[data-chart-panel]")],
    ...[...document.querySelectorAll("[data-position-details]")].map((el, index) => [`details-${index + 1}`, el]),
    ["simulate", document.querySelector("[data-simulate-panel]")],
    ["footer", document.querySelector(".panel-foot")],
  ].filter(([, el]) => el && visible(el));
  for (let i = 0; i < sections.length; i++) {
    for (let j = i + 1; j < sections.length; j++) {
      const a = sections[i][1].getBoundingClientRect();
      const b = sections[j][1].getBoundingClientRect();
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      if (overlapX <= 1) continue;
      const gap = b.top >= a.bottom ? b.top - a.bottom : a.top >= b.bottom ? a.top - b.bottom : -1;
      if (gap < 0) {
        const nested = sections[i][1].contains(sections[j][1]) || sections[j][1].contains(sections[i][1]);
        if (!nested) continue;
        const inner = sections[i][1].contains(sections[j][1]) ? sections[j][1] : sections[i][1];
        const outer = inner === sections[j][1] ? sections[i][1] : sections[j][1];
        const before = [...outer.querySelectorAll("[data-chart-canvas], [data-position-details], [data-simulate-panel], .panel-foot")]
          .filter((el) => el !== inner && visible(el) && el.getBoundingClientRect().bottom <= inner.getBoundingClientRect().top + 1)
          .sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
        if (!before) continue;
        const nestedGap = inner.getBoundingClientRect().top - before.getBoundingClientRect().bottom;
        if (nestedGap < metrics.minSectionGap) metrics.minSectionGap = nestedGap;
        if (nestedGap < 16) failures.push(`section gap ${nestedGap.toFixed(1)}px ${label(before)} / ${label(inner)}`);
        continue;
      }
      if (gap < metrics.minSectionGap) metrics.minSectionGap = gap;
      if (gap < 16) failures.push(`section gap ${gap.toFixed(1)}px ${sections[i][0]} / ${sections[j][0]}`);
    }
  }

  for (const el of document.querySelectorAll("button, .card, .sim-card, td, th, summary, h1, h2, p")) {
    if (!visible(el)) continue;
    if (el.closest(".pool-list") && getComputedStyle(el.closest(".pool-list")).overflowX === "auto") continue;
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") {
      metrics.clipped += 1;
      failures.push(`clipped text ${label(el)}`);
    }
  }

  if (!Number.isFinite(metrics.minControlGap)) metrics.minControlGap = null;
  if (!Number.isFinite(metrics.minPadding)) metrics.minPadding = null;
  if (!Number.isFinite(metrics.minSectionGap)) metrics.minSectionGap = null;
  return { metrics, failures: [...new Set(failures)] };

  function label(el) {
    const text = (el.innerText || el.getAttribute("aria-label") || el.className || el.tagName).replace(/\s+/g, " ").trim();
    return `${el.tagName.toLowerCase()}${el.className ? "." + String(el.className).split(" ")[0] : ""}:${text.slice(0, 42)}`;
  }
}

async function openState(page, state) {
  await page.goto(`${BASE}/?pool=${POOL}&timeframe=1h&fixture=position`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-chart-canvas]", { timeout: 45000 });
  await page.waitForFunction(() => document.querySelector("[data-chart-canvas]")?.dataset.barCount, null, { timeout: 45000 });
  await page.waitForSelector("[data-simulate-toggle]", { timeout: 20000 });
  await page.waitForSelector("[data-position-details]", { timeout: 45000 });
  if (state !== "load") {
    await page.click("[data-simulate-toggle]");
    await page.waitForSelector("[data-simulate-panel]", { timeout: 20000 });
    await page.waitForSelector("[data-sim-range]", { timeout: 70000 }).catch(() => null);
  }
  if (state === "matrix") {
    await page.locator("[data-position-details] summary").first().click();
    await page.waitForSelector("[data-position-matrix]", { timeout: 10000 });
  }
  await page.waitForTimeout(400);
}

const browser = await chromium.launch();
const report = [];
let failed = 0;
for (const [name, viewport] of VIEWPORTS) {
  for (const state of ["load", "simulate", "matrix"]) {
    const page = await browser.newPage({ viewport });
    await openState(page, state);
    const result = await page.evaluate(audit);
    if (OUT) {
      mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: `${OUT}/${name}-${state}.png`, fullPage: false });
    }
    report.push({ viewport: name, state, ...result });
    if (result.failures.length) failed += result.failures.length;
    await page.close();
  }
}
await browser.close();
const summary = { failed, report };
console.log(JSON.stringify(summary, null, 2));
if (OUT) writeFileSync(`${OUT}/spacing.json`, JSON.stringify(summary, null, 2));
if (failed) process.exit(1);
