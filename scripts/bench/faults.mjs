/**
 * Reproduces faults in one or more built checkouts, on recorded replies.
 *
 *   node scripts/bench/faults.mjs [--only name] main=/tmp/main new=.
 *
 * Each case returns what it saw and whether that is right. Cases run side by side, each on its own server.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { launch, serve } from "./server.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--only");
const only = at < 0 ? null : args.splice(at, 2)[1].split(",");
const versions = (args.length ? args : ["current=."]).map((pair) => pair.split("="));

const chart = (page) => page.locator("[data-chart-canvas][data-chart-ready='1']").first().waitFor({ timeout: 30_000 });
const text = (page) => page.evaluate(() => document.body.innerText);
const click = (page, frame) => page.locator(`[data-timeframe="${frame}"]`).first().click();
/** Milliseconds until the page text matches, or null. */
async function says(page, pattern, timeout) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (pattern.test(await text(page))) return Date.now() - start;
    await page.waitForTimeout(50);
  }
  return null;
}

/** A wallet that holds no liquidity position. */
const EMPTY = "0x00000000000000000000000000000000000000AA";
const SAVED = JSON.parse(readFileSync(new URL("../../lib/savedPools.json", import.meta.url), "utf8"));

const cases = {
  /** With no open position, every saved pool must still open with candles. */
  async saved({ page, url }) {
    await page.goto(`${url}?wallet=${EMPTY}`);
    await says(page, /No open Base LP positions/, 40_000);
    const opened = [];
    for (const saved of SAVED) {
      const button = page.locator(`button[data-pool="${saved.pool}"]`);
      if (!(await button.count())) continue;
      await button.click();
      const label = `${saved.token0.symbol}/${saved.token1.symbol}`;
      const drawn = await page
        .waitForFunction((pool) => {
          const canvas = document.querySelector("[data-chart-canvas]");
          return canvas?.dataset.pool === pool && canvas.dataset.chartReady === "1" && Number(canvas.dataset.barCount) > 20;
        }, saved.pool, { timeout: 15_000 })
        .then(() => true, () => false);
      if (drawn) opened.push(label);
    }
    return { ok: opened.length === SAVED.length, saw: `${opened.length} of ${SAVED.length} saved pools open` };
  },

  /** GeckoTerminal refuses everything: the page must say so, and recover by itself. */
  async refused({ page, server, url }) {
    await page.goto(url);
    await chart(page);
    writeFileSync(server.fail, "gecko");
    await click(page, "1m");
    const told = await says(page, /GeckoTerminal (is refusing|responded 429)/, 25_000);
    writeFileSync(server.fail, "");
    const start = Date.now();
    const back = await page
      .waitForFunction(() => {
        const canvas = document.querySelector("[data-chart-canvas]");
        return canvas?.dataset.chartReady === "1" && (canvas.dataset.frame ?? "1m") === "1m";
      }, null, { timeout: 20_000 })
      .then(() => Date.now() - start, () => null);
    return { ok: told !== null && told < 3000 && back !== null, saw: `told after ${told} ms, recovered after ${back} ms` };
  },
};

/** A chain read that partly fails must not look like a wallet without positions. */
cases.partial = async ({ page, server, url }) => {
  writeFileSync(server.fail, "batch");
  await page.goto(url);
  const after = await says(page, /No open Base LP positions|could not read/i, 40_000);
  const none = /No open Base LP positions/.test(await text(page));
  return { ok: after !== null && !none, saw: `${none ? 'claims "No open Base LP positions"' : after === null ? "says nothing" : "names the failure"} after ${after} ms` };
};

/** Refused USD prices must not hold back the positions, nor be passed off as a value. */
cases.prices = async ({ page, server, url }) => {
  writeFileSync(server.fail, "prices");
  await page.goto(url);
  const shown = await page.locator("[data-position]").first().waitFor({ timeout: 40_000 }).then(() => Date.now());
  const opened = await page.evaluate(() => performance.timeOrigin);
  const named = /no USD value|prices/i.test(await text(page));
  return { ok: shown - opened < 6000 && named, saw: `position shown after ${Math.round(shown - opened)} ms, missing value ${named ? "explained" : "not explained"}` };
};

/** Opening the page again after the app was restarted. */
cases.reopen = async ({ page, server, url, restart }) => {
  await page.goto(url);
  await chart(page);
  server.child.kill("SIGTERM");
  await restart();
  await page.goto(url, { waitUntil: "commit" });
  await chart(page);
  const ms = Math.round(await page.evaluate(() => performance.now()));
  return { ok: ms < 1500, saw: `first chart ${ms} ms after opening` };
};

