import assert from "node:assert/strict";
import { test } from "node:test";
import { askGecko, Refused } from "../lib/gecko";
import { aggregateCandles, bucketStart, loadOhlcv, REQUIRED_TIMEFRAMES, TIMEFRAMES } from "../lib/ohlcv";
import { offeredTimeframes } from "../lib/verify";
import type { Candle, TimeframeId } from "../lib/types";

const POOL = "0xCe56168C09f4B7FCa30523822C48008705C01156";

test("offered frames include 1h, 4h, 1D, 3D and 1W", () => {
  for (const frame of REQUIRED_TIMEFRAMES) assert.ok(offeredTimeframes().includes(frame), frame);
  const three = TIMEFRAMES["3D"];
  const week = TIMEFRAMES["1W"];
  if (!("from" in three) || !("from" in week)) throw new Error("3D and 1W must roll up from daily candles");
  assert.equal(three.from, "1D");
  assert.equal(week.from, "1D");
});

test("3D and 1W candles are the daily OHLC rolled up, on real bucket times", () => {
  const daily: Candle[] = [];
  const span = 3 * 86_400;
  const start = Math.floor(1_797_000_000 / span) * span;
  for (let i = 0; i < 21; i++) {
    const time = start + i * 86_400;
    daily.push({ time, open: i, high: i + 2, low: i - 1, close: i + 1, volume: 10 });
  }
  const spec3 = TIMEFRAMES["3D"];
  const specW = TIMEFRAMES["1W"];
  if (!("from" in spec3) || !("from" in specW)) throw new Error("rollup");
  const three = aggregateCandles(daily, spec3);
  assert.equal(three[0].time, bucketStart(daily[0].time, spec3));
  assert.equal(three[0].open, daily[0].open);
  assert.equal(three[0].high, Math.max(daily[0].high, daily[1].high, daily[2].high));
  assert.equal(three[0].low, Math.min(daily[0].low, daily[1].low, daily[2].low));
  assert.equal(three[0].close, daily[2].close);
  const week = aggregateCandles(daily, specW);
  for (const candle of week) {
    const monday = new Date(candle.time * 1000).getUTCDay();
    assert.equal(monday, 1);
  }
});

/** GeckoTerminal refuses in bursts from a shared address. A refusal is asked again; a wrong answer still fails. */
async function patient<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof Refused) || attempt === 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

async function geckoTimes(path: string, aggregate: number): Promise<number[]> {
  const url =
    `https://api.geckoterminal.com/api/v2/networks/base/pools/${POOL}/ohlcv/${path}` +
    `?aggregate=${aggregate}&limit=8&currency=token`;
  const res = await patient(() => askGecko(url));
  assert.equal(res.ok, true);
  const body = (await res.json()) as { data: { attributes: { ohlcv_list: number[][] } } };
  return body.data.attributes.ohlcv_list.map((row) => Number(row[0])).sort((a, b) => a - b);
}

test("1h, 4h and 1D candle times match GeckoTerminal", async () => {
  const frames: { id: TimeframeId; path: string; aggregate: number; step: number }[] = [
    { id: "1h", path: "hour", aggregate: 1, step: 3600 },
    { id: "4h", path: "hour", aggregate: 4, step: 4 * 3600 },
    { id: "1D", path: "day", aggregate: 1, step: 86_400 },
  ];
  for (const frame of frames) {
    const [ours, theirs] = await Promise.all([patient(() => loadOhlcv(POOL, frame.id, 8, true)), geckoTimes(frame.path, frame.aggregate)]);
    const times = ours.candles.map((candle) => candle.time);
    for (const time of times) assert.equal(time % frame.step, 0, `${frame.id} ${time}`);
    for (const time of theirs) assert.ok(times.includes(time), `${frame.id} missing GeckoTerminal time ${time}`);
  }
});

test("3D and 1W times are the buckets of GeckoTerminal daily candles", async () => {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const daily = await patient(() => loadOhlcv(POOL, "1D", 40, true));
  for (const id of ["3D", "1W"] as const) {
    const spec = TIMEFRAMES[id];
    if (!("from" in spec)) throw new Error(id);
    const rolled = aggregateCandles(daily.candles, spec);
    const served = await patient(() => loadOhlcv(POOL, id, 40, true));
    const servedTimes = new Set(served.candles.map((candle) => candle.time));
    for (const candle of rolled) assert.ok(servedTimes.has(candle.time), `${id} ${candle.time}`);
  }
});
