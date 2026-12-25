/**
 * Open Aero CL positions on Base, read from the chain.
 * NFTs sitting in the wallet, plus NFTs staked in Slipstream gauges
 * (CLGauge.stakedValues). Range prices are token1 per token0 from the ticks.
 */
import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  ExecutionRevertedError,
  HttpRequestError,
  RpcRequestError,
  TimeoutError,
  encodeFunctionData,
  getAddress,
  parseAbi,
  type Address,
  type PublicClient,
} from "viem";
import { baseClient, ZERO } from "./rpc";
import type { LpPosition, PositionsResponse } from "./types";
import { rememberTokenUsd } from "./simulateCache";
import { positionValue, tokenUsd, unfinished } from "./usd";
import { amountsForLiquidity, gasUsd, getSqrtRatioAtTick, tickFromPrice } from "./simulator";

const NPM = "0x4857DB576eE0e45F10525eC59527BfD10beeC60b" as Address;
const FACTORY = "0x9CB220581b91b0C83223012FE69688b92aD07a76" as Address;
const V2 = [
  { name: "aero-stable", addr: "0x78589E876edcEbdce72ee3436ab3c9AD3a7cEF2D" as Address },
  { name: "aero-volatile", addr: "0x8E6a9FCd1d638CC760Ffba397605Fe3355dE76D2" as Address },
];
const OTHER_NPMS = [
  "0xe1f8cd9AC4e4A65F54f38a5CdAfCA44f6dD68b53",
  "0xa990C6a764b73BF43cee5Bb40339c3322FB9D55F",
  "0x827922686190790b37229fd06084350E74485b72",
] as Address[];

const WALLET = /^0x[a-fA-F0-9]{40}$/;
const LIST_MS = 6 * 60 * 60 * 1000;

const npmAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function tokenOfOwnerByIndex(address,uint256) view returns (uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function positions(uint256) view returns (uint96,address,address,address,int24,int24,int24,uint128,uint256,uint256,uint128,uint128)",
  "function factory() view returns (address)",
]);
const factoryAbi = parseAbi([
  "function allPoolsLength() view returns (uint256)",
  "function allPools(uint256) view returns (address)",
  "function getPool(address,address,int24) view returns (address)",
]);
const ercAbi = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function gauge() view returns (address)",
  "function stakedValues(address) view returns (uint256[])",
  "function getAmountOut(uint256,address) view returns (uint256)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)",
]);

const WETH = "0x4200000000000000000000000000000000000006";

export const pairAbi = parseAbi(["function getReserves() view returns (uint256,uint256,uint256)"]);
const slot0Data = encodeFunctionData({ abi: parseAbi(["function slot0()"]), functionName: "slot0" });

type Draft = LpPosition & { token0: Address; token1: Address };

type Call = { address: Address; abi: typeof npmAbi | typeof factoryAbi | typeof ercAbi; functionName: string; args?: readonly unknown[] };
type Row = { status: "success"; result: unknown } | { status: "failure"; error: Error };

/** The contract itself said no. Any other failure is a read that did not get through, and says nothing about the contract. */
const reverted = (error: unknown) =>
  error instanceof BaseError && Boolean(error.walk((cause) => cause instanceof ContractFunctionRevertedError || cause instanceof ContractFunctionZeroDataError || cause instanceof ExecutionRevertedError));

/** Calls in one multicall. viem would otherwise split them again, every 1,024 bytes. */
const BATCH = 300;

const unanswered = (error: unknown) =>
  error instanceof BaseError && Boolean(error.walk((cause) => cause instanceof HttpRequestError || cause instanceof TimeoutError || cause instanceof RpcRequestError));

/**
 * A contract that has no answer is a normal failed row. A request that never got through is not: it could hide a position.
 * It is asked once more, then `onMiss` is told.
 */
async function many(client: PublicClient, calls: Call[], onMiss: () => void): Promise<Row[]> {
  const parts: Call[][] = [];
  for (let i = 0; i < calls.length; i += BATCH) parts.push(calls.slice(i, i + BATCH));
  const rows = await Promise.all(
    parts.map(async (part) => {
      const read = async () => (await client.multicall({ contracts: part as never, allowFailure: true, batchSize: 0 })) as Row[];
      const missed = (found: Row[]) => found.some((row) => row.status === "failure" && unanswered(row.error));
      let found = await read();
      if (missed(found)) found = await read();
      if (missed(found)) onMiss();
      return found;
    }),
  );
  return rows.flat();
}

