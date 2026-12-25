import { readSimulateState } from "../../../lib/simulateState";
import { SAVED_POOLS } from "../../../lib/saved";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const asked = url.searchParams.get("pool")?.toLowerCase();
  const saved = SAVED_POOLS.find((pool) => pool.pool.toLowerCase() === asked);
  if (!saved) return Response.json({ error: "Not a saved pool." }, { status: 400 });
  if (saved.kind !== "cl") return Response.json({ error: "Simulate needs a concentrated-liquidity pool." }, { status: 400 });
  const candleVolume = Number(url.searchParams.get("candleVolumeUsd"));
  try {
    const data = await readSimulateState(saved, Number.isFinite(candleVolume) && candleVolume > 0 ? candleVolume : null);
    return Response.json(data, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read the pool.";
    return Response.json({ error: message }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
