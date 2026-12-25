import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { buildOhlcv, loadOhlcv } from "../lib/ohlcv";

const POOL = "0x00000000000000000000000000000000000000Aa";
const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

test("1D built from 1h has the day's open, high, low and close, and leaves out the day that is cut off", async () => {
  const start = 1_797_033_600 + 5 * 3600; // 05:00 UTC, so the first day is not whole
  const rows = Array.from({ length: 1000 }, (_, i) => [start + i * 3600, 100 + i, 103 + i, 98 + i, 101 + i, 1]);
  globalThis.fetch = async () => Response.json({ data: { attributes: { ohlcv_list: [...rows].reverse() } }, meta: {} });
  assert.equal(buildOhlcv(POOL, "1D"), null);
  await loadOhlcv(POOL, "1h");
  const built = buildOhlcv(POOL, "1D");
  assert.equal(built?.builtFrom, "1h");
  const [first] = built!.candles;
  assert.equal(first.time, 1_797_033_600 + 86_400);
  assert.deepEqual([first.open, first.high, first.low, first.close], [119, 145, 117, 143]);
  assert.equal(buildOhlcv(POOL, "15m"), null, "a smaller timeframe cannot be computed from a larger one");
});
