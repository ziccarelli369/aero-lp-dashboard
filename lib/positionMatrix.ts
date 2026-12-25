/**
 * Dollar and coin picture of one CL position now, at the range minimum, and at the range maximum.
 * Rebalance cost is the swap fee, price impact, and gas to move the edge inventory back toward the entry coins.
 */
import {
  amountsForLiquidity,
  getSqrtRatioAtTick,
  priceFromTick,
  quoteSwap,
  tickFromPrice,
  type SwapQuote,
} from "./simulator";

export type MatrixSide = {
  price: number;
  amount0: number;
  amount1: number;
  valueUsd: number | null;
  /** Holding the entry coins minus the LP value. Positive means the LP is behind. */
  ilUsd: number | null;
  rebalance: SwapQuote | null;
  /** Coins still missing after the swap, when the edge inventory cannot buy the entry amounts. */
  short0: number;
  short1: number;
};

export type PositionMatrix = {
  now: MatrixSide;
  min: MatrixSide;
  max: MatrixSide;
};

function edgeUsd(priceNow: number, priceEdge: number, usd0: number, usd1: number) {
  if (!(priceNow > 0)) return { usd0, usd1 };
  return { usd0: usd0 * (priceEdge / priceNow), usd1 };
}

function valueOf(amount0: number, amount1: number, usd0: number | null, usd1: number | null): number | null {
  if (usd0 === null || usd1 === null) return null;
  return amount0 * usd0 + amount1 * usd1;
}

/** Coins this liquidity holds at `price`, using the tick that price falls in. */
export function amountsAtPrice(
  liquidity: bigint,
  price: number,
  tickLower: number,
  tickUpper: number,
  decimals0: number,
  decimals1: number,
) {
  const tick = Math.min(tickUpper, Math.max(tickLower, tickFromPrice(price, decimals0, decimals1)));
  return amountsForLiquidity(liquidity, getSqrtRatioAtTick(tick), tickLower, tickUpper, decimals0, decimals1);
}

function applySwap(amount0: number, amount1: number, swap: SwapQuote) {
  if (swap.tokenIn === 0) return { amount0: amount0 - swap.amountIn, amount1: amount1 + swap.amountOut };
  return { amount0: amount0 + swap.amountOut, amount1: amount1 - swap.amountIn };
}

/**
 * Swap the surplus coin until the inventory reaches the entry amounts, or until that coin is spent.
 * The quote uses the edge price and the pool's active liquidity.
 */
export function rebalanceToAmounts(input: {
  amount0: number;
  amount1: number;
  target0: number;
  target1: number;
  feePips: number;
  poolLiquidity: bigint;
  sqrtPriceX96: bigint;
  decimals0: number;
  decimals1: number;
  usd0: number;
  usd1: number;
  gasUsd: number;
}): { swap: SwapQuote; short0: number; short1: number } {
  const quote = (tokenIn: 0 | 1, amountIn: number) =>
    quoteSwap({
      tokenIn,
      amountIn,
      feePips: input.feePips,
      liquidity: input.poolLiquidity,
      sqrtPriceX96: input.sqrtPriceX96,
      decimals0: input.decimals0,
      decimals1: input.decimals1,
      usd0: input.usd0,
      usd1: input.usd1,
      gasUsd: input.gasUsd,
    });

  const need0 = input.target0 - input.amount0;
  const need1 = input.target1 - input.amount1;
  let tokenIn: 0 | 1 | null = null;
  let budget = 0;
  if (need0 > 1e-12 && input.amount1 > 0) {
    tokenIn = 1;
    budget = input.amount1;
  } else if (need1 > 1e-12 && input.amount0 > 0) {
    tokenIn = 0;
    budget = input.amount0;
  }
  if (tokenIn === null || !(budget > 0)) {
    const swap = quote(0, 0);
    return {
      swap,
      short0: Math.max(0, input.target0 - input.amount0),
      short1: Math.max(0, input.target1 - input.amount1),
    };
  }

  const reaches = (amountIn: number) => {
    const next = applySwap(input.amount0, input.amount1, quote(tokenIn, amountIn));
    return tokenIn === 1 ? next.amount0 >= input.target0 : next.amount1 >= input.target1;
  };

  let amountIn = budget;
  if (reaches(budget)) {
    let lo = 0;
    let hi = budget;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (reaches(mid)) hi = mid;
      else lo = mid;
    }
    amountIn = hi;
  }
  const swap = quote(tokenIn, amountIn);
  const next = applySwap(input.amount0, input.amount1, swap);
  return {
    swap,
    short0: Math.max(0, input.target0 - next.amount0),
    short1: Math.max(0, input.target1 - next.amount1),
  };
}

export function positionMatrix(input: {
  price: number;
  amount0: number;
  amount1: number;
  liquidity: bigint;
  tickLower: number;
  tickUpper: number;
  decimals0: number;
  decimals1: number;
  entryAmount0: number;
  entryAmount1: number;
  fees0: number;
  fees1: number;
  usd0: number | null;
  usd1: number | null;
  feePips: number | null;
  poolLiquidity: bigint | null;
  gasUsd: number | null;
}): PositionMatrix {
  const now: MatrixSide = {
    price: input.price,
    amount0: input.amount0,
    amount1: input.amount1,
    valueUsd: valueOf(input.amount0, input.amount1, input.usd0, input.usd1),
    ilUsd: null,
    rebalance: null,
    short0: 0,
    short1: 0,
  };

  const edge = (which: "min" | "max"): MatrixSide => {
    const tick = which === "min" ? input.tickLower : input.tickUpper;
    const price = priceFromTick(tick, input.decimals0, input.decimals1);
    const held = amountsForLiquidity(input.liquidity, getSqrtRatioAtTick(tick), input.tickLower, input.tickUpper, input.decimals0, input.decimals1);
    const amount0 = held.amount0 + input.fees0;
    const amount1 = held.amount1 + input.fees1;
    const marks = input.usd0 !== null && input.usd1 !== null ? edgeUsd(input.price, price, input.usd0, input.usd1) : null;
    const valueUsd = marks ? valueOf(amount0, amount1, marks.usd0, marks.usd1) : null;
    const hodl = marks ? valueOf(input.entryAmount0, input.entryAmount1, marks.usd0, marks.usd1) : null;
    let rebalance: SwapQuote | null = null;
    let short0 = 0;
    let short1 = 0;
    if (marks && input.feePips !== null && input.poolLiquidity !== null && input.gasUsd !== null) {
      const moved = rebalanceToAmounts({
        amount0,
        amount1,
        target0: input.entryAmount0,
        target1: input.entryAmount1,
        feePips: input.feePips,
        poolLiquidity: input.poolLiquidity,
        sqrtPriceX96: getSqrtRatioAtTick(tick),
        decimals0: input.decimals0,
        decimals1: input.decimals1,
        usd0: marks.usd0,
        usd1: marks.usd1,
        gasUsd: input.gasUsd,
      });
      rebalance = moved.swap;
      short0 = moved.short0;
      short1 = moved.short1;
    }
    return {
      price,
      amount0,
      amount1,
      valueUsd,
      ilUsd: hodl !== null && valueUsd !== null ? hodl - valueUsd : null,
      rebalance,
      short0,
      short1,
    };
  };

  return { now, min: edge("min"), max: edge("max") };
}
