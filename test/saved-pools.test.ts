import assert from "node:assert/strict";
import { test } from "node:test";
import { candlesPerToken0 } from "../lib/align";
import { SAVED_POOLS } from "../lib/saved";
import type { OhlcvResponse } from "../lib/types";

test("saved pools are complete and listed once", () => {
  const address = /^0x[a-fA-F0-9]{40}$/;
  for (const saved of SAVED_POOLS) {
    for (const value of [saved.pool, saved.token0.address, saved.token1.address]) assert.match(value, address);
    assert.ok(BigInt(saved.token0.address) < BigInt(saved.token1.address), `${saved.pool}: token0 sorts first in a pool`);
  }
  assert.equal(new Set(SAVED_POOLS.map((saved) => saved.pool.toLowerCase())).size, SAVED_POOLS.length);
});

test("candles priced in the other token are turned over, high and low included", () => {
  const candle = { time: 1, open: 2, high: 4, low: 1, close: 2.5, volume: 7 };
  const frame = { baseToken: "0xBB", candles: [candle] } as unknown as OhlcvResponse;
  assert.deepEqual(candlesPerToken0(frame, "0xbb"), [candle]);
  assert.deepEqual(candlesPerToken0(frame, "0xaa"), [{ time: 1, open: 0.5, high: 1, low: 0.25, close: 0.4, volume: 7 }]);
});
