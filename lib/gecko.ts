/** Waits after a refusal (429). GeckoTerminal sends retry-after: 0 and often answers the very next request. */
const RETRY_MS = [100, 250, 500];

/** After a refusal that outlasts the quick retries, nothing is asked for this long. */
const REST_MS = 2000;

/** GeckoTerminal allows about 30 calls a minute. Loading ahead stops at half, so a click always has room. */
const AHEAD_PER_MINUTE = 15;

/** GeckoTerminal still refuses after the quick retries, or there is no room to load ahead. The page asks again. */
export class Refused extends Error {}

let calls: number[] = [];
let restUntil = 0;

export async function askGecko(url: string, ahead = false): Promise<Response> {
  for (const pause of [...RETRY_MS, null]) {
    if (Date.now() < restUntil) break;
    calls = calls.filter((at) => at > Date.now() - 60_000);
    if (ahead && calls.length >= AHEAD_PER_MINUTE) {
      const oldest = Math.min(...calls);
      const wait = Math.max(50, oldest + 60_000 - Date.now() + 25);
      await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 8_000)));
      calls = calls.filter((at) => at > Date.now() - 60_000);
      if (calls.length >= AHEAD_PER_MINUTE) throw new Refused("No room to load ahead.");
    }
    calls.push(Date.now());
    const res = await fetch(url, {
      headers: { accept: "application/json;version=20230302", "user-agent": "aero-ranges/0.1" },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status !== 429) return res;
    if (pause === null) {
      restUntil = Date.now() + REST_MS;
      break;
    }
    const asked = Number(res.headers.get("retry-after")) * 1000;
    await new Promise((resolve) => setTimeout(resolve, Math.min(2000, Math.max(pause, asked || 0))));
  }
  throw new Refused("GeckoTerminal is refusing requests (429).");
}
