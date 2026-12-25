import type { Candle, OhlcvResponse } from "./types";

/** Put GeckoTerminal candles on the same scale as the pool price (token1 per token0). */
export function alignCandles(candles: Candle[], unitPrice: number | null): Candle[] {
  const last = candles.at(-1)?.close;
  if (!last || !unitPrice || unitPrice <= 0 || last <= 0) return candles;
  const direct = Math.abs(last / unitPrice - 1);
  const flipped = Math.abs(1 / last / unitPrice - 1);
  if (flipped >= direct) return candles;
  return candles.map(reciprocal);
}

/** Same scale, for a pool without a position: the tokens decide, no price needed. */
export function candlesPerToken0(frame: OhlcvResponse, token0: string): Candle[] {
  return frame.baseToken && frame.baseToken.toLowerCase() !== token0.toLowerCase() ? frame.candles.map(reciprocal) : frame.candles;
}

function reciprocal(bar: Candle): Candle {
  return { time: bar.time, open: 1 / bar.open, high: 1 / bar.low, low: 1 / bar.high, close: 1 / bar.close, volume: bar.volume };
}
