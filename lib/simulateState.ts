/**
 * Live Slipstream state for the simulator.
 * Pool reads are slot0, liquidity, tickSpacing, fee, and unstakedFee.
 * Current gauges do not expose rewardRate. The emission rate is the change in
 * LeafVoter.projectedCumulativeRewardShare over the elapsed block time.
 * Older gauges that still expose rewardRate are read directly.
 */
import { getAddress, parseAbi, type Address, type PublicClient } from "viem";
import { CHAINS, type ChainId } from "./chains";
import { askGecko, Refused } from "./gecko";
import { pairPrice, readSlot0 } from "./positions";
import { chainClient, ZERO } from "./rpc";
import type { SavedPool } from "./saved";
import { fillMissingPrices, recalledTokenUsd, rememberTokenUsd, shouldCacheSimulate } from "./simulateCache";
import { gasUsd } from "./simulator";

const poolAbi = parseAbi([
  "function liquidity() view returns (uint128)",
  "function tickSpacing() view returns (int24)",
  "function fee() view returns (uint24)",
  "function unstakedFee() view returns (uint24)",
  "function gauge() view returns (address)",
  "function stakedLiquidity() view returns (uint128)",
  "function rewardRate() view returns (uint256)",
]);
const gaugeAbi = parseAbi([
  "function rewardRate() view returns (uint256)",
  "function voter() view returns (address)",
  "function lastCumulativeRewardShare() view returns (uint256)",
]);
const voterAbi = parseAbi([
  "function projectedCumulativeRewardShare(address) view returns (uint256)",
  "function RECEIPT_TOKEN() view returns (address)",
]);
const ercAbi = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);

/** Base AERO. Used only when the xAERO receipt token has no GeckoTerminal price. */
const AERO_BASE = "0x940181a94a35a4569e4529a3cdfb74e38fd98631";

export type SimulateState = {
  chain: ChainId;
  pool: string;
  kind: "cl";
  block: number;
  fetchedAt: string;
  sqrtPriceX96: string;
  tick: number;
  price: number;
  tickSpacing: number;
  feePips: number;
  unstakedFeePips: number;
  liquidity: string;
  gauge: string | null;
  stakedLiquidity: string | null;
  rewardRatePerSecond: string | null;
  rewardRateSource: "gauge.rewardRate" | "pool.rewardRate" | "voter.projectedCumulativeRewardShare" | null;
  rewardToken: string | null;
  rewardSymbol: string | null;
  rewardDecimals: number | null;
  rewardUsd: number | null;
  usd0: number | null;
  usd1: number | null;
  volume24hUsd: number | null;
  volumeSource: "geckoterminal.h24" | "candles" | null;
  gasPriceWei: string;
  gasUsd: number | null;
  notes: string[];
};

const cache = new Map<string, { at: number; data: SimulateState }>();
const lastGood = new Map<string, SimulateState>();
const lastTokenUsd = new Map<string, number>();
/** Pool tick spacing does not change. Keep the first on-chain read for the life of the process. */
const tickSpacingByPool = new Map<string, number>();

export function cachedTickSpacing(pool: string): number | undefined {
  return tickSpacingByPool.get(pool.toLowerCase());
}

async function optional<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch {
    return null;
  }
}

async function tokenUsdOn(chain: ChainId, addresses: string[]): Promise<Map<string, number>> {
  const unique = [...new Set(addresses.map((address) => address.toLowerCase()).filter(Boolean))];
  const prices = new Map<string, number>();
  if (unique.length === 0) return prices;
  const url = `https://api.geckoterminal.com/api/v2/simple/networks/${CHAINS[chain].geckoNetwork}/token_price/${unique.join(",")}`;
  const res = await askGecko(url);
  if (!res.ok) throw new Error(`GeckoTerminal token prices responded ${res.status}`);
  const body = (await res.json()) as { data?: { attributes?: { token_prices?: Record<string, string> } } };
  for (const [address, raw] of Object.entries(body.data?.attributes?.token_prices ?? {})) {
    const price = Number(raw);
    if (Number.isFinite(price) && price > 0) prices.set(address.toLowerCase(), price);
  }
  return prices;
}

async function poolVolume(chain: ChainId, pool: string): Promise<number | null> {
  const url = `https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].geckoNetwork}/pools/${pool}`;
  const res = await askGecko(url);
  if (!res.ok) return null;
  const body = (await res.json()) as { data?: { attributes?: { volume_usd?: { h24?: string } } } };
  const volume = Number(body.data?.attributes?.volume_usd?.h24);
  return Number.isFinite(volume) && volume >= 0 ? volume : null;
}

