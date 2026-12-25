import assert from "node:assert/strict";
import { test } from "node:test";
import {
  amountsForLiquidity,
  breakevenDays,
  dilutedShare,
  edgeReport,
  entrySwap,
  getSqrtRatioAtTick,
  liquidityForDeposit,
  priceFromTick,
  quoteSwap,
  rangeHistory,
  simulatePosition,
  snapPrice,
  snapTick,
} from "../lib/simulator";

const D0 = 18;
const D1 = 8;
const SPACING = 50;

test("TickMath sqrt ratio at tick 0 is 2^96", () => {
  assert.equal(getSqrtRatioAtTick(0), 2n ** 96n);
});

test("prices snap to the pool tick spacing", () => {
  assert.equal(snapTick(123, SPACING), 100);
  assert.equal(snapTick(126, SPACING), 150);
  const snapped = snapPrice(11.24, SPACING, D0, D1);
  assert.equal(Math.abs(snapped.tick % SPACING), 0);
  assert.ok(Math.abs(snapped.price - 11.24) / 11.24 < 0.01);
  assert.equal(snapped.price, priceFromTick(snapped.tick, D0, D1));
});

test("a deposit inside the range splits into both tokens", () => {
  const tick = snapTick(-206050, SPACING);
  const lower = tick - 500;
  const upper = tick + 500;
  const sqrt = getSqrtRatioAtTick(tick);
  const bought = liquidityForDeposit({
    depositUsd: 1000,
    sqrtPriceX96: sqrt,
    tickLower: lower,
    tickUpper: upper,
    decimals0: D0,
    decimals1: D1,
    usd0: 1570,
    usd1: 140,
  });
  assert.ok(bought.liquidity > 0n);
  assert.ok(bought.amount0 > 0);
  assert.ok(bought.amount1 > 0);
  const value = bought.amount0 * 1570 + bought.amount1 * 140;
  assert.ok(Math.abs(value - 1000) / 1000 < 0.02);
});

test("outside the range the deposit is single sided", () => {
  const lower = -206000;
  const upper = -205000;
  const below = amountsForLiquidity(10n ** 18n, getSqrtRatioAtTick(lower - 10), lower, upper, D0, D1);
  const above = amountsForLiquidity(10n ** 18n, getSqrtRatioAtTick(upper + 10), lower, upper, D0, D1);
  assert.ok(below.amount0 > 0);
  assert.equal(below.amount1, 0);
  assert.equal(above.amount0, 0);
  assert.ok(above.amount1 > 0);
});

test("diluted share uses L_you over L_other plus L_you", () => {
  assert.equal(dilutedShare(25n, 75n), 0.25);
  assert.equal(dilutedShare(10n, 0n), 1);
  assert.equal(dilutedShare(0n, 0n), 0);
});

function baseInput(over: Partial<Parameters<typeof simulatePosition>[0]> = {}) {
  const tick = -206050;
  return {
    price: priceFromTick(tick, D0, D1),
    sqrtPriceX96: getSqrtRatioAtTick(tick),
    tick,
    tickSpacing: SPACING,
    feePips: 200,
    unstakedFeePips: 0,
    poolLiquidity: 10n ** 20n,
    stakedLiquidity: 5n ** 1n * 10n ** 19n,
    pMin: priceFromTick(tick - 1000, D0, D1),
    pMax: priceFromTick(tick + 1000, D0, D1),
    depositUsd: 1000,
    decimals0: D0,
    decimals1: D1,
    usd0: 1570,
    usd1: 140,
    volume24hUsd: 1_000_000,
    rewardPerSecond: 0.05,
    rewardUsd: 0.4,
    gasUsd: 0.02,
    candles: [
      { high: priceFromTick(tick + 100, D0, D1), low: priceFromTick(tick - 100, D0, D1), close: priceFromTick(tick, D0, D1) },
      { high: priceFromTick(tick + 2000, D0, D1), low: priceFromTick(tick - 50, D0, D1), close: priceFromTick(tick + 1500, D0, D1) },
    ],
    ...over,
  };
}

test("staked and unstaked APR stay separate and the higher one is recommended", () => {
  const sim = simulatePosition(baseInput());
  assert.ok(sim.unstakedApr !== null && sim.stakedApr !== null);
  assert.notEqual(sim.unstakedDailyUsd, sim.stakedDailyUsd);
  assert.equal(sim.recommended, (sim.stakedApr ?? 0) > (sim.unstakedApr ?? 0) ? "staked" : "unstaked");
  const summed = (sim.unstakedApr ?? 0) + (sim.stakedApr ?? 0);
  assert.notEqual(sim.recommended === "staked" ? sim.stakedApr : sim.unstakedApr, summed);
});

test("zero staked liquidity gives the new position the whole emission share", () => {
  const sim = simulatePosition(baseInput({ stakedLiquidity: 0n }));
  assert.equal(sim.stakeShare, 1);
  assert.ok((sim.stakedDailyUsd ?? 0) > 0);
});

