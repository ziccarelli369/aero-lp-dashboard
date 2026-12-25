/**
 * Pair inversion is a display transform over canonical token1-per-token0 prices.
 * Canonical ticks, token amounts, USD values, and APRs stay unchanged.
 * Toggling invert twice returns the original numbers because the uninverted
 * path never takes a reciprocal.
 */
import type { Candle } from "./types";

export function invertPrice(price: number): number {
  return 1 / price;
}

/** Display price. Uninverted values are returned as-is, with no float rewrite. */
export function displayPrice(price: number, inverted: boolean): number {
  return inverted ? invertPrice(price) : price;
}

/** Canonical token1-per-token0 price for a price the user sees. */
export function canonicalPrice(price: number, inverted: boolean): number {
  return inverted ? invertPrice(price) : price;
}

export function invertCandle(candle: Candle): Candle {
  return {
    time: candle.time,
    open: invertPrice(candle.open),
    high: invertPrice(candle.low),
    low: invertPrice(candle.high),
    close: invertPrice(candle.close),
    volume: candle.volume,
  };
}

export function displayCandles(candles: Candle[], inverted: boolean): Candle[] {
  return inverted ? candles.map(invertCandle) : candles;
}

export function displayRange(
  lower: number | null,
  upper: number | null,
  entry: number | null,
  inverted: boolean,
): { lower: number | null; upper: number | null; entry: number | null } {
  if (!inverted) return { lower, upper, entry };
  return {
    lower: upper === null ? null : invertPrice(upper),
    upper: lower === null ? null : invertPrice(lower),
    entry: entry === null ? null : invertPrice(entry),
  };
}

export function displayPairLabel(symbol0: string, symbol1: string, inverted: boolean): string {
  return inverted ? `${symbol1}/${symbol0}` : `${symbol0}/${symbol1}`;
}

export function displayPriceUnit(symbol0: string, symbol1: string, inverted: boolean): string {
  return inverted ? `${symbol0} per ${symbol1}` : `${symbol1} per ${symbol0}`;
}

/** Visual top of the range is canonical max, or canonical min after inversion. */
export function visualBound(handle: "min" | "max", inverted: boolean): "lower" | "upper" {
  if (!inverted) return handle === "min" ? "lower" : "upper";
  return handle === "min" ? "upper" : "lower";
}