/** token1 per token0, the pool's own pair ratio. */
export function pairPrice(tickOrSqrt: { tick: number } | { sqrt: bigint }, decimals0: number, decimals1: number): number {
  const scale = 10 ** (decimals0 - decimals1);
  if ("tick" in tickOrSqrt) return 1.0001 ** tickOrSqrt.tick * scale;
  const sqrt = Number(tickOrSqrt.sqrt) / 2 ** 96;
  return sqrt * sqrt * scale;
}

export async function readSlot0(client: PublicClient, pool: Address, blockNumber?: bigint) {
  const res = await client.call({ to: pool, data: slot0Data, blockNumber });
  const hex = (res.data ?? "0x").slice(2);
  if (hex.length < 128) throw new Error("short slot0");
  return {
    sqrt: BigInt("0x" + hex.slice(0, 64)),
    tick: Number(BigInt.asIntN(24, BigInt("0x" + hex.slice(64, 128)))),
  };
}

const tokens = new Map<string, { symbol: string; decimals: number }>();
async function tokenMeta(client: PublicClient, addr: Address) {
  const key = addr.toLowerCase();
  const hit = tokens.get(key);
  if (hit) return hit;
  // Decimals set every price and amount, so a failed read stops here. A symbol is only a name.
  const decimals = Number(await client.readContract({ address: addr, abi: ercAbi, functionName: "decimals" }));
  const symbol = await client.readContract({ address: addr, abi: ercAbi, functionName: "symbol" }).catch((error: unknown) => {
    if (unanswered(error) && !reverted(error)) throw error;
    return addr.slice(0, 6); // bytes32 symbols stay abbreviated
  });
  const meta = { symbol, decimals };
  tokens.set(key, meta);
  return meta;
}

type GaugeRow = { pool: Address; gauge: Address | null };
const lists = new Map<string, { at: number; rows: GaugeRow[] }>();

async function poolGauges(client: PublicClient, factory: Address, onMiss: () => void): Promise<GaugeRow[]> {
  const key = factory.toLowerCase();
  const hit = lists.get(key);
  if (hit && Date.now() - hit.at < LIST_MS) return hit.rows;
  const length = Number(await client.readContract({ address: factory, abi: factoryAbi, functionName: "allPoolsLength" }));
  let whole = true;
  const miss = () => {
    whole = false;
    onMiss();
  };
  const calls: Call[] = [];
  for (let i = 0; i < length; i++) calls.push({ address: factory, abi: factoryAbi, functionName: "allPools", args: [BigInt(i)] });
  const pools: Address[] = [];
  for (const res of await many(client, calls, miss)) if (res.status === "success") pools.push(res.result as Address);
  const gauges = await many(client, pools.map((pool) => ({ address: pool, abi: ercAbi, functionName: "gauge" })), miss);
  const rows: GaugeRow[] = pools.map((pool, i) => {
    const res = gauges[i];
    const gauge = res?.status === "success" ? (res.result as Address) : null;
    return { pool, gauge: gauge && gauge.toLowerCase() !== ZERO ? gauge : null };
  });
  if (whole) lists.set(key, { at: Date.now(), rows });
  return rows;
}

const entryCache = new Map<string, number | null>();

async function entryAtMint(client: PublicClient, npm: Address, pool: Address, tokenId: bigint, d0: number, d1: number) {
  const key = `${npm}:${tokenId}`;
  if (entryCache.has(key)) return entryCache.get(key) ?? null;
  const exists = async (block: bigint) => {
    try {
      await client.readContract({ address: npm, abi: npmAbi, functionName: "ownerOf", args: [tokenId], blockNumber: block });
      return true;
    } catch (error) {
      if (reverted(error)) return false;
      throw error;
    }
  };
  const head = await client.getBlockNumber();
  if (!(await exists(head))) {
    entryCache.set(key, null);
    return null;
  }
  let cursor = head;
  let step = 20_000n;
  let missing: bigint | null = null;
  for (let i = 0; i < 24 && cursor > 1n; i++) {
    const prev = cursor > step ? cursor - step : 1n;
    if (await exists(prev)) {
      cursor = prev;
      step *= 2n;
    } else {
      missing = prev;
      break;
    }
  }
  if (missing === null) {
    entryCache.set(key, null);
    return null;
  }
  let lo = missing;
  let hi = cursor;
  while (lo + 1n < hi) {
    const mid = (lo + hi) / 2n;
    if (await exists(mid)) hi = mid;
    else lo = mid;
  }
  const slot = await readSlot0(client, pool, hi);
  const price = pairPrice({ sqrt: slot.sqrt }, d0, d1);
  entryCache.set(key, price);
  return price;
}

