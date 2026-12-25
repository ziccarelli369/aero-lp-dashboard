import type { ChainId } from "./chains";
import list from "./savedPools.json";

export type SavedPool = {
  chain: ChainId;
  pool: string;
  token0: { address: string; symbol: string; decimals: number };
  token1: { address: string; symbol: string; decimals: number };
  /** cl: concentrated liquidity. basic: whole price range. */
  kind: "cl" | "basic";
  /** used: featured curated pools. watch: additional watchlist pools. */
  list: "used" | "watch";
  notes: string[];
};

export const SAVED_POOLS = list as SavedPool[];
