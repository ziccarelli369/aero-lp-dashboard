import { Refused } from "../../../lib/gecko";
import { buildOhlcv, loadOhlcv, TIMEFRAMES } from "../../../lib/ohlcv";
import type { TimeframeId } from "../../../lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const pool = url.searchParams.get("pool") ?? "";
  const timeframe = (url.searchParams.get("timeframe") ?? "1h") as TimeframeId;
  const fresh = url.searchParams.get("fresh") === "1";
  const requested = Number(url.searchParams.get("limit") ?? "500");
  const chain = url.searchParams.get("chain") ?? "base";
  if (chain !== "base" && chain !== "robinhood") {
    return Response.json({ error: "Unknown chain." }, { status: 400 });
  }
  if (!TIMEFRAMES[timeframe]) {
    return Response.json({ error: "Unknown timeframe." }, { status: 400 });
  }
  try {
    if (url.searchParams.get("build") === "1") {
      return Response.json(buildOhlcv(pool, timeframe, chain), { headers: { "cache-control": "no-store" } });
    }
    const ahead = url.searchParams.get("ahead") === "1";
    let lastError: unknown;
    for (let attempt = 0; attempt < (ahead ? 4 : 2); attempt++) {
      try {
        const data = await loadOhlcv(pool, timeframe, Number.isFinite(requested) ? requested : 500, fresh, chain, ahead);
        return Response.json(data, { headers: { "cache-control": "no-store" } });
      } catch (error) {
        lastError = error;
        if (!(error instanceof Refused) || attempt === (ahead ? 3 : 1)) break;
        await new Promise((resolve) => setTimeout(resolve, 2100));
      }
    }
    throw lastError;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read candles.";
    if (url.searchParams.get("ahead") === "1" && error instanceof Refused) {
      return Response.json({ retry: true, error: message }, { headers: { "cache-control": "no-store" } });
    }
    return Response.json({ error: message }, { status: error instanceof Refused ? 503 : 400, headers: { "cache-control": "no-store" } });
  }
}
