import type { Address } from "viem";
import { pairAbi, pairPrice, readSlot0 } from "./positions";
import { chainClient } from "./rpc";
import type { SavedPool } from "./saved";

/** The pool's own price on its chain, token1 per token0. */
export async function poolPrice(saved: SavedPool): Promise<number> {
  const client = chainClient(saved.chain);
  const pool = saved.pool as Address;
  const { decimals: d0 } = saved.token0;
  const { decimals: d1 } = saved.token1;
  if (saved.kind === "cl") return pairPrice({ sqrt: (await readSlot0(client, pool)).sqrt }, d0, d1);
  const [reserve0, reserve1] = await client.readContract({ address: pool, abi: pairAbi, functionName: "getReserves" });
  return Number(reserve1) / 10 ** d1 / (Number(reserve0) / 10 ** d0);
}
