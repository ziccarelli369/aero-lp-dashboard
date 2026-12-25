/**
 * Canonical Simulate range. Ticks are the pool's token1-per-token0 ticks.
 * Pair inversion never writes this state.
 */
import {
  MAX_TICK,
  MIN_TICK,
  amountsForLiquidity,
  getSqrtRatioAtTick,
  priceFromTick,
  snapTick,
  tickFromPrice,
} from "./simulator";

export type CanonicalRange = {
  tickLower: number;
  tickUpper: number;
  entryTick: number;
  tickSpacing: number;
};

export type CoinSplit = {
  pct0: number;
  pct1: number;
  amount0: number;
  amount1: number;
};

function usableTick(tick: number, spacing: number): number {
  return snapTick(tick, spacing);
}

function minUsable(spacing: number): number {
  return Math.ceil(MIN_TICK / spacing) * spacing;
}

function maxUsable(spacing: number): number {
  return Math.floor(MAX_TICK / spacing) * spacing;
}

/** Snap both bounds onto the pool spacing and keep them at least one spacing apart. */
export function normalizeRange(range: CanonicalRange): CanonicalRange {
  const spacing = range.tickSpacing;
  let tickLower = usableTick(range.tickLower, spacing);
  let tickUpper = usableTick(range.tickUpper, spacing);
  const entryTick = usableTick(range.entryTick, spacing);
  if (tickLower > tickUpper) {
    const swap = tickLower;
    tickLower = tickUpper;
    tickUpper = swap;
  }
  if (tickUpper - tickLower < spacing) {
    const max = maxUsable(spacing);
    const min = minUsable(spacing);
    if (tickLower + spacing <= max) tickUpper = tickLower + spacing;
    else {
      tickUpper = max;
      tickLower = Math.max(min, tickUpper - spacing);
    }
  }
  return { tickLower, tickUpper, entryTick, tickSpacing: spacing };
}

export function rangeFromPrices(
  pMin: number,
  pMax: number,
  entryPrice: number,
  tickSpacing: number,
  decimals0: number,
  decimals1: number,
): CanonicalRange {
  return normalizeRange({
    tickLower: tickFromPrice(Math.min(pMin, pMax), decimals0, decimals1),
    tickUpper: tickFromPrice(Math.max(pMin, pMax), decimals0, decimals1),
    entryTick: tickFromPrice(entryPrice, decimals0, decimals1),
    tickSpacing,
  });
}

export function rangePrices(range: CanonicalRange, decimals0: number, decimals1: number) {
  return {
    pMin: priceFromTick(range.tickLower, decimals0, decimals1),
    pMax: priceFromTick(range.tickUpper, decimals0, decimals1),
    entry: priceFromTick(range.entryTick, decimals0, decimals1),
  };
}

/** Price gap from this tick to the next usable tick. */
export function priceStep(tick: number, spacing: number, decimals0: number, decimals1: number): number {
  const next = Math.min(maxUsable(spacing), tick + spacing);
  return Math.abs(priceFromTick(next, decimals0, decimals1) - priceFromTick(tick, decimals0, decimals1));
}

export function dragBound(range: CanonicalRange, bound: "lower" | "upper", tick: number): CanonicalRange {
  const spacing = range.tickSpacing;
  const snapped = usableTick(tick, spacing);
  if (bound === "lower") {
    const tickLower = Math.min(snapped, range.tickUpper - spacing);
    return normalizeRange({ ...range, tickLower });
  }
  const tickUpper = Math.max(snapped, range.tickLower + spacing);
  return normalizeRange({ ...range, tickUpper });
}

/**
 * Move entry. With lock on, lower and upper shift by the same tick delta,
 * so the tick width and the coin split stay put. With lock off, only entry moves.
 */
export function moveEntry(range: CanonicalRange, tick: number, lock: boolean): CanonicalRange {
  const next = usableTick(tick, range.tickSpacing);
  if (!lock) return normalizeRange({ ...range, entryTick: next });
  const delta = next - range.entryTick;
  const min = minUsable(range.tickSpacing);
  const max = maxUsable(range.tickSpacing);
  let tickLower = range.tickLower + delta;
  let tickUpper = range.tickUpper + delta;
  if (tickLower < min) {
    const shift = min - tickLower;
    tickLower += shift;
    tickUpper += shift;
  }
  if (tickUpper > max) {
    const shift = tickUpper - max;
    tickLower -= shift;
    tickUpper -= shift;
  }
  return normalizeRange({ ...range, tickLower, tickUpper, entryTick: next });
}

export function resetEntryToSpot(range: CanonicalRange, spotTick: number, lock: boolean): CanonicalRange {
  return moveEntry(range, spotTick, lock);
}

/** Center the current tick width on entry. */
export function symmetrizeAroundEntry(range: CanonicalRange): CanonicalRange {
  const width = range.tickUpper - range.tickLower;
  const half = Math.round(width / 2 / range.tickSpacing) * range.tickSpacing;
  return normalizeRange({
    ...range,
    tickLower: range.entryTick - half,
    tickUpper: range.entryTick - half + width,
  });
}

export function rangeAroundEntry(entryTick: number, widthTicks: number, tickSpacing: number): CanonicalRange {
  const half = Math.max(tickSpacing, Math.round(widthTicks / 2 / tickSpacing) * tickSpacing);
  return normalizeRange({
    tickLower: entryTick - half,
    tickUpper: entryTick + half,
    entryTick,
    tickSpacing,
  });
}

/** USD coin split at the entry tick, including 100/0 outside the range. */
export function coinSplit(input: {
  entryTick: number;
  tickLower: number;
  tickUpper: number;
  decimals0: number;
  decimals1: number;
  usd0: number;
  usd1: number;
}): CoinSplit {
  const held = amountsForLiquidity(
    10n ** 18n,
    getSqrtRatioAtTick(input.entryTick),
    input.tickLower,
    input.tickUpper,
    input.decimals0,
    input.decimals1,
  );
  const value0 = held.amount0 * input.usd0;
  const value1 = held.amount1 * input.usd1;
  const sum = value0 + value1;
  if (!(sum > 0)) {
    if (held.amount0 > 0 && !(held.amount1 > 0)) return { pct0: 100, pct1: 0, amount0: held.amount0, amount1: held.amount1 };
    if (held.amount1 > 0 && !(held.amount0 > 0)) return { pct0: 0, pct1: 100, amount0: held.amount0, amount1: held.amount1 };
    return { pct0: 0, pct1: 0, amount0: held.amount0, amount1: held.amount1 };
  }
  return { pct0: (value0 / sum) * 100, pct1: (value1 / sum) * 100, amount0: held.amount0, amount1: held.amount1 };
}

export function formatSplit(split: CoinSplit, symbol0: string, symbol1: string, inverted: boolean): string {
  const pct0 = Math.round(split.pct0);
  const pct1 = 100 - pct0;
  if (inverted) return `${pct1}% ${symbol1} / ${pct0}% ${symbol0}`;
  return `${pct0}% ${symbol0} / ${pct1}% ${symbol1}`;
}
