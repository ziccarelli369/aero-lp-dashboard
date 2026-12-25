import { getPositions } from "../../../lib/positions";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const wallet = url.searchParams.get("wallet")?.trim() ?? "";
  const fresh = url.searchParams.get("fresh") === "1";
  if (!wallet) {
    return Response.json({ error: "Wallet query parameter is required." }, { status: 400, headers: { "cache-control": "no-store" } });
  }
  try {
    const data = await getPositions(wallet, fresh);
    return Response.json(data, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read positions.";
    return Response.json({ error: message }, { status: 400, headers: { "cache-control": "no-store" } });
  }
}
