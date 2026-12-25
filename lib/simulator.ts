/**
 * Slipstream concentrated-liquidity math for a simulated range.
 * Prices are token1 per token0, the same scale as the chart.
 * sqrt prices are Uniswap Q64.96 values from TickMath.
 */

export const MIN_TICK = -887272;
export const MAX_TICK = 887272;
export const Q96 = 2n ** 96n;
export const SWAP_GAS_UNITS = 180_000;

const TICK_MULTIPLIERS: [number, bigint][] = [
  [0x1, 0xfffcb933bd6fad37aa2d162d1a594001n],
  [0x2, 0xfff97272373d413259a46990580e213an],
  [0x4, 0xfff2e50f5f656932ef12357cf3c7fdccn],
  [0x8, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
  [0x10, 0xffcb9843d60f6159c9db58835c926644n],
  [0x20, 0xff973b41fa98c081472e6896dfb254c0n],
  [0x40, 0xff2ea16466c96a3843ec78b326b52861n],
  [0x80, 0xfe5dee046a99a2a811c461f1969c3053n],
  [0x100, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
  [0x200, 0xf987a7253ac413176f2b074cf7815e54n],
  [0x400, 0xf3392b0822b70005940c7a398e4b70f3n],
  [0x800, 0xe7159475a2c29b7443b29c7fa6e889d9n],
  [0x1000, 0xd097f3bdfd2022b8845ad8f792aa5825n],
  [0x2000, 0xa9f746462d870fdf8a65dc1f90e061e5n],
  [0x4000, 0x70d869a156d2a1b890bb3df62baf32f7n],
  [0x8000, 0x31be135f97d08fd981231505542fcfa6n],
  [0x10000, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
  [0x20000, 0x5d6af8dedb81196699c329225ee604n],
  [0x40000, 0x2216e584f5fa1ea926041bedfe98n],
  [0x80000, 0x48a170391f7dc42444e8fa2n],
];

/** Uniswap TickMath.getSqrtRatioAtTick. */
export function getSqrtRatioAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < MIN_TICK || tick > MAX_TICK) throw new Error("Tick out of range.");
  const abs = tick < 0 ? -tick : tick;
  let ratio = (abs & 0x1) !== 0 ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  for (const [bit, mul] of TICK_MULTIPLIERS) {
    if (bit === 0x1) continue;
    if ((abs & bit) !== 0) ratio = (ratio * mul) >> 128n;
  }
  if (tick > 0) ratio = ((1n << 256n) - 1n) / ratio;
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}

export function priceFromTick(tick: number, decimals0: number, decimals1: number): number {
  return 1.0001 ** tick * 10 ** (decimals0 - decimals1);
}

export function tickFromPrice(price: number, decimals0: number, decimals1: number): number {
  if (!(price > 0) || !Number.isFinite(price)) throw new Error("Price must be positive.");
  const raw = price / 10 ** (decimals0 - decimals1);
  const tick = Math.floor(Math.log(raw) / Math.log(1.0001));
  return Math.min(MAX_TICK, Math.max(MIN_TICK, tick));
}

/** Nearest usable tick, kept inside the TickMath bounds. */
export function snapTick(tick: number, spacing: number): number {
  if (!Number.isInteger(spacing) || spacing <= 0) throw new Error("Tick spacing must be positive.");
  const snapped = Math.round(tick / spacing) * spacing;
  const min = Math.ceil(MIN_TICK / spacing) * spacing;
  const max = Math.floor(MAX_TICK / spacing) * spacing;
  return Math.min(max, Math.max(min, snapped));
}

export function snapPrice(price: number, spacing: number, decimals0: number, decimals1: number): { tick: number; price: number } {
  const tick = snapTick(tickFromPrice(price, decimals0, decimals1), spacing);
  return { tick, price: priceFromTick(tick, decimals0, decimals1) };
}

export type TokenSplit = { amount0: number; amount1: number };

/** Token amounts held by `liquidity` between the two ticks at `sqrtPriceX96`. */
export function amountsForLiquidity(
  liquidity: bigint,
  sqrtPriceX96: bigint,
  tickLower: number,
  tickUpper: number,
  decimals0: number,
  decimals1: number,
): TokenSplit {
  if (tickLower >= tickUpper) throw new Error("Lower tick must be below upper tick.");
  const sqrtA = getSqrtRatioAtTick(tickLower);
  const sqrtB = getSqrtRatioAtTick(tickUpper);
  const sqrtP = sqrtPriceX96 < sqrtA ? sqrtA : sqrtPriceX96 > sqrtB ? sqrtB : sqrtPriceX96;
  const amount0 = sqrtP >= sqrtB ? 0 : Number((liquidity * Q96 * (sqrtB - sqrtP)) / sqrtP / sqrtB) / 10 ** decimals0;
  const amount1 = sqrtP <= sqrtA ? 0 : Number((liquidity * (sqrtP - sqrtA)) / Q96) / 10 ** decimals1;
  return { amount0, amount1 };
}

/** Liquidity that `depositUsd` buys at the current price inside or outside the range. */
export function liquidityForDeposit(input: {
  depositUsd: number;
  sqrtPriceX96: bigint;
  tickLower: number;
  tickUpper: number;
  decimals0: number;
  decimals1: number;
  usd0: number;
  usd1: number;
}): { liquidity: bigint; amount0: number; amount1: number } {
  const unit = amountsForLiquidity(10n ** 18n, input.sqrtPriceX96, input.tickLower, input.tickUpper, input.decimals0, input.decimals1);
  const unitUsd = unit.amount0 * input.usd0 + unit.amount1 * input.usd1;
  if (!(input.depositUsd > 0) || !(unitUsd > 0)) return { liquidity: 0n, amount0: 0, amount1: 0 };
  const liquidity = BigInt(Math.max(1, Math.round((input.depositUsd / unitUsd) * 1e18)));
  const held = amountsForLiquidity(liquidity, input.sqrtPriceX96, input.tickLower, input.tickUpper, input.decimals0, input.decimals1);
  return { liquidity, ...held };
}

export function dilutedShare(liquidityYou: bigint, liquidityOther: bigint): number {
  if (liquidityYou <= 0n) return 0;
  const denom = liquidityOther + liquidityYou;
  if (denom <= 0n) return 0;
  return Number(liquidityYou) / Number(denom);
}

export type SwapQuote = {
  tokenIn: 0 | 1;
  amountIn: number;
  amountOut: number;
  feeUsd: number;
  impactUsd: number;
  gasUsd: number;
  totalUsd: number;
};

function nextSqrtAfterSwap(sqrtP: bigint, liquidity: bigint, amountInRaw: bigint, zeroForOne: boolean): bigint {
  if (liquidity <= 0n || amountInRaw <= 0n) return sqrtP;
  if (zeroForOne) {
    const product = amountInRaw * sqrtP;
    const denom = liquidity * Q96 + product;
    return (liquidity * Q96 * sqrtP) / denom;
  }
  return sqrtP + (amountInRaw * Q96) / liquidity;
}

/**
 * Swap `amountIn` of one token through the active liquidity.
 * Fee is the pool fee in pips. Impact is the shortfall versus the pre-swap price after the fee.
 */
export function quoteSwap(input: {
  tokenIn: 0 | 1;
  amountIn: number;
  feePips: number;
  liquidity: bigint;
  sqrtPriceX96: bigint;
  decimals0: number;
  decimals1: number;
  usd0: number;
  usd1: number;
  gasUsd: number;
}): SwapQuote {
  const feePips = Math.max(0, input.feePips);
  const amountIn = Math.max(0, input.amountIn);
  const feeAmount = (amountIn * feePips) / 1_000_000;
  const afterFee = amountIn - feeAmount;
  const decimalsIn = input.tokenIn === 0 ? input.decimals0 : input.decimals1;
  const decimalsOut = input.tokenIn === 0 ? input.decimals1 : input.decimals0;
  const rawIn = BigInt(Math.max(0, Math.round(afterFee * 10 ** decimalsIn)));
  const sqrtNext = nextSqrtAfterSwap(input.sqrtPriceX96, input.liquidity, rawIn, input.tokenIn === 0);
  const sqrtP = input.sqrtPriceX96;
  let rawOut = 0n;
  if (input.liquidity > 0n && sqrtNext > 0n && sqrtP > 0n && sqrtNext !== sqrtP) {
    rawOut =
      input.tokenIn === 0
        ? (input.liquidity * (sqrtP - sqrtNext)) / Q96
        : (input.liquidity * Q96 * (sqrtNext - sqrtP)) / sqrtNext / sqrtP;
  }
  const amountOut = Math.max(0, Number(rawOut) / 10 ** decimalsOut);
  const price = (Number(input.sqrtPriceX96) / 2 ** 96) ** 2 * 10 ** (input.decimals0 - input.decimals1);
  const midOut = input.tokenIn === 0 ? afterFee * price : price > 0 ? afterFee / price : 0;
  const usdIn = input.tokenIn === 0 ? input.usd0 : input.usd1;
  const usdOut = input.tokenIn === 0 ? input.usd1 : input.usd0;
  const feeUsd = feeAmount * usdIn;
  const impactUsd = Math.max(0, (midOut - amountOut) * usdOut);
  const gasUsd = Math.max(0, input.gasUsd);
  return { tokenIn: input.tokenIn, amountIn, amountOut, feeUsd, impactUsd, gasUsd, totalUsd: feeUsd + impactUsd + gasUsd };
}

/** Swap from a 50/50 USD start into the range's required token amounts. */
export function entrySwap(input: {
  amount0: number;
  amount1: number;
  usd0: number;
  usd1: number;
  feePips: number;
  liquidity: bigint;
  sqrtPriceX96: bigint;
  decimals0: number;
  decimals1: number;
  gasUsd: number;
}): SwapQuote {
  const value0 = input.amount0 * input.usd0;
  const value1 = input.amount1 * input.usd1;
  const half = (value0 + value1) / 2;
  if (value0 > half && input.usd0 > 0) {
    return quoteSwap({ ...input, tokenIn: 0, amountIn: (value0 - half) / input.usd0 });
  }
  if (value1 > half && input.usd1 > 0) {
    return quoteSwap({ ...input, tokenIn: 1, amountIn: (value1 - half) / input.usd1 });
  }
  return quoteSwap({ ...input, tokenIn: 0, amountIn: 0 });
}

export type EdgeReport = {
  price: number;
  amount0: number;
  amount1: number;
  lpUsd: number;
  hodlUsd: number;
  /** HODL value minus LP value. Positive means the LP is behind holding the entry tokens. */
  ilUsd: number;
  swap: SwapQuote;
};

function edgeUsd(priceNow: number, priceEdge: number, usd0: number, usd1: number) {
  if (!(priceNow > 0)) return { usd0, usd1 };
  return { usd0: usd0 * (priceEdge / priceNow), usd1 };
}

/** Inventory at one edge, IL versus holding the entry tokens, and the swap back to the entry ratio. */
export function edgeReport(input: {
  edge: "min" | "max";
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  entry0: number;
  entry1: number;
  priceNow: number;
  decimals0: number;
  decimals1: number;
  usd0: number;
  usd1: number;
  feePips: number;
  poolLiquidity: bigint;
  gasUsd: number;
}): EdgeReport {
  const tick = input.edge === "min" ? input.tickLower : input.tickUpper;
  const price = priceFromTick(tick, input.decimals0, input.decimals1);
  const sqrt = getSqrtRatioAtTick(tick);
  const held = amountsForLiquidity(input.liquidity, sqrt, input.tickLower, input.tickUpper, input.decimals0, input.decimals1);
  const marks = edgeUsd(input.priceNow, price, input.usd0, input.usd1);
  const lpUsd = held.amount0 * marks.usd0 + held.amount1 * marks.usd1;
  const hodlUsd = input.entry0 * marks.usd0 + input.entry1 * marks.usd1;
  const target0 = input.entry0;
  const target1 = input.entry1;
  const value = lpUsd;
  const targetValue0 = target0 * marks.usd0;
  const targetValue1 = target1 * marks.usd1;
  const targetSum = targetValue0 + targetValue1;
  const want0 = targetSum > 0 ? (value * targetValue0) / targetSum : 0;
  const have0 = held.amount0 * marks.usd0;
  let swap: SwapQuote;
  if (have0 > want0 && marks.usd0 > 0) {
    swap = quoteSwap({
      tokenIn: 0,
      amountIn: (have0 - want0) / marks.usd0,
      feePips: input.feePips,
      liquidity: input.poolLiquidity,
      sqrtPriceX96: sqrt,
      decimals0: input.decimals0,
      decimals1: input.decimals1,
      usd0: marks.usd0,
      usd1: marks.usd1,
      gasUsd: input.gasUsd,
    });
  } else if (want0 > have0 && marks.usd1 > 0) {
    const want1 = value - want0;
    const have1 = held.amount1 * marks.usd1;
    swap = quoteSwap({
      tokenIn: 1,
      amountIn: Math.max(0, have1 - want1) / marks.usd1,
      feePips: input.feePips,
      liquidity: input.poolLiquidity,
      sqrtPriceX96: sqrt,
      decimals0: input.decimals0,
      decimals1: input.decimals1,
      usd0: marks.usd0,
      usd1: marks.usd1,
      gasUsd: input.gasUsd,
    });
  } else {
    swap = quoteSwap({
      tokenIn: 0,
      amountIn: 0,
      feePips: input.feePips,
      liquidity: input.poolLiquidity,
      sqrtPriceX96: sqrt,
      decimals0: input.decimals0,
      decimals1: input.decimals1,
      usd0: marks.usd0,
      usd1: marks.usd1,
      gasUsd: input.gasUsd,
    });
  }
  return { price, amount0: held.amount0, amount1: held.amount1, lpUsd, hodlUsd, ilUsd: hodlUsd - lpUsd, swap };
}

export function breakevenDays(costUsd: number, dailyUsd: number | null): number | null {
  if (dailyUsd === null || !(dailyUsd > 0) || !Number.isFinite(costUsd)) return null;
  return Math.max(0, costUsd) / dailyUsd;
}

export type RangeHistory = {
  bars: number;
  inRange: number;
  timeInRangePct: number;
  touchLower: number;
  touchUpper: number;
  edgeTouches: number;
};

/** A bar is in range when its close is inside [pMin, pMax]. A touch is a wick through that edge. */
export function rangeHistory(candles: { high: number; low: number; close: number }[], pMin: number, pMax: number): RangeHistory {
  let inRange = 0;
  let touchLower = 0;
  let touchUpper = 0;
  for (const candle of candles) {
    if (candle.close >= pMin && candle.close <= pMax) inRange += 1;
    if (candle.low <= pMin) touchLower += 1;
    if (candle.high >= pMax) touchUpper += 1;
  }
  const bars = candles.length;
  return {
    bars,
    inRange,
    timeInRangePct: bars ? (inRange / bars) * 100 : 0,
    touchLower,
    touchUpper,
    edgeTouches: touchLower + touchUpper,
  };
}

export type YieldMode = "staked" | "unstaked";

export type Simulation = {
  tickLower: number;
  tickUpper: number;
  pMin: number;
  pMax: number;
  inRange: boolean;
  liquidity: bigint;
  amount0: number;
  amount1: number;
  depositUsd: number;
  feeShare: number;
  stakeShare: number | null;
  unstakedDailyUsd: number | null;
  stakedDailyUsd: number | null;
  unstakedApr: number | null;
  stakedApr: number | null;
  recommended: YieldMode | null;
  entry: SwapQuote;
  lower: EdgeReport;
  upper: EdgeReport;
  history: RangeHistory;
};

export function simulatePosition(input: {
  price: number;
  sqrtPriceX96: bigint;
  tick: number;
  tickSpacing: number;
  feePips: number;
  unstakedFeePips: number;
  poolLiquidity: bigint;
  stakedLiquidity: bigint | null;
  pMin: number;
  pMax: number;
  /** Simulated entry tick. Deposit amounts use this price. Live `tick` still decides whether the range is earning now. */
  entryTick?: number;
  depositUsd: number;
  decimals0: number;
  decimals1: number;
  usd0: number;
  usd1: number;
  volume24hUsd: number | null;
  rewardPerSecond: number | null;
  rewardUsd: number | null;
  gasUsd: number;
  candles: { high: number; low: number; close: number }[];
}): Simulation {
  let lower = snapPrice(Math.min(input.pMin, input.pMax), input.tickSpacing, input.decimals0, input.decimals1);
  let upper = snapPrice(Math.max(input.pMin, input.pMax), input.tickSpacing, input.decimals0, input.decimals1);
  if (lower.tick >= upper.tick) upper = { tick: lower.tick + input.tickSpacing, price: priceFromTick(lower.tick + input.tickSpacing, input.decimals0, input.decimals1) };
  const entryTick =
    input.entryTick === undefined ? null : snapTick(input.entryTick, input.tickSpacing);
  const bought = liquidityForDeposit({
    depositUsd: input.depositUsd,
    sqrtPriceX96: entryTick === null ? input.sqrtPriceX96 : getSqrtRatioAtTick(entryTick),
    tickLower: lower.tick,
    tickUpper: upper.tick,
    decimals0: input.decimals0,
    decimals1: input.decimals1,
    usd0: input.usd0,
    usd1: input.usd1,
  });
  const activeTick = entryTick ?? input.tick;
  const inRange = activeTick >= lower.tick && activeTick < upper.tick;
  const feeShare = inRange ? dilutedShare(bought.liquidity, input.poolLiquidity) : 0;
  const feeKeep = 1 - Math.min(1_000_000, Math.max(0, input.unstakedFeePips)) / 1_000_000;
  const unstakedDailyUsd = !inRange
    ? 0
    : input.volume24hUsd === null
      ? null
      : input.volume24hUsd * (input.feePips / 1_000_000) * feeShare * feeKeep;
  const stakeShare = !inRange ? 0 : input.stakedLiquidity === null ? null : dilutedShare(bought.liquidity, input.stakedLiquidity);
  const stakedDailyUsd = !inRange
    ? 0
    : stakeShare === null || input.rewardPerSecond === null || input.rewardUsd === null
      ? null
      : stakeShare * input.rewardPerSecond * 86_400 * input.rewardUsd;
  const apr = (daily: number | null) => (daily === null || !(input.depositUsd > 0) ? null : (daily * 365 * 100) / input.depositUsd);
  const unstakedApr = !inRange ? 0 : apr(unstakedDailyUsd);
  const stakedApr = !inRange ? 0 : apr(stakedDailyUsd);
  let recommended: YieldMode | null = null;
  if (stakedApr !== null && unstakedApr !== null) recommended = stakedApr > unstakedApr ? "staked" : "unstaked";
  else if (stakedApr !== null) recommended = "staked";
  else if (unstakedApr !== null) recommended = "unstaked";
  const entry = entrySwap({
    amount0: bought.amount0,
    amount1: bought.amount1,
    usd0: input.usd0,
    usd1: input.usd1,
    feePips: input.feePips,
    liquidity: input.poolLiquidity,
    sqrtPriceX96: input.sqrtPriceX96,
    decimals0: input.decimals0,
    decimals1: input.decimals1,
    gasUsd: input.gasUsd,
  });
  const edgeBase = {
    tickLower: lower.tick,
    tickUpper: upper.tick,
    liquidity: bought.liquidity,
    entry0: bought.amount0,
    entry1: bought.amount1,
    priceNow: input.price,
    decimals0: input.decimals0,
    decimals1: input.decimals1,
    usd0: input.usd0,
    usd1: input.usd1,
    feePips: input.feePips,
    poolLiquidity: input.poolLiquidity,
    gasUsd: input.gasUsd,
  };
  return {
    tickLower: lower.tick,
    tickUpper: upper.tick,
    pMin: lower.price,
    pMax: upper.price,
    inRange,
    liquidity: bought.liquidity,
    amount0: bought.amount0,
    amount1: bought.amount1,
    depositUsd: input.depositUsd,
    feeShare,
    stakeShare,
    unstakedDailyUsd,
    stakedDailyUsd,
    unstakedApr,
    stakedApr,
    recommended,
    entry,
    lower: edgeReport({ ...edgeBase, edge: "min" }),
    upper: edgeReport({ ...edgeBase, edge: "max" }),
    history: rangeHistory(input.candles, lower.price, upper.price),
  };
}

export function gasUsd(gasPriceWei: bigint, nativeUsd: number, units = SWAP_GAS_UNITS): number {
  return (Number(gasPriceWei) * units * nativeUsd) / 1e18;
}
