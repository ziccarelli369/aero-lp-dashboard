/**
 * Compares what the app shows with sources it does not control, on recorded replies:
 *   candles  /api/ohlcv against GeckoTerminal's raw reply, for all 8 timeframes (3D and 1W against a separate rollup)
 *
 *   node scripts/bench/truth.mjs [checkout]
 */
import path from "node:path";
import { launch, serve } from "./server.mjs";

const dir = path.resolve(process.argv[2] ?? ".");
const POOLS = [
  { chain: "base", pool: "0xCe56168C09f4B7FCa30523822C48008705C01156" },
  { chain: "base", pool: "0xf6C259eB2aC81E4269Eb6159e921faebCaF0F4f0" },
  { chain: "robinhood", pool: "0xee141c6878256984D5b8f88c4B70aA3D29226D50" },
];
const FRAMES = { "1m": ["minute", 1], "5m": ["minute", 5], "15m": ["minute", 15], "1h": ["hour", 1], "4h": ["hour", 4], "1D": ["day", 1], "3D": ["day", 1, 3], "1W": ["day", 1, 7] };
const DAY = 86_400;

/** Written apart from lib/ohlcv.ts on purpose. 1970-01-05 was a Monday. */
function rollup(rows, days) {
  const shift = days === 7 ? 4 * DAY : 0;
  const out = [];
  for (const [time, open, high, low, close] of rows) {
    const start = time - ((time - shift) % (days * DAY));
    const last = out.at(-1);
    if (last?.[0] === start) out.splice(-1, 1, [start, last[1], Math.max(last[2], high), Math.min(last[3], low), close]);
    else out.push([start, open, high, low, close]);
  }
  return out;
}

process.env.GECKO_MS = "0";
await import("./replay.mjs");
const port = 9300 + Math.floor(Math.random() * 500);
const server = await serve(dir, port);
const browser = await launch();
let bad = 0;
const say = (ok, line) => {
  if (!ok) bad += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${line}`);
};
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  for (const { chain, pool } of POOLS) {
    await page.goto(`http://127.0.0.1:${port}/?pool=${pool}`);
    for (const [frame, [unit, aggregate, days]] of Object.entries(FRAMES)) {
      const raw = await fetch(`https://api.geckoterminal.com/api/v2/networks/${chain}/pools/${pool}/ohlcv/${unit}?aggregate=${aggregate}&limit=1000&currency=token`).then((res) => res.json());
      let rows = raw.data.attributes.ohlcv_list.map((row) => row.map(Number)).reverse();
      if (days) rows = rollup(rows, days);
      const served = await fetch(`http://127.0.0.1:${port}/api/ohlcv?chain=${chain}&pool=${pool}&timeframe=${frame}&limit=500`).then((res) => res.json());
      const expected = rows.slice(-500);
      const same = served.candles.length === expected.length && served.candles.every((bar, i) => [bar.time, bar.open, bar.high, bar.low, bar.close].every((value, j) => value === expected[i][j]));

      await page.locator(`[data-timeframe="${frame}"]`).click();
      await page.waitForFunction((id) => {
        const canvas = document.querySelector("[data-chart-canvas]");
        return canvas?.dataset.frame === id && canvas.dataset.partial !== "1";
      }, frame);
      await page.waitForTimeout(250);
      say(same, `${chain.padEnd(9)} ${pool.slice(0, 8)} ${frame.padEnd(3)} ${expected.length} candles ${same ? "equal" : "DIFFER"}`);
    }
  }
} finally {
  await browser.close();
  server.child.kill("SIGTERM");
}
process.exitCode = bad ? 1 : 0;
