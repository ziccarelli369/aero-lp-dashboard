import { askGecko } from "./gecko";
import type { PositionsResponse } from "./types";

/**
 * Position value is the on-chain token amounts times current USD prices.
 * Prices are GeckoTerminal's token prices for Base. No other book is consulted.
 */

export function positionValue(amount0: number, amount1: number, usd0: number, usd1: number): number {
  return amount0 * usd0 + amount1 * usd1;
}

/** Whole dollars from $100 up, so a position reads like $1,484. Smaller values keep cents. */
export function formatUsd(value: number): string {
  const whole = Math.abs(value) >= 100;
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: whole ? 0 : 2,
    minimumFractionDigits: whole ? 0 : 2,
  });
}

export function positionTitle(tokenId: number | null, valueUsd: number | null): string {
  const id = tokenId ? `#${tokenId}` : "LP";
  if (valueUsd === null || !Number.isFinite(valueUsd)) return id;
  return `${id} · ${formatUsd(valueUsd)}`;
}

/** Something is missing from this read, so it is worth asking again soon. */
export function unfinished(read: PositionsResponse): boolean {
  return read.incomplete || read.pricesRefused;
}

export async function tokenUsd(addresses: string[]): Promise<Map<string, number>> {
  const unique = [...new Set(addresses.map((address) => address.toLowerCase()))];
  const prices = new Map<string, number>();
  if (unique.length === 0) return prices;
  const url = `https://api.geckoterminal.com/api/v2/simple/networks/base/token_price/${unique.join(",")}`;
  const res = await askGecko(url);
  if (!res.ok) throw new Error(`GeckoTerminal token prices responded ${res.status}`);
  const body = (await res.json()) as { data?: { attributes?: { token_prices?: Record<string, string> } } };
  for (const [address, raw] of Object.entries(body.data?.attributes?.token_prices ?? {})) {
    const price = Number(raw);
    if (Number.isFinite(price) && price > 0) prices.set(address.toLowerCase(), price);
  }
  return prices;
}