function amounts(liquidity: bigint, tickLower: number, tickUpper: number, sqrtPrice: number, d0: number, d1: number) {
  const sa = 1.0001 ** (tickLower / 2);
  const sb = 1.0001 ** (tickUpper / 2);
  const sp = Math.min(Math.max(sqrtPrice, sa), sb);
  const liq = Number(liquidity);
  return {
    amount0: (liq * (1 / sp - 1 / sb)) / 10 ** d0,
    amount1: (liq * (sp - sa)) / 10 ** d1,
  };
}

async function describeCl(client: PublicClient, npm: Address, tokenId: bigint, staked: boolean): Promise<Draft | null> {
  const pos = await client.readContract({ address: npm, abi: npmAbi, functionName: "positions", args: [tokenId] });
  const token0 = getAddress(pos[2]);
  const token1 = getAddress(pos[3]);
  const spacing = pos[4];
  const tickLower = pos[5];
  const tickUpper = pos[6];
  const liquidity = pos[7];
  if (liquidity === 0n) return null;
  const [meta0, meta1, factory] = await Promise.all([
    tokenMeta(client, token0),
    tokenMeta(client, token1),
    client.readContract({ address: npm, abi: npmAbi, functionName: "factory" }),
  ]);
  const pool = getAddress(
    await client.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "getPool",
      args: [token0, token1, spacing],
    }),
  );
  if (pool.toLowerCase() === ZERO) return null;
  const slot = await readSlot0(client, pool);
  const price = pairPrice({ sqrt: slot.sqrt }, meta0.decimals, meta1.decimals);
  const lower = pairPrice({ tick: tickLower }, meta0.decimals, meta1.decimals);
  const upper = pairPrice({ tick: tickUpper }, meta0.decimals, meta1.decimals);
  const entry = await entryAtMint(client, npm, pool, tokenId, meta0.decimals, meta1.decimals).catch(() => null);
  const held = amounts(liquidity, tickLower, tickUpper, Number(slot.sqrt) / 2 ** 96, meta0.decimals, meta1.decimals);
  const fees0 = Number(pos[10]) / 10 ** meta0.decimals;
  const fees1 = Number(pos[11]) / 10 ** meta1.decimals;
  let entryAmount0: number | null = null;
  let entryAmount1: number | null = null;
  if (entry !== null && entry > 0) {
    const entryTick = Math.min(tickUpper, Math.max(tickLower, tickFromPrice(entry, meta0.decimals, meta1.decimals)));
    const opened = amountsForLiquidity(liquidity, getSqrtRatioAtTick(entryTick), tickLower, tickUpper, meta0.decimals, meta1.decimals);
    entryAmount0 = opened.amount0;
    entryAmount1 = opened.amount1;
  }
  const [feePips, poolLiquidity] = await Promise.all([
    client.readContract({ address: pool, abi: ercAbi, functionName: "fee" }).then(Number).catch(() => null),
    client.readContract({ address: pool, abi: ercAbi, functionName: "liquidity" }).then((value) => value.toString()).catch(() => null),
  ]);
  return {
    id: `base:cl:${tokenId}`,
    tokenId: Number(tokenId),
    pool,
    staked,
    kind: "cl",
    pairLabel: `${meta0.symbol}/${meta1.symbol}`,
    priceUnit: `${meta1.symbol} per ${meta0.symbol}`,
    symbol0: meta0.symbol,
    symbol1: meta1.symbol,
    inRange: tickLower <= slot.tick && slot.tick < tickUpper,
    price,
    lower: Math.min(lower, upper),
    upper: Math.max(lower, upper),
    entry,
    amount0: held.amount0 + fees0,
    amount1: held.amount1 + fees1,
    valueUsd: null,
    liquidity: liquidity.toString(),
    tickLower,
    tickUpper,
    decimals0: meta0.decimals,
    decimals1: meta1.decimals,
    entryAmount0,
    entryAmount1,
    fees0,
    fees1,
    feePips,
    poolLiquidity,
    token0,
    token1,
  };
}

