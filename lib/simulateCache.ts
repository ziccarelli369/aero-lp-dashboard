/**
 * Simulate price cache rules.
 * A payload with a missing token USD price is never stored.
 * A later refusal can reuse the last complete prices.
 */

export type SimulatePrices = {
  usd0: number | null;
  usd1: number | null;
  rewardUsd: number | null;
};

function usablePrice(price: number | null | undefined): number | null {
  return price !== null && price !== undefined && Number.isFinite(price) && price > 0 ? price : null;
}

export function simulatePricesReady(prices: Pick<SimulatePrices, "usd0" | "usd1">): boolean {
  return usablePrice(prices.usd0) !== null && usablePrice(prices.usd1) !== null;
}

export function fillMissingPrices(current: SimulatePrices, fallback: SimulatePrices | null): SimulatePrices & { usedFallback: boolean } {
  const usd0 = usablePrice(current.usd0) ?? usablePrice(fallback?.usd0) ?? null;
  const usd1 = usablePrice(current.usd1) ?? usablePrice(fallback?.usd1) ?? null;
  const rewardUsd = usablePrice(current.rewardUsd) ?? usablePrice(fallback?.rewardUsd) ?? null;
  const usedFallback =
    (usablePrice(current.usd0) === null && usd0 !== null) ||
    (usablePrice(current.usd1) === null && usd1 !== null) ||
    (usablePrice(current.rewardUsd) === null && rewardUsd !== null);
  return { usd0, usd1, rewardUsd, usedFallback };
}

export function shouldCacheSimulate(prices: Pick<SimulatePrices, "usd0" | "usd1">): boolean {
  return simulatePricesReady(prices);
}

const rememberedTokenUsd = new Map<string, number>();

export function rememberTokenUsd(address: string, price: number | null | undefined): void {
  if (!address || usablePrice(price) === null) return;
  rememberedTokenUsd.set(address.toLowerCase(), price as number);
}

export function recalledTokenUsd(address: string): number | null {
  return rememberedTokenUsd.get(address.toLowerCase()) ?? null;
}
