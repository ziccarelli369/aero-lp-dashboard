import assert from "node:assert/strict";
import { test } from "node:test";
import { displayCandles, displayPrice, displayRange, invertCandle } from "../lib/pairView";
import {
  coinSplit,
  dragBound,
  moveEntry,
  normalizeRange,
  rangePrices,
  symmetrizeAroundEntry,
} from "../lib/simRange";
import { MAX_TICK, MIN_TICK, priceFromTick, snapTick } from "../lib/simulator";
import type { Candle } from "../lib/types";

const D0 = 18;
const D1 = 8;
const SPACING = 50;
const USD0 = 1570;
const USD1 = 140;

test("ticks snap to the pool spacing and stay inside TickMath bounds", () => {
  assert.equal(snapTick(123, SPACING), 100);
  assert.equal(snapTick(126, SPACING), 150);
  assert.equal(Math.abs(snapTick(MIN_TICK - 80, SPACING) % SPACING), 0);
  assert.ok(snapTick(MIN_TICK - 80, SPACING) >= MIN_TICK);
  assert.ok(snapTick(MAX_TICK + 80, SPACING) <= MAX_TICK);
  const tight = normalizeRange({ tickLower: 12, tickUpper: 18, entryTick: 15, tickSpacing: SPACING });
  assert.equal(tight.tickLower % SPACING, 0);
  assert.equal(tight.tickUpper % SPACING, 0);
  assert.ok(tight.tickUpper - tight.tickLower >= SPACING);
});

test("dragging a bound cannot cross the other bound", () => {
  const range = normalizeRange({ tickLower: -1000, tickUpper: -500, entryTick: -750, tickSpacing: SPACING });
  const crossed = dragBound(range, "lower", -400);
  assert.equal(crossed.tickLower, range.tickUpper - SPACING);
  assert.ok(crossed.tickLower < crossed.tickUpper);
});

test("locking entry shifts both bounds by the same ticks and keeps the coin split", () => {
  const range = normalizeRange({ tickLower: -206500, tickUpper: -205500, entryTick: -206000, tickSpacing: SPACING });
  const usd1 = USD1;
  const usd0 = priceFromTick(range.entryTick, D0, D1) * usd1;
  const before = coinSplit({ ...range, decimals0: D0, decimals1: D1, usd0, usd1 });
  const moved = moveEntry(range, range.entryTick + 200, true);
  assert.equal(moved.tickLower, range.tickLower + 200);
  assert.equal(moved.tickUpper, range.tickUpper + 200);
  assert.equal(moved.entryTick, range.entryTick + 200);
  assert.equal(moved.tickUpper - moved.tickLower, range.tickUpper - range.tickLower);
  const movedUsd0 = priceFromTick(moved.entryTick, D0, D1) * usd1;
  const after = coinSplit({ ...moved, decimals0: D0, decimals1: D1, usd0: movedUsd0, usd1 });
  assert.ok(Math.abs(after.pct0 - before.pct0) < 1e-4);
  assert.ok(Math.abs(after.pct1 - before.pct1) < 1e-4);
});

test("unlocking entry leaves the bounds and changes the coin split", () => {
  const range = normalizeRange({ tickLower: -206500, tickUpper: -205500, entryTick: -206000, tickSpacing: SPACING });
  const before = coinSplit({ ...range, decimals0: D0, decimals1: D1, usd0: USD0, usd1: USD1 });
  const moved = moveEntry(range, range.entryTick + 200, false);
  assert.equal(moved.tickLower, range.tickLower);
  assert.equal(moved.tickUpper, range.tickUpper);
  assert.equal(moved.entryTick, range.entryTick + 200);
  const after = coinSplit({ ...moved, decimals0: D0, decimals1: D1, usd0: USD0, usd1: USD1 });
  assert.ok(Math.abs(after.pct0 - before.pct0) > 0.01);
});

test("coin split is two-sided inside the range and single-sided outside", () => {
  const inside = coinSplit({
    entryTick: 0,
    tickLower: -500,
    tickUpper: 500,
    decimals0: 18,
    decimals1: 18,
    usd0: 1,
    usd1: 1,
  });
  assert.ok(inside.pct0 > 0 && inside.pct0 < 100);
  assert.ok(Math.abs(inside.pct0 + inside.pct1 - 100) < 1e-9);
  const below = coinSplit({
    entryTick: -600,
    tickLower: -500,
    tickUpper: 500,
    decimals0: 18,
    decimals1: 18,
    usd0: 1,
    usd1: 1,
  });
  assert.equal(below.pct0, 100);
  assert.equal(below.pct1, 0);
  const above = coinSplit({
    entryTick: 600,
    tickLower: -500,
    tickUpper: 500,
    decimals0: 18,
    decimals1: 18,
    usd0: 1,
    usd1: 1,
  });
  assert.equal(above.pct0, 0);
  assert.equal(above.pct1, 100);
});

test("50/50 centers the current width on entry", () => {
  const range = normalizeRange({ tickLower: -2000, tickUpper: -1000, entryTick: -1200, tickSpacing: SPACING });
  const centered = symmetrizeAroundEntry(range);
  assert.equal(centered.tickUpper - centered.tickLower, range.tickUpper - range.tickLower);
  assert.equal(centered.entryTick, range.entryTick);
  assert.ok(Math.abs((centered.tickLower + centered.tickUpper) / 2 - centered.entryTick) <= SPACING);
});

test("pair inversion round-trips candles and range prices with no drift", () => {
  const candle: Candle = { time: 1, open: 11.2, high: 12.5, low: 10.4, close: 11.8, volume: 9 };
  const once = invertCandle(candle);
  assert.equal(once.high, 1 / candle.low);
  assert.equal(once.low, 1 / candle.high);
  assert.equal(once.open, 1 / candle.open);
  assert.equal(once.close, 1 / candle.close);
  const restored = displayCandles([candle], false);
  assert.deepEqual(restored, [candle]);
  assert.equal(displayCandles([candle], true)[0].close, 1 / candle.close);
  const prices = rangePrices(
    { tickLower: -206500, tickUpper: -205500, entryTick: -206000, tickSpacing: SPACING },
    D0,
    D1,
  );
  const shown = displayRange(prices.pMin, prices.pMax, prices.entry, true);
  assert.equal(shown.lower, 1 / prices.pMax);
  assert.equal(shown.upper, 1 / prices.pMin);
  assert.equal(shown.entry, 1 / prices.entry);
  const back = displayRange(prices.pMin, prices.pMax, prices.entry, false);
  assert.equal(back.lower, prices.pMin);
  assert.equal(back.upper, prices.pMax);
  assert.equal(back.entry, prices.entry);
  assert.equal(displayPrice(prices.entry, false), prices.entry);
  assert.equal(priceFromTick(-206000, D0, D1), prices.entry);
});
