/** Pool candles are re-read on this interval. */
export const REFRESH_MS = 60_000;

export const CHAINS = {
  base: { name: "Base", geckoNetwork: "base", rpc: "https://base-rpc.publicnode.com" },
  robinhood: { name: "Robinhood Chain", geckoNetwork: "robinhood", rpc: "https://rpc.mainnet.chain.robinhood.com" },
} as const;

export type ChainId = keyof typeof CHAINS;
