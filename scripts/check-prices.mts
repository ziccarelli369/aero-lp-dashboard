/**
 * Compares the last candle of every saved pool with the pool's own price on its chain, live.
 * Tolerance, set before the first run: 0.5%. It also checks that both name the same tokens.
 *
 *   npx tsx scripts/check-prices.mts
 */
import { candlesPerToken0 } from "../lib/align.ts";
import { Refused } from "../lib/gecko.ts";
import { loadOhlcv } from "../lib/ohlcv.ts";
import { poolPrice } from "../lib/poolPrice.ts";
import { SAVED_POOLS } from "../lib/saved.ts";

const TOLERANCE = 0.005;
let bad = 0;
for (const saved of SAVED_POOLS) {
  const label = `${saved.chain} ${saved.token0.symbol}/${saved.token1.symbol}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const frame = await loadOhlcv(saved.pool, "1m", 1000, true, saved.chain);
      const chain = await poolPrice(saved);
      const candle = candlesPerToken0(frame, saved.token0.address).at(-1)!.close;
      const known = [saved.token0.address, saved.token1.address].some((address) => address.toLowerCase() === frame.baseToken?.toLowerCase());
      const gap = candle / chain - 1;
      const ok = known && Math.abs(gap) <= TOLERANCE;
      if (!ok) bad += 1;
      console.log(`${ok ? "pass" : "FAIL"}  ${label.padEnd(24)} candle ${candle.toPrecision(7)}  chain ${chain.toPrecision(7)}  gap ${(gap * 100).toFixed(3)}%`);
      break;
    } catch (error) {
      if (!(error instanceof Refused) || attempt > 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}
process.exitCode = bad ? 1 : 0;
