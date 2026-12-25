import { poolPrice } from "../../../lib/poolPrice";
import { SAVED_POOLS } from "../../../lib/saved";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams.get("pool")?.toLowerCase();
  const saved = SAVED_POOLS.find((pool) => pool.pool.toLowerCase() === asked);
  if (!saved) return Response.json({ error: "Not a saved pool." }, { status: 400 });
  try {
    const price = await poolPrice(saved);
    return Response.json({ price, fetchedAt: new Date().toISOString() }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The chain did not answer." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
