export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/** Labels match the toolbar. 3D and 1W are aggregated from daily candles. */
export type TimeframeId = "1m" | "5m" | "15m" | "1h" | "4h" | "1D" | "3D" | "1W";

export type LpPosition = {
  id: string;
  tokenId: number | null;
  pool: string;
  staked: boolean;
  kind: "cl" | "basic";
  pairLabel: string;
  priceUnit: string;
  symbol0: string;
  symbol1: string;
  inRange: boolean | null;
  price: number;
  lower: number | null;
  upper: number | null;
  entry: number | null;
  amount0: number;
  amount1: number;
  /** On-chain amounts times current USD prices. Null when a token price is missing. */
  valueUsd: number | null;
  /** CL range inputs for the edge matrix. Absent on basic pools and on older cached reads. */
  liquidity?: string;
  tickLower?: number | null;
  tickUpper?: number | null;
  decimals0?: number;
  decimals1?: number;
  /** Coins this liquidity would hold at the entry price. */
  entryAmount0?: number | null;
  entryAmount1?: number | null;
  fees0?: number;
  fees1?: number;
  usd0?: number | null;
  usd1?: number | null;
  feePips?: number | null;
  poolLiquidity?: string | null;
  gasUsd?: number | null;
};

export type PositionsResponse = {
  wallet: string;
  block: number;
  fetchedAt: string;
  source: string;
  positions: LpPosition[];
  /** Some chain reads got no answer, so a position may be missing. */
  incomplete: boolean;
  /** The USD prices could not be read. A token without a price is not a failed read. */
  pricesRefused: boolean;
  notes: string[];
};

export type OhlcvResponse = {
  pool: string;
  pairLabel: string;
  priceUnit: string;
  /** Address of the token that the candles price. */
  baseToken: string | null;
  timeframe: TimeframeId;
  /** Set while these candles are computed from a smaller timeframe and the older ones are still missing. */
  builtFrom: TimeframeId | null;
  source: "geckoterminal";
  fetchedAt: string;
  candles: Candle[];
};
