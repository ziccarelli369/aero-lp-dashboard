import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { base } from "viem/chains";
import { CHAINS, type ChainId } from "./chains";

const RPCS = [
  "https://base-rpc.publicnode.com",
  "https://mainnet.base.org",
  "https://1rpc.io/base",
  "https://base.drpc.org",
];

let client: PublicClient | null = null;

export function baseClient(): PublicClient {
  if (client) return client;
  client = createPublicClient({
    chain: base,
    transport: fallback(
      RPCS.map((url) => http(url, { timeout: 12_000, retryCount: 1 })),
      { rank: false },
    ),
  }) as unknown as PublicClient;
  return client;
}

/** A client for single reads on either chain. */
const clients = new Map<ChainId, PublicClient>();
export function chainClient(chain: ChainId): PublicClient {
  if (chain === "base") return baseClient();
  const known = clients.get(chain);
  if (known) return known;
  const made = createPublicClient({ transport: http(CHAINS[chain].rpc, { timeout: 12_000, retryCount: 1 }) }) as PublicClient;
  clients.set(chain, made);
  return made;
}

export const ZERO = "0x0000000000000000000000000000000000000000";