/** Candles that stopped updating must show their own age, not the age of the position read. */
cases.age = async ({ page, server, url }) => {
  await page.goto(`${url}?refresh=1000`);
  await chart(page);
  writeFileSync(server.fail, "gecko");
  writeFileSync(server.clock, "61000");
  await page.waitForTimeout(16_000);
  const age = (await text(page)).match(/candles (?:read )?(\d+) ?s ago/i);
  return { ok: Boolean(age) && Number(age[1]) >= 14, saw: `candles 16 s old are called "${age ? age[0] : "nothing"}"` };
};

/** Work the page does while nobody touches it. */
cases.idle = async ({ page, url }) => {
  await page.goto(url);
  await chart(page);
  await page.waitForTimeout(4000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const busy = async () => (await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration").value * 1000;
  const before = await busy();
  await page.waitForTimeout(10_000);
  const ms = (await busy()) - before;
  return { ok: ms < 60, saw: `${Math.round(ms)} ms of work in 10 idle seconds` };
};

/** WETH/ANT was last traded on 18 December in the recorded replies. Its chart must not look current. */
cases.quiet = async ({ page, url }) => {
  await page.goto(`${url}?pool=0x1dA92a8f2CCE33354770E6cb68147ce74B7d2D15`);
  await chart(page);
  const said = (await text(page)).match(/no trade since[^.]*/i);
  return { ok: Boolean(said), saw: said ? said[0] : "nothing said about the old last candle" };
};

/** A saved pool shows its price on chain, on both chains and for both pool kinds. */
cases.chainprice = async ({ page, url }) => {
  const seen = [];
  for (const pool of ["0xF634058dC94e6BF8e828E27621320C423bC8B18E", "0xf6C259eB2aC81E4269Eb6159e921faebCaF0F4f0", "0xee141c6878256984D5b8f88c4B70aA3D29226D50"]) {
    await page.goto(`${url}?pool=${pool}`);
    await chart(page);
    const price = await page.locator("[data-chain-price]").waitFor({ timeout: 8000 }).then(() => page.locator("[data-chain-price]").innerText(), () => null);
    if (price) seen.push(price);
  }
  return { ok: seen.length === 3, saw: `${seen.length} of 3. ${seen[0] ?? ""}` };
};

/** On a phone the chart must start on the first screen, and the selected pool must be in view. */
cases.phone = async ({ page, url }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${url}?pool=0x05aFb8E895e77Ce70F79056137eA606b05BF5abD`);
  await chart(page);
  await page.locator("[data-position]").first().waitFor({ timeout: 20_000 }).catch(() => undefined);
  const seen = await page.evaluate(() => {
    const chosen = document.querySelector('[data-pool][aria-pressed="true"]').getBoundingClientRect();
    return {
      top: Math.round(document.querySelector("[data-chart-canvas]").getBoundingClientRect().top + window.scrollY),
      inView: chosen.left >= 0 && chosen.right <= window.innerWidth,
      wide: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  return { ok: seen.top < 600 && seen.inView && !seen.wide, saw: `chart starts at ${seen.top} px, selected pool ${seen.inView ? "in view" : "out of view"}${seen.wide ? ", page scrolls sideways" : ""}` };
};

/** From one saved pool to the next with a mouse: the pointer rests 150 ms on the button, then clicks. */
cases.pools = async ({ page, server, url }) => {
  await page.goto(`${url}?pool=${SAVED[0].pool}`);
  await chart(page);
  await page.waitForTimeout(3000);
  const before = server.calls().filter((line) => line.includes("gecko")).length;
  const times = [];
  for (const saved of SAVED.slice(1, 12)) {
    await page.locator(`button[data-pool="${saved.pool}"]`).hover();
    await page.waitForTimeout(150);
    times.push(
      await page.evaluate((pool) => new Promise((resolve) => {
        const start = performance.now();
        document.querySelector(`[data-pool="${pool}"]`).click();
        const look = () => {
          const canvas = document.querySelector("[data-chart-canvas]");
          if (canvas?.dataset.pool === pool && canvas.dataset.chartReady === "1") return resolve(performance.now() - start);
          requestAnimationFrame(look);
        };
        look();
      }), saved.pool),
    );
    await page.waitForTimeout(100);
  }
  times.sort((a, b) => a - b);
  const calls = server.calls().filter((line) => line.includes("gecko")).length - before;
  return { ok: times[5] < 1000, saw: `median ${Math.round(times[5])} ms, slowest ${Math.round(times[10])} ms, ${calls} GeckoTerminal calls for 11 pools` };
};

/** Moving the pointer across the pool list, without a click, must not spend GeckoTerminal calls. */
cases.sweep = async ({ page, server, url }) => {
  await page.goto(`${url}?pool=${SAVED[0].pool}`);
  await chart(page);
  await page.waitForTimeout(3000);
  const count = () => server.calls().filter((line) => line.includes("gecko")).length;
  const before = count();
  for (const saved of SAVED) {
    await page.locator(`button[data-pool="${saved.pool}"]`).hover();
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(1000);
  return { ok: count() - before < 3, saw: `${count() - before} GeckoTerminal calls` };
};

/** A page in a background tab must not keep reading, and must catch up when it is looked at. */
cases.hidden = async ({ page, url }) => {
  let calls = 0;
  page.on("request", (request) => (calls += request.url().includes("/api/") ? 1 : 0));
  await page.goto(`${url}?refresh=1000`);
  await chart(page);
  await page.waitForTimeout(3000);
  const show = (state) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { value, configurable: true });
      Object.defineProperty(document, "hidden", { value: value === "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  await show("hidden");
  await page.waitForTimeout(1500);
  const from = calls;
  await page.waitForTimeout(8000);
  const hidden = calls - from;
  const back = calls;
  await show("visible");
  await page.waitForTimeout(700);
  return { ok: hidden === 0 && calls > back, saw: `${hidden} reads in 8 hidden refreshes, ${calls > back ? "reads" : "does not read"} when shown again` };
};

/** A reload keeps the pool. It must keep the timeframe too. */
cases.reload = async ({ page, url }) => {
  await page.goto(`${url}?pool=${SAVED[1].pool}`);
  await chart(page);
  await click(page, "4h");
  await page.waitForTimeout(800);
  await page.reload();
  await chart(page);
  const frame = await page.locator("[data-timeframe].on").first().innerText();
  return { ok: frame === "4h", saw: `4h was open, after a reload ${frame}` };
};

/** Reading through the saved pools at a normal pace, then a long refusal, within GeckoTerminal's 30 calls a minute. */
cases.budget = async ({ page, server, url }) => {
  const count = () => server.calls().filter((line) => line.includes("gecko")).length;
  await page.goto(url);
  for (const saved of SAVED.slice(0, 8)) {
    await page.locator(`button[data-pool="${saved.pool}"]`).click();
    await page.waitForTimeout(4000);
  }
  const browsing = count();
  writeFileSync(server.fail, "gecko");
  await page.locator(`button[data-pool="${SAVED[9].pool}"]`).click();
  await page.waitForTimeout(30_000);
  const refused = count() - browsing;
  return { ok: browsing <= 30 && refused <= 24, saw: `${browsing} calls for 8 pools in 35 s, then ${refused} in 30 s of refusal` };
};

/** A pool without 1m candles must not keep showing the 1h chart as 1m. */
cases.empty = async ({ page, url }) => {
  await page.route(/api\/ohlcv.*timeframe=1m/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), candles: [] } });
  });
  await page.goto(url);
  await chart(page);
  await click(page, "1m");
  await page.waitForTimeout(1500);
  const frame = await page.evaluate(() => document.querySelector("[data-chart-canvas]")?.dataset.frame ?? null);
  const said = /no 1m candles|Still showing 1h/.test(await text(page));
  return { ok: said, saw: `1m has no candles: ${frame ? `${frame} chart on screen` : "no chart"}, ${said ? "explained" : "not explained"}` };
};

/** Single chain reads fail for a while: no wrong price, value or entry may appear, then or later. */
const wrong = (service) => async ({ server, url }) => {
  const read = () => fetch(`${url}api/positions?fresh=1`).then((res) => res.json());
  writeFileSync(server.fail, service);
  const during = await read();
  writeFileSync(server.fail, "");
  writeFileSync(server.clock, "61000");
  const after = await read();
  const show = (body) => (body.positions?.[0] ? `price ${body.positions[0].price.toPrecision(5)}, entry ${body.positions[0].entry?.toPrecision(6) ?? "none"}` : `no position, incomplete ${body.incomplete}`);
  const right = (position) => Math.abs(position.price - 11.1) < 0.2 && (position.entry === null || Math.abs(position.entry - 10.9524) < 0.001);
  const ok = (during.positions?.every(right) ?? true) && (during.positions?.length > 0 || during.incomplete) && after.positions?.length === 1 && after.positions.every(right) && after.positions[0].entry !== null;
  return { ok, saw: `during: ${show(during)}; after: ${show(after)}` };
};
cases.decimals = wrong("decimals");
cases.entry = wrong("owner");

/** Load older bars on 1h, visit 4h, come back: the chart must still be full of candles. */
cases.history = async ({ page, url }) => {
  await page.goto(url);
  await chart(page);
  const box = await page.locator("[data-chart-canvas]").boundingBox();
  const bars = () => page.evaluate(() => ({ ...document.querySelector("[data-chart-canvas]").dataset }));
  for (let i = 0; i < 30 && Number((await bars()).barCount) < 1000; i++) {
    await page.mouse.move(box.x + 200, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 1000, box.y + 200, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);
  }
  const loaded = Number((await bars()).barCount);
  await click(page, "4h");
  await page.waitForTimeout(700);
  await click(page, "1h");
  await page.waitForTimeout(1500);
  const end = await bars();
  const filled = Math.min(Number(end.logicalTo), Number(end.barCount)) - Math.max(0, Number(end.logicalFrom));
  return { ok: loaded === 1000 && filled > 100, saw: `${loaded} bars loaded, ${Math.max(0, Math.round(filled))} candles in view after coming back` };
};

/** Pressing Load with the wallet that is already open must bring its positions back. */
cases.load = async ({ page, url }) => {
  await page.goto(url);
  await page.locator("[data-position]").first().waitFor({ timeout: 20_000 });
  await page.locator('button[type="submit"]').click();
  await page.waitForTimeout(300);
  const back = await page.locator("[data-position]").first().waitFor({ timeout: 12_000 }).then(() => true, () => false);
  return { ok: back, saw: back ? "positions are back" : "still empty after 12 s" };
};

/** A reply that is not JSON must read as a failed read, not as parser text. */
cases.garbled = async ({ page, url }) => {
  await page.route(/api\//, (route) => route.fulfill({ status: 502, contentType: "text/html", body: "<html>bad</html>" }));
  await page.goto(url);
  const said = await says(page, /did not answer|not valid JSON/, 10_000);
  const parser = /not valid JSON/.test(await text(page));
  return { ok: said !== null && !parser, saw: parser ? "shows parser text" : said === null ? "says nothing" : "says that the server did not answer" };
};

/** 1h is on screen and GeckoTerminal refuses everything else: 4h, 1D, 3D and 1W are only a calculation. */
cases.build = async ({ page, server, url }) => {
  await page.route(/ahead=1/, (route) => route.abort());
  await page.goto(url);
  await chart(page);
  writeFileSync(server.fail, "gecko");
  const seen = [];
  for (const frame of ["4h", "1D", "3D", "1W"]) {
    const start = Date.now();
    await click(page, frame);
    const drawn = await page
      .waitForFunction((id) => document.querySelector(`[data-timeframe="${id}"]`)?.classList.contains("on") && document.querySelector("[data-chart-canvas]")?.dataset.frame === id, frame, { timeout: 4000, polling: "raf" })
      .then(() => true, () => false);
    seen.push(`${frame} ${drawn ? `${Date.now() - start} ms` : "not drawn"}`);
  }
  return { ok: !seen.some((line) => line.includes("not")), saw: seen.join(", ") };
};

const browser = await launch();
const jobs = [];
let port = 7700 + Math.floor(Math.random() * 1500);
for (const [name, run] of Object.entries(cases)) {
  if (only && !only.includes(name)) continue;
  for (const [version, dir] of versions) {
    port += 1;
    jobs.push({ name, version, run, dir, port });
  }
}
const rows = [];
const worker = async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    let server = await serve(path.resolve(job.dir), job.port, job.run.env);
    const restart = async () => {
      server = await serve(path.resolve(job.dir), job.port, job.run.env);
    };
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    let result;
    try {
      result = await job.run({ page, server, url: `http://127.0.0.1:${job.port}/`, restart });
    } catch (error) {
      result = { ok: false, saw: error.message.split("\n")[0] };
    } finally {
      await page.close();
      server.child.kill("SIGTERM");
    }
    rows.push({ case: job.name, version: job.version, ok: result.ok, saw: result.saw });
  }
};
await Promise.all([worker(), worker(), worker()]);
await browser.close();
rows.sort((a, b) => a.case.localeCompare(b.case));
for (const row of rows) console.log(`${row.ok ? "pass" : "FAIL"}  ${row.case.padEnd(18)} ${row.version.padEnd(6)} ${row.saw}`);
