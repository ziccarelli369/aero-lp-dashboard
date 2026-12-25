/**
 * Bollinger Bands (20, 2) on close.
 * Standard deviation is the population estimator (divide by N), matching
 * TradingView Pine `ta.stdev` / `ta.bb`.
 */
export type BandPoint = {
  index: number;
  mid: number;
  upper: number;
  lower: number;
};

export function bollinger(closes: number[], length = 20, mult = 2): BandPoint[] {
  const out: BandPoint[] = [];
  if (length < 1) return out;
  for (let i = length - 1; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - length + 1; j <= i; j++) sum += closes[j];
    const mid = sum / length;
    let sq = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const d = closes[j] - mid;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / length);
    out.push({ index: i, mid, upper: mid + mult * sd, lower: mid - mult * sd });
  }
  return out;
}
