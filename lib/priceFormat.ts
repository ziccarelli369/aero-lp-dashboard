/** Decimals that show six significant digits: 11.0991, 0.000261009, 4369451. */
export function priceDecimals(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 4;
  return Math.min(12, Math.max(0, 5 - Math.floor(Math.log10(price))));
}
