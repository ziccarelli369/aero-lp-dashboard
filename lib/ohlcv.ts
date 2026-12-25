import { CHAINS, REFRESH_MS, type ChainId } from "./chains";
import { askGecko } from "./gecko";
import type { Candle, OhlcvResponse, TimeframeId } from "./types";

const DAY = 86_400;
const WEEK = 7 * DAY;
/** First Monday 00:00 UTC after the epoch (1970-01-05). */
const FIRST_MONDAY = 4 * DAY;

type Direct = { path: "minute" | "hour" | "day"; aggregate: number; seconds: number };
type Rolled = { from: "1D"; span: number; align: "epoch" | "monday" };

export const TIMEFRAMES: Record<TimeframeId, { label: TimeframeId } & (Direct | Rolled)> = {
  "1m": { label: "1m", path: "minute", aggregate: 1, seconds: 60 },
  "5m": { label: "5m", path: "minute", aggregate: 5, seconds: 300 },
  "15m": { label: "15m", path: "minute", aggregate: 15, seconds: 900 },
  "1h": { label: "1h", path: "hour", aggregate: 1, seconds: 3600 },
  "4h": { label: "4h", path: "hour", aggregate: 4, seconds: 4 * 3600 },
  "1D": { label: "1D", path: "day", aggregate: 1, seconds: DAY },
  "3D": { label: "3D", from: "1D", span: 3 * DAY, align: "epoch" },
  "1W": { label: "1W", from: "1D", span: WEEK, align: "monday" },
};

export const REQUIRED_TIMEFRAMES: TimeframeId[] = ["1h", "4h", "1D", "3D", "1W"];

const POOL = /^0x[a-fA-F0-9]{40}$/;

export function assertPool(pool: string): `0x${string}` {
  if (!POOL.test(pool)) throw new Error("Pool must be a 0x address.");
  return pool as `0x${string}`;
}

export function bucketStart(time: number, spec: Rolled): number {
  if (spec.align === "monday") return Math.floor((time - FIRST_MONDAY) / WEEK) * WEEK + FIRST_MONDAY;
  return Math.floor(time / spec.span) * spec.span;
}

/** Group finer candles into a higher timeframe. The bucket time is the period open. */
export function aggregateCandles(candles: Candle[], spec: Direct | Rolled): Candle[] {
  const groups = new Map<number, Candle>();
  for (const candle of candles) {
    const time = "from" in spec ? bucketStart(candle.time, spec) : candle.time - (candle.time % spec.seconds);
    const group = groups.get(time);
    if (!group) {
      groups.set(time, { ...candle, time });
      continue;
    }
    group.high = Math.max(group.high, candle.high);
    group.low = Math.min(group.low, candle.low);
    group.close = candle.close;
    group.volume += candle.volume;
  }
  return [...groups.values()].sort((a, b) => a.time - b.time);
}

/** The most GeckoTerminal gives in one reply. A smaller limit costs the same call. */
const MOST = 1000;

type Series = { candles: Candle[]; base: string; quote: string; baseToken: string | null; fetchedAt: string };
const cache = new Map<string, { at: number; series: Series }>();
const inflight = new Map<string, Promise<Series>>();

async function gecko(chain: ChainId, pool: string, path: Direct["path"], aggregate: number, ahead: boolean): Promise<Series> {
  const url =
    `https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].geckoNetwork}/pools/${pool}/ohlcv/${path}` +
    `?aggregate=${aggregate}&limit=${MOST}&currency=token`;
  const res = await askGecko(url, ahead);
  if (!res.ok) throw new Error(`GeckoTerminal responded ${res.status} for ${path}/${aggregate}`);
  const body = (await res.json()) as {
    data?: { attributes?: { ohlcv_list?: number[][] } };
    meta?: { base?: { symbol?: string; address?: string }; quote?: { symbol?: string } };
  };
  const rows = body.data?.attributes?.ohlcv_list;
  if (!rows) throw new Error("GeckoTerminal answered without a candle list.");
  const candles = rows
    .slice()
    .reverse()
    .map((row) => ({
      time: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }))
    .filter((candle) => Number.isFinite(candle.time) && candle.close > 0);
  return {
    candles,
    base: body.meta?.base?.symbol ?? "base",
    quote: body.meta?.quote?.symbol ?? "quote",
    baseToken: body.meta?.base?.address ?? null,
    fetchedAt: new Date().toISOString(),
  };
}

const seriesKey = (chain: ChainId, pool: string, spec: Direct) => `${chain}:${pool.toLowerCase()}:${spec.path}:${spec.aggregate}`;

/** One upstream series per pool and candle size. 1D, 3D and 1W share the daily one. */
function series(chain: ChainId, pool: string, spec: Direct, fresh: boolean, ahead: boolean): Promise<Series> {
  const key = seriesKey(chain, pool, spec);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (fresh ? 5_000 : REFRESH_MS)) return Promise.resolve(hit.series);
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = gecko(chain, pool, spec.path, spec.aggregate, ahead)
    .then((read) => {
      cache.set(key, { at: Date.now(), series: read });
      return read;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

const respond = (pool: string, timeframe: TimeframeId, read: Series, candles: Candle[]): OhlcvResponse => ({
  pool,
  pairLabel: `${read.base}/${read.quote}`,
  priceUnit: `${read.quote} per ${read.base}`,
  baseToken: read.baseToken,
  timeframe,
  builtFrom: null,
  source: "geckoterminal",
  fetchedAt: read.fetchedAt,
  candles,
});

/** Coarsest first: it reaches furthest back. */
const FINER: TimeframeId[] = ["4h", "1h", "15m", "5m", "1m"];

/**
 * A higher timeframe computed from candles that are already here, without asking GeckoTerminal.
 * It reaches back only as far as those candles. Null when there is nothing to build from.
 */
export function buildOhlcv(pool: string, timeframe: TimeframeId, chain: ChainId = "base"): OhlcvResponse | null {
  const address = assertPool(pool);
  const spec = TIMEFRAMES[timeframe];
  const size = "from" in spec ? spec.span : spec.seconds;
  for (const id of FINER) {
    const finer = TIMEFRAMES[id] as Direct;
    if (finer.seconds >= size) continue;
    const hit = cache.get(seriesKey(chain, address, finer));
    if (!hit || Date.now() - hit.at > 2 * REFRESH_MS) continue;
    const built = aggregateCandles(hit.series.candles, spec);
    // The first period is cut off, unless the pool's whole life is here.
    const candles = hit.series.candles.length < MOST ? built : built.slice(1);
    if (candles.length > 1) return { ...respond(address, timeframe, hit.series, candles.slice(-500)), builtFrom: id };
  }
  return null;
}

export async function loadOhlcv(pool: string, timeframe: TimeframeId, limit = 500, fresh = false, chain: ChainId = "base", ahead = false): Promise<OhlcvResponse> {
  const address = assertPool(pool);
  const capped = Math.min(Math.max(limit, 20), MOST);
  const spec = TIMEFRAMES[timeframe];
  const read = await series(chain, address, "from" in spec ? (TIMEFRAMES[spec.from] as Direct) : spec, fresh, ahead);
  const candles = "from" in spec ? aggregateCandles(read.candles, spec) : read.candles;
  return respond(address, timeframe, read, candles.slice(-capped));
}
