/**
 * Times a timeframe switch, click to candles painted, in one or more built checkouts.
 * All versions run alternately against the same recorded replies (see replay.mjs).
 *
 *   node scripts/bench/switch.mjs [--runs 2] [--refuse 0] [--json out.json] main=/tmp/main new=.
 *
 * Each run starts a fresh server and page, then visits the timeframes in these passes:
 *   first    not visited yet, positions read a moment ago
 *   return   visited a moment ago
 *   back     visited, but every server cache is over a minute old
 *   later    not visited yet, and every server cache is over a minute old
 *   fresh    in the back pass, click to the new candles arriving from the server
 * The server's clock is moved to age the caches; the data stays the same.
 * The target is judged for each version: return p95 under 100 ms, first and later medians under 1000 ms.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { launch, serve } from "./server.mjs";

const FRAMES = ["4h", "1D", "3D", "1W", "15m", "5m", "1m", "1h"];

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const runs = Number(option("runs", 2));
const refuse = option("refuse", "0");
const json = option("json", null);
const query = option("query", "");
const passes = option("passes", "first,return,back,later").split(",");
const settle = Number(option("settle", 0));
const versions = (args.length ? args : ["current=."]).map((pair) => pair.split("="));

const median = (list) => percentile(list, 0.5);
function percentile(list, q) {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? null;
}

/** Resolves once the button is on and the chart holds that timeframe's candles. A version without data-frame remounts its chart instead. */
const painted = (page, frame) =>
  page.evaluate(
    (id) =>
      new Promise((resolve) => {
        const start = performance.now();
        const button = document.querySelector(`[data-timeframe="${id}"]`);
        if (!button?.classList.contains("on")) button?.click();
        let blank = 0;
        const look = () => {
          const canvas = document.querySelector("[data-chart-canvas]");
          const on = document.querySelector(`[data-timeframe="${id}"]`)?.classList.contains("on");
          const now = performance.now();
          if (!canvas) blank ||= now;
          if (on && canvas?.dataset.chartReady === "1" && (canvas.dataset.frame === undefined || canvas.dataset.frame === id)) {
            return resolve({ ms: now - start, blank: blank > 0 });
          }
          if (now - start > 60_000) return resolve({ ms: 60_000, blank: true });
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    frame,
  );

const browser = await launch();
const results = Object.fromEntries(versions.map(([name]) => [name, { open: [], first: [], return: [], back: [], later: [], fresh: [], blank: 0, gecko: [], refused: [], rpc: [], errors: [], frames: {} }]));

for (let run = 0; run < runs; run++) {
  for (const [name, dir] of versions) {
    const out = results[name];
    const port = 4100 + Math.floor(Math.random() * 800);
    const server = await serve(path.resolve(dir), port, { REFUSE: refuse });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(65_000);
    page.on("pageerror", (error) => out.errors.push(error.message));
    try {
      const opened = Date.now();
      await page.goto(`http://127.0.0.1:${port}/${query}`);
      await page.locator("[data-chart-canvas][data-chart-ready='1']").first().waitFor();
      out.open.push(Date.now() - opened);
      await page.waitForTimeout(settle);
      let aged = 0;
      for (const pass of passes) {
        if (pass === "later") {
          await page.reload();
          await page.locator("[data-chart-canvas][data-chart-ready='1']").first().waitFor();
        }
        for (const frame of FRAMES) {
          if ((pass === "first" || pass === "later") && frame === "1h") continue;
          if (pass === "back" || pass === "later") writeFileSync(server.clock, String((aged += 61_000)));
          const clicked = Date.now();
          const arrival = pass === "back" ? page.waitForResponse((res) => res.url().includes("/api/ohlcv") && res.url().includes(`timeframe=${frame}`)).then(() => Date.now() - clicked) : null;
          const { ms, blank } = await painted(page, frame);
          out[pass].push(ms);
          if (arrival) out.fresh.push(await arrival);
          if (blank) out.blank += 1;
          (out.frames[`${pass} ${frame}`] ??= []).push(Math.round(ms));
          await page.waitForTimeout(120);
        }
      }
      const calls = server.calls();
      out.gecko.push(calls.filter((line) => line.includes("gecko")).length);
      out.refused.push(calls.filter((line) => line.includes("gecko 429")).length);
      out.rpc.push(calls.filter((line) => line.includes(" rpc ")).length);
    } finally {
      await page.close();
      server.child.kill("SIGTERM");
    }
  }
}
await browser.close();

const round = (value) => (value === null ? null : Math.round(value));
const table = Object.entries(results).map(([name, out]) => {
  const row = { version: name, switches: passes.reduce((sum, pass) => sum + out[pass].length, 0), open: round(median(out.open)) };
  for (const pass of [...passes, ...(passes.includes("back") ? ["fresh"] : [])]) row[pass] = `${round(median(out[pass]))} / ${round(percentile(out[pass], 0.95))}`;
  row.blank = out.blank;
  row.gecko = median(out.gecko);
  row.refused = median(out.refused);
  row.rpc = median(out.rpc);
  row.errors = out.errors.length;
  const slow = [passes.includes("return") && percentile(out.return, 0.95) >= 100, ...["first", "later"].map((pass) => passes.includes(pass) && median(out[pass]) >= 1000)];
  row.target = slow.some(Boolean) ? "MISSED" : "met";
  return row;
});
console.log(`runs ${runs}, refuse every ${refuse}. Times are median / 95th percentile in ms.`);
console.table(table);
if (json) writeFileSync(json, JSON.stringify({ runs, refuse, table, results }, null, 2));