async function describeBasic(client: PublicClient, pool: Address, unstaked: bigint, staked: bigint, _factory: string): Promise<Draft | null> {
  if (unstaked === 0n && staked === 0n) return null;
  const [token0, token1] = await Promise.all([
    client.readContract({ address: pool, abi: ercAbi, functionName: "token0" }).then((a) => getAddress(a)),
    client.readContract({ address: pool, abi: ercAbi, functionName: "token1" }).then((a) => getAddress(a)),
  ]);
  const [meta0, meta1] = await Promise.all([tokenMeta(client, token0), tokenMeta(client, token1)]);
  const [out, reserves, supply] = await Promise.all([
    client.readContract({ address: pool, abi: ercAbi, functionName: "getAmountOut", args: [10n ** BigInt(meta0.decimals), token0] }),
    client.readContract({ address: pool, abi: pairAbi, functionName: "getReserves" }),
    client.readContract({ address: pool, abi: ercAbi, functionName: "totalSupply" }),
  ]);
  const price = Number(out) / 10 ** meta1.decimals;
  const lp = unstaked + staked;
  const amount0 = supply > 0n ? Number((lp * reserves[0]) / supply) / 10 ** meta0.decimals : 0;
  const amount1 = supply > 0n ? Number((lp * reserves[1]) / supply) / 10 ** meta1.decimals : 0;
  return {
    id: `base:basic:${pool.toLowerCase()}`,
    tokenId: null,
    pool,
    staked: staked > 0n,
    kind: "basic",
    pairLabel: `${meta0.symbol}/${meta1.symbol}`,
    priceUnit: `${meta1.symbol} per ${meta0.symbol}`,
    symbol0: meta0.symbol,
    symbol1: meta1.symbol,
    inRange: null,
    price,
    lower: null,
    upper: null,
    entry: null,
    amount0,
    amount1,
    valueUsd: null,
    token0,
    token1,
  };
}

async function nftsOf(client: PublicClient, npm: Address, wallet: Address, onMiss: () => void) {
  const balance = await client.readContract({ address: npm, abi: npmAbi, functionName: "balanceOf", args: [wallet] });
  const count = Math.min(Number(balance), 200);
  if (count <= 0) return [];
  const calls: Call[] = [];
  for (let i = 0; i < count; i++) {
    calls.push({ address: npm, abi: npmAbi, functionName: "tokenOfOwnerByIndex", args: [wallet, BigInt(i)] });
  }
  const ids: bigint[] = [];
  for (const res of await many(client, calls, onMiss)) if (res.status === "success") ids.push(res.result as bigint);
  return ids;
}

export function parseWallet(input: string): Address {
  const trimmed = input.trim();
  if (!WALLET.test(trimmed)) throw new Error("Wallet must be a 0x address (40 hex digits).");
  return getAddress(trimmed);
}