async function emissionRate(client: PublicClient, gauge: Address, pool: Address, notes: string[]) {
  const gaugeRate = await optional(client.readContract({ address: gauge, abi: gaugeAbi, functionName: "rewardRate" }));
  if (gaugeRate !== null) return { rate: gaugeRate, source: "gauge.rewardRate" as const };
  const poolRate = await optional(client.readContract({ address: pool, abi: poolAbi, functionName: "rewardRate" }));
  if (poolRate !== null) return { rate: poolRate, source: "pool.rewardRate" as const };
  const voter = await optional(client.readContract({ address: gauge, abi: gaugeAbi, functionName: "voter" }));
  if (!voter) {
    notes.push("Gauge has no rewardRate and no voter.");
    return { rate: null, source: null };
  }
  const first = await client.getBlock();
  const share1 = await client.readContract({
    address: voter,
    abi: voterAbi,
    functionName: "projectedCumulativeRewardShare",
    args: [gauge],
  });
  await new Promise((resolve) => setTimeout(resolve, 2200));
  const second = await client.getBlock();
  const share2 = await client.readContract({
    address: voter,
    abi: voterAbi,
    functionName: "projectedCumulativeRewardShare",
    args: [gauge],
  });
  const dt = second.timestamp - first.timestamp;
  if (dt <= 0n || share2 < share1) {
    notes.push("Emission projection did not advance.");
    return { rate: 0n, source: "voter.projectedCumulativeRewardShare" as const };
  }
  return { rate: (share2 - share1) / dt, source: "voter.projectedCumulativeRewardShare" as const };
}

