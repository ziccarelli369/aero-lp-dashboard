import assert from "node:assert/strict";
import { test } from "node:test";
import { rangeAxisLabelVisible } from "../lib/axisLabels";
import { fillMissingPrices, recalledTokenUsd, rememberTokenUsd, shouldCacheSimulate, simulatePricesReady } from "../lib/simulateCache";
import { withPositionFixture, POSITION_FIXTURE } from "../lib/positionFixture";
import type { LpPosition } from "../lib/types";

test("a Simulate payload with a missing USD price is not cached", () => {
  assert.equal(shouldCacheSimulate({ usd0: 1500, usd1: 140 }), true);
  assert.equal(shouldCacheSimulate({ usd0: null, usd1: 140 }), false);
  assert.equal(shouldCacheSimulate({ usd0: 1500, usd1: null }), false);
  assert.equal(simulatePricesReady({ usd0: 0, usd1: 140 }), false);
});

test("a refused price read reuses the last complete USD prices", () => {
  const filled = fillMissingPrices(
    { usd0: null, usd1: null, rewardUsd: null },
    { usd0: 1575, usd1: 140.5, rewardUsd: 0.4 },
  );
  assert.equal(filled.usd0, 1575);
  assert.equal(filled.usd1, 140.5);
  assert.equal(filled.rewardUsd, 0.4);
  assert.equal(filled.usedFallback, true);
  assert.equal(shouldCacheSimulate(filled), true);
});

test("a fresh price read keeps its own USD prices", () => {
  const filled = fillMissingPrices(
    { usd0: 1600, usd1: 141, rewardUsd: 0.41 },
    { usd0: 1575, usd1: 140.5, rewardUsd: 0.4 },
  );
  assert.equal(filled.usd0, 1600);
  assert.equal(filled.usedFallback, false);
});

test("already loaded token prices stay available for a later Simulate fallback", () => {
  rememberTokenUsd("0xabc", 12.5);
  assert.equal(recalledTokenUsd("0xABC"), 12.5);
  rememberTokenUsd("0xabc", null);
  assert.equal(recalledTokenUsd("0xabc"), 12.5);
});

test("a missing price still falls back when the live read is zero", () => {
  const filled = fillMissingPrices(
    { usd0: 0, usd1: null, rewardUsd: null },
    { usd0: 1575, usd1: 140.5, rewardUsd: 0.4 },
  );
  assert.equal(filled.usd0, 1575);
  assert.equal(filled.usd1, 140.5);
  assert.equal(shouldCacheSimulate({ usd0: 0, usd1: 140 }), false);
});

test("range lines stay unlabeled on the price axis", () => {
  assert.equal(rangeAxisLabelVisible(), false);
});

test("the position fixture stays out when that NFT is already open", () => {
  const live = [{ id: "base:cl:100001", tokenId: 100001 } as LpPosition];
  assert.deepEqual(withPositionFixture(live, true), live);
  assert.equal(withPositionFixture([], true)[0]?.id, POSITION_FIXTURE.id);
  assert.deepEqual(withPositionFixture(live, false), live);
});
