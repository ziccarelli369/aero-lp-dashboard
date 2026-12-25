import { useEffect, useMemo, useState } from "react";
import { answer } from "./answer";
import type { ChainId } from "./chains";
import { repeat } from "./repeat";
import type { OhlcvResponse, TimeframeId } from "./types";

export const frameKey = (pool: string, timeframe: TimeframeId) => `${pool}:${timeframe}`;

/** Waits before asking again after a failed read. The server rests 2 s after a refusal, so sooner is no use. */
const AGAIN_MS = [2100, 4000, 8000, 15_000, 30_000, 60_000];

/** Wait before loading ahead again when there was no room. */
const ROOM_MS = 20_000;

/** The order in which the other timeframes are loaded ahead. 1D, 3D and 1W are one upstream read. */
const AHEAD: TimeframeId[] = ["4h", "1D", "3D", "1W", "1h", "15m", "5m", "1m"];

/**
 * Candles for the pools on screen, read again on every refresh.
 * `failed` holds the reason while the last read of a pool and timeframe has not succeeded.
 */
export function useCandles(chain: ChainId, poolKey: string, timeframe: TimeframeId, limit: number, reload: number, refreshMs: number) {
  const [frames, setFrames] = useState<Record<string, OhlcvResponse>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const seen = useMemo(() => new Set<string>(), []);
  const lastReload = useMemo(() => ({ current: reload }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!poolKey) return;
    let stop = false;
    const force = reload !== lastReload.current;
    lastReload.current = reload;
    const follow = (pool: string) => {
      const key = frameKey(pool, timeframe);
      let fresh = force;
      let failures = 0;
      return repeat(async () => {
        try {
          const response = await fetch(`/api/ohlcv?chain=${chain}&pool=${pool}&timeframe=${timeframe}&limit=${limit}${fresh ? "&fresh=1" : ""}`, { signal: AbortSignal.timeout(20_000) });
          const payload = await answer<OhlcvResponse>(response);
          if (stop) return;
          fresh = false;
          failures = 0;
          seen.add(key);
          setFrames((prev) => ({ ...prev, [key]: payload }));
          setFailed(({ [key]: _, ...rest }) => rest);
        } catch (error) {
          if (stop) return;
          setFailed((prev) => ({ ...prev, [key]: error instanceof Error ? error.message : "Could not read candles." }));
          return AGAIN_MS[Math.min(failures++, AGAIN_MS.length - 1)];
        }
      }, refreshMs);
    };
    // What can be computed from the candles already here is drawn at once. The full read replaces it.
    const build = async (pool: string) => {
      const key = frameKey(pool, timeframe);
      if (seen.has(key)) return;
      const built = await answer<OhlcvResponse>(await fetch(`/api/ohlcv?chain=${chain}&pool=${pool}&timeframe=${timeframe}&build=1`));
      if (!stop) setFrames((prev) => (prev[key] && !prev[key].builtFrom ? prev : { ...prev, [key]: built }));
    };
    for (const pool of poolKey.split(",")) void build(pool).catch(() => undefined);
    const ends = poolKey.split(",").map(follow);
    return () => {
      stop = true;
      for (const end of ends) end();
    };
  }, [chain, poolKey, timeframe, limit, reload, refreshMs, lastReload, seen]);

  // Once the chart has candles, load the other timeframes one by one. Without room it waits: the visible chart goes first.
  const first = poolKey.split(",")[0];
  const ready = Boolean(frames[frameKey(first, timeframe)]);
  useEffect(() => {
    if (!first || !ready) return;
    let stop = false;
    const run = async () => {
      for (const id of AHEAD) {
        if (stop) return;
        const key = frameKey(first, id);
        if (seen.has(key)) continue;
        const ask = () => fetch(`/api/ohlcv?chain=${chain}&pool=${first}&timeframe=${id}&limit=500&ahead=1`);
        let response = await ask();
        let payload = (await response.json()) as OhlcvResponse & { retry?: boolean };
        while (!response.ok || payload.retry) {
          await new Promise((resolve) => setTimeout(resolve, ROOM_MS));
          if (stop) return;
          if (document.visibilityState !== "hidden") {
            response = await ask();
            payload = (await response.json()) as OhlcvResponse & { retry?: boolean };
          }
        }
        seen.add(key);
        setFrames((prev) => (prev[key] && !prev[key].builtFrom ? prev : { ...prev, [key]: payload }));
      }
    };
    void run().catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [chain, first, ready, seen]);

  return { frames, failed };
}