test("a missing gauge leaves staked APR unset", () => {
  const sim = simulatePosition(baseInput({ stakedLiquidity: null, rewardPerSecond: null, rewardUsd: null }));
  assert.equal(sim.stakedApr, null);
  assert.equal(sim.stakeShare, null);
  assert.equal(sim.recommended, "unstaked");
});

test("an out-of-range deposit earns neither fees nor emissions", () => {
  const tick = -206050;
  const sim = simulatePosition(
    baseInput({
      pMin: priceFromTick(tick + 500, D0, D1),
      pMax: priceFromTick(tick + 1500, D0, D1),
    }),
  );
  assert.equal(sim.inRange, false);
  assert.equal(sim.feeShare, 0);
  assert.equal(sim.stakeShare, 0);
  assert.equal(sim.unstakedDailyUsd, 0);
  assert.equal(sim.stakedDailyUsd, 0);
  assert.equal(sim.unstakedApr, 0);
  assert.equal(sim.stakedApr, 0);
});

test("entry outside the range is single-sided and both APRs are 0.00%", () => {
  const tick = -206050;
  const sim = simulatePosition(
    baseInput({
      entryTick: tick + 2000,
      pMin: priceFromTick(tick - 500, D0, D1),
      pMax: priceFromTick(tick + 500, D0, D1),
    }),
  );
  assert.equal(sim.inRange, false);
  assert.equal(sim.amount0, 0);
  assert.ok(sim.amount1 > 0);
  assert.equal(sim.unstakedApr, 0);
  assert.equal(sim.stakedApr, 0);
});

test("IL versus HODL and the edge swap are reported separately", () => {
  const sim = simulatePosition(baseInput());
  assert.ok(sim.lower.ilUsd > 0);
  assert.ok(sim.upper.ilUsd > 0);
  assert.ok(sim.lower.swap.amountIn > 0);
  assert.ok(sim.upper.swap.amountIn > 0);
  assert.ok(sim.lower.swap.feeUsd > 0);
  assert.ok(sim.lower.swap.gasUsd > 0);
  assert.equal(sim.lower.swap.totalUsd, sim.lower.swap.feeUsd + sim.lower.swap.impactUsd + sim.lower.swap.gasUsd);
});

test("breakeven days cover entry, edge swap, and edge IL plus swap", () => {
  const daily = 10;
  assert.equal(breakevenDays(20, daily), 2);
  assert.equal(breakevenDays(5, 0), null);
  const sim = simulatePosition(baseInput());
  const entryDays = breakevenDays(sim.entry.totalUsd, daily);
  const edgeDays = breakevenDays(sim.lower.swap.totalUsd, daily);
  const fullDays = breakevenDays(sim.lower.ilUsd + sim.lower.swap.totalUsd, daily);
  assert.ok(entryDays !== null && edgeDays !== null && fullDays !== null);
  assert.ok(fullDays >= edgeDays);
});

test("historical time in range and edge touches use the loaded candles", () => {
  const history = rangeHistory(
    [
      { high: 12, low: 10, close: 11 },
      { high: 13, low: 11, close: 12.5 },
      { high: 9, low: 8, close: 8.5 },
    ],
    10,
    12,
  );
  assert.equal(history.bars, 3);
  assert.equal(history.inRange, 1);
  assert.ok(Math.abs(history.timeInRangePct - 100 / 3) < 1e-9);
  assert.equal(history.touchLower, 2);
  assert.equal(history.touchUpper, 2);
  assert.equal(history.edgeTouches, 4);
});

test("a larger swap pays more fee and impact", () => {
  const common = {
    tokenIn: 0 as const,
    feePips: 3000,
    liquidity: 10n ** 18n,
    sqrtPriceX96: getSqrtRatioAtTick(0),
    decimals0: 18,
    decimals1: 18,
    usd0: 1,
    usd1: 1,
    gasUsd: 0.01,
  };
  const small = quoteSwap({ ...common, amountIn: 0.01 });
  const large = quoteSwap({ ...common, amountIn: 0.2 });
  assert.ok(large.feeUsd > small.feeUsd);
  assert.ok(large.impactUsd > small.impactUsd);
  const entry = entrySwap({
    amount0: 1,
    amount1: 0,
    usd0: 1,
    usd1: 1,
    feePips: 3000,
    liquidity: 10n ** 20n,
    sqrtPriceX96: getSqrtRatioAtTick(0),
    decimals0: 18,
    decimals1: 18,
    gasUsd: 0.01,
  });
  assert.ok(entry.amountIn > 0);
});

test("edge report at the lower tick is entirely token0", () => {
  const report = edgeReport({
    edge: "min",
    tickLower: -1000,
    tickUpper: 1000,
    liquidity: 10n ** 18n,
    entry0: 1,
    entry1: 1,
    priceNow: 1,
    decimals0: 18,
    decimals1: 18,
    usd0: 1,
    usd1: 1,
    feePips: 500,
    poolLiquidity: 10n ** 20n,
    gasUsd: 0.01,
  });
  assert.equal(report.amount1, 0);
  assert.ok(report.amount0 > 0);
});