export async function loadPositions(wallet: Address): Promise<PositionsResponse> {
  const client = baseClient();
  const block = Number(await client.getBlockNumber());
  const notes: string[] = [];
  let incomplete = false;
  const miss = () => {
    incomplete = true;
  };
  const found = new Map<string, { npm: Address; id: bigint; staked: boolean }>();

  const stakedIds = async () => {
    const gauges = (await poolGauges(client, FACTORY, miss)).filter((row): row is { pool: Address; gauge: Address } => row.gauge !== null);
    const staked = await many(
      client,
      gauges.map((row) => ({ address: row.gauge, abi: ercAbi, functionName: "stakedValues", args: [wallet] })),
      miss,
    );
    return staked.flatMap((res) => (res.status === "success" && Array.isArray(res.result) ? (res.result as bigint[]) : []));
  };
  const heldIds = async (npm: Address) => {
    try {
      return await nftsOf(client, npm, wallet, miss);
    } catch {
      notes.push(`${npm.slice(0, 8)} balanceOf failed`);
      miss();
      return [];
    }
  };
  const readCl = async () => {
    const managers = [NPM, ...OTHER_NPMS];
    const [staked, ...held] = await Promise.all([stakedIds(), ...managers.map(heldIds)]);
    for (const id of staked) found.set(id.toString(), { npm: NPM, id, staked: true });
    managers.forEach((npm, i) => {
      for (const id of held[i]) if (!found.has(id.toString())) found.set(id.toString(), { npm, id, staked: false });
    });
    const rows = await Promise.all(
      [...found.values()].map((hit) =>
        describeCl(client, hit.npm, hit.id, hit.staked).catch((error: unknown) => {
          notes.push(`token ${hit.id}: ${error instanceof Error ? error.message : "failed"}`);
          miss();
          return null;
        }),
      ),
    );
    return rows.filter((row): row is Draft => row !== null);
  };
  const readBasic = async (factory: (typeof V2)[number]) => {
    const rows = await poolGauges(client, factory.addr, miss);
    const gauged = rows.flatMap((row) => (row.gauge ? [row] : []));
    const [bals, stakes] = await Promise.all([
      many(client, rows.map((row) => ({ address: row.pool, abi: ercAbi, functionName: "balanceOf", args: [wallet] })), miss),
      many(client, gauged.map((row) => ({ address: row.gauge as Address, abi: ercAbi, functionName: "balanceOf", args: [wallet] })), miss),
    ]);
    const amount = (res: Row | undefined) => (res?.status === "success" && typeof res.result === "bigint" ? res.result : 0n);
    const stakedLp = new Map(gauged.map((row, i) => [row.pool, amount(stakes[i])]));
    const described = await Promise.all(
      rows.map((row, i) =>
        describeBasic(client, row.pool, amount(bals[i]), stakedLp.get(row.pool) ?? 0n, factory.name).catch(() => {
          miss();
          return null;
        }),
      ),
    );
    return described.filter((row): row is Draft => row !== null);
  };
  const [cl, ...basics] = await Promise.all([readCl(), ...V2.map(readBasic)]);

  const drafts = [...cl, ...basics.flat()].sort((a, b) => (a.tokenId ?? 0) - (b.tokenId ?? 0));
  let usd = new Map<string, number>();
  let pricesRefused = false;
  try {
    usd = await tokenUsd(drafts.flatMap((row) => [row.token0, row.token1]));
    for (const [address, price] of usd) rememberTokenUsd(address, price);
  } catch (error) {
    pricesRefused = true;
    notes.push(`No USD value: ${error instanceof Error ? error.message : "token prices failed"}`);
  }
  let gasPrice: bigint | null = null;
  try {
    gasPrice = await client.getGasPrice();
  } catch {
    gasPrice = null;
  }
  const nativeUsd = usd.get(WETH) ?? null;
  const swapGas = gasPrice !== null && nativeUsd !== null ? gasUsd(gasPrice, nativeUsd) : null;
  const positions: LpPosition[] = drafts.map((row) => {
    const usd0 = usd.get(row.token0.toLowerCase());
    const usd1 = usd.get(row.token1.toLowerCase());
    const valueUsd = usd0 !== undefined && usd1 !== undefined ? positionValue(row.amount0, row.amount1, usd0, usd1) : null;
    const { token0, token1, ...position } = row;
    void token0;
    void token1;
    return { ...position, valueUsd, usd0: usd0 ?? null, usd1: usd1 ?? null, gasUsd: swapGas };
  });
  return {
    wallet,
    block,
    fetchedAt: new Date().toISOString(),
    source: "Base chain: position-manager NFTs and CL gauge stakedValues, plus Aero v2 LP balances",
    positions,
    incomplete,
    pricesRefused,
    notes,
  };
}

const cache = new Map<string, { at: number; data: PositionsResponse }>();
const inflight = new Map<string, Promise<PositionsResponse>>();

export function getPositions(walletInput: string, fresh = false): Promise<PositionsResponse> {
  const wallet = parseWallet(walletInput);
  const key = wallet.toLowerCase();
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < (unfinished(hit.data) ? 5_000 : 60_000)) return Promise.resolve(hit.data);
  if (hit && fresh && Date.now() - hit.at < 5_000) return Promise.resolve(hit.data);
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = loadPositions(wallet)
    .then((data) => {
      cache.set(key, { at: Date.now(), data });
      inflight.delete(key);
      return data;
    })
    .catch((error: unknown) => {
      inflight.delete(key);
      throw error;
    });
  inflight.set(key, job);
  return job;
}