export async function readSimulateState(saved: SavedPool, candleVolumeUsd: number | null = null): Promise<SimulateState> {
  if (saved.kind !== "cl") throw new Error("Simulate needs a concentrated-liquidity pool.");
  const key = `${saved.chain}:${saved.pool.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 45_000 && shouldCacheSimulate(hit.data)) {
    if (hit.data.volume24hUsd === null && candleVolumeUsd !== null) {
      return { ...hit.data, volume24hUsd: candleVolumeUsd, volumeSource: "candles" };
    }
    return hit.data;
  }
  const client = chainClient(saved.chain);
  const pool = getAddress(saved.pool);
  const notes: string[] = [];
  const knownSpacing = tickSpacingByPool.get(pool.toLowerCase());
  const [slot, liquidity, tickSpacing, fee, unstakedFee, block, gasPrice] = await Promise.all([
    readSlot0(client, pool),
    client.readContract({ address: pool, abi: poolAbi, functionName: "liquidity" }),
    knownSpacing === undefined
      ? client.readContract({ address: pool, abi: poolAbi, functionName: "tickSpacing" })
      : Promise.resolve(knownSpacing),
    client.readContract({ address: pool, abi: poolAbi, functionName: "fee" }),
    optional(client.readContract({ address: pool, abi: poolAbi, functionName: "unstakedFee" })),
    client.getBlockNumber(),
    client.getGasPrice(),
  ]);
  tickSpacingByPool.set(pool.toLowerCase(), Number(tickSpacing));
  const gaugeRaw = await optional(client.readContract({ address: pool, abi: poolAbi, functionName: "gauge" }));
  const gauge = gaugeRaw && gaugeRaw.toLowerCase() !== ZERO ? gaugeRaw : null;
  let staked: bigint | null = null;
  let rate: bigint | null = null;
  let rateSource: SimulateState["rewardRateSource"] = null;
  let rewardToken: Address | null = null;
  let rewardSymbol: string | null = null;
  let rewardDecimals: number | null = null;
  if (!gauge) notes.push("This pool has no gauge.");
  else {
    staked = await optional(client.readContract({ address: pool, abi: poolAbi, functionName: "stakedLiquidity" }));
    if (staked === null) notes.push("Staked liquidity did not read.");
    const emission = await emissionRate(client, gauge, pool, notes);
    rate = emission.rate;
    rateSource = emission.source;
    const voter = await optional(client.readContract({ address: gauge, abi: gaugeAbi, functionName: "voter" }));
    if (voter) rewardToken = await optional(client.readContract({ address: voter, abi: voterAbi, functionName: "RECEIPT_TOKEN" }));
    if (rewardToken) {
      rewardSymbol = await optional(client.readContract({ address: rewardToken, abi: ercAbi, functionName: "symbol" }));
      const decimals = await optional(client.readContract({ address: rewardToken, abi: ercAbi, functionName: "decimals" }));
      rewardDecimals = decimals === null ? null : Number(decimals);
    }
  }

  let usd0: number | null = null;
  let usd1: number | null = null;
  let rewardUsd: number | null = null;
  let volume24hUsd: number | null = null;
  let volumeSource: SimulateState["volumeSource"] = null;
  try {
    const prices = await tokenUsdOn(saved.chain, [saved.token0.address, saved.token1.address, rewardToken ?? ""]);
    usd0 = prices.get(saved.token0.address.toLowerCase()) ?? null;
    usd1 = prices.get(saved.token1.address.toLowerCase()) ?? null;
    if (rewardToken) rewardUsd = prices.get(rewardToken.toLowerCase()) ?? null;
    if (rewardToken && rewardUsd === null && saved.chain === "base") {
      const aero = await tokenUsdOn("base", [AERO_BASE]);
      rewardUsd = aero.get(AERO_BASE) ?? null;
      if (rewardUsd !== null) notes.push("xAERO has no GeckoTerminal price, so staked APR uses the Base AERO price.");
    }
  } catch (error) {
    notes.push(error instanceof Refused ? "Token prices were refused." : "Token prices failed.");
  }
  const geckoMissing = usd0 === null || usd1 === null;
  const previous = lastGood.get(key) ?? null;
  const filled = fillMissingPrices(
    {
      usd0: usd0 ?? lastTokenUsd.get(saved.token0.address.toLowerCase()) ?? recalledTokenUsd(saved.token0.address),
      usd1: usd1 ?? lastTokenUsd.get(saved.token1.address.toLowerCase()) ?? recalledTokenUsd(saved.token1.address),
      rewardUsd: rewardUsd ?? (rewardToken ? lastTokenUsd.get(rewardToken.toLowerCase()) ?? recalledTokenUsd(rewardToken) : null),
    },
    previous,
  );
  usd0 = filled.usd0;
  usd1 = filled.usd1;
  rewardUsd = filled.rewardUsd;
  if (geckoMissing && usd0 !== null && usd1 !== null) notes.push("Token prices fell back to the last good read.");
  try {
    volume24hUsd = await poolVolume(saved.chain, saved.pool);
    if (volume24hUsd !== null) volumeSource = "geckoterminal.h24";
  } catch {
    notes.push("24h volume was refused.");
  }
  if (volume24hUsd === null && candleVolumeUsd !== null) {
    volume24hUsd = candleVolumeUsd;
    volumeSource = "candles";
    notes.push("24h volume fell back to the loaded candles.");
  }

  const native = usd0 !== null && saved.token0.symbol.includes("ETH") ? usd0 : usd1 !== null && saved.token1.symbol.includes("ETH") ? usd1 : null;
  const data: SimulateState = {
    chain: saved.chain,
    pool: saved.pool,
    kind: "cl",
    block: Number(block),
    fetchedAt: new Date().toISOString(),
    sqrtPriceX96: slot.sqrt.toString(),
    tick: slot.tick,
    price: pairPrice({ sqrt: slot.sqrt }, saved.token0.decimals, saved.token1.decimals),
    tickSpacing: Number(tickSpacing),
    feePips: Number(fee),
    unstakedFeePips: unstakedFee === null ? 0 : Number(unstakedFee),
    liquidity: liquidity.toString(),
    gauge,
    stakedLiquidity: staked === null ? null : staked.toString(),
    rewardRatePerSecond: rate === null || rewardDecimals === null ? null : (Number(rate) / 10 ** rewardDecimals).toString(),
    rewardRateSource: rateSource,
    rewardToken,
    rewardSymbol,
    rewardDecimals,
    rewardUsd,
    usd0,
    usd1,
    volume24hUsd,
    volumeSource,
    gasPriceWei: gasPrice.toString(),
    gasUsd: native === null ? null : gasUsd(gasPrice, native),
    notes,
  };
  if (shouldCacheSimulate(data)) {
    cache.set(key, { at: Date.now(), data });
    lastGood.set(key, data);
    if (usd0 !== null) {
      lastTokenUsd.set(saved.token0.address.toLowerCase(), usd0);
      rememberTokenUsd(saved.token0.address, usd0);
    }
    if (usd1 !== null) {
      lastTokenUsd.set(saved.token1.address.toLowerCase(), usd1);
      rememberTokenUsd(saved.token1.address, usd1);
    }
    if (rewardToken && rewardUsd !== null) {
      lastTokenUsd.set(rewardToken.toLowerCase(), rewardUsd);
      rememberTokenUsd(rewardToken, rewardUsd);
    }
  }
  return data;
}
