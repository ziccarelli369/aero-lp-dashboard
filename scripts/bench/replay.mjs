/**
 * Preload for `next start`: serves GeckoTerminal and Base chain replies from disk, so two
 * versions of the app are timed against the same data, latency and refusals.
 *
 *   NODE_OPTIONS="--import ./scripts/bench/replay.mjs" REPLAY_DIR=/tmp/replay npx next start
 *
 * A reply that is not on disk yet is fetched once and kept. REFUSE=n answers every nth
 * GeckoTerminal call with the 429 seen live (empty body, retry-after: 0). REPLAY_LOG gets one line per call.
 * While the file named by REPLAY_FAIL holds "gecko" or "rpc", every call to that service fails.
 * "prices" refuses only GeckoTerminal's token prices.
 * "decimals" and "owner" fail single contract reads of that name.
 * "batch" fails only the large chain requests, as a public node does when it refuses a big multicall.
 * REPLAY_CLOCK is a file with a number of milliseconds to add to the server's clock, to expire its caches.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const DIR = process.env.REPLAY_DIR;
const REFUSE = Number(process.env.REFUSE ?? 0);
const LOG = process.env.REPLAY_LOG;
const GECKO_MS = Number(process.env.GECKO_MS ?? 350);
const RPC_MS = Number(process.env.RPC_MS ?? 80);

if (DIR) {
  mkdirSync(DIR, { recursive: true });
  const real = globalThis.fetch;
  const started = Date.now();
  let geckoCalls = 0;
  const clock = process.env.REPLAY_CLOCK;
  if (clock) {
    const now = Date.now.bind(Date);
    Date.now = () => now() + Number(readFileSync(clock, "utf8") || 0);
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const log = (line) => LOG && appendFileSync(LOG, `${Date.now() - started} ${line}\n`);

  const failing = (service) => {
    const file = process.env.REPLAY_FAIL;
    return Boolean(file) && existsSync(file) && readFileSync(file, "utf8").includes(service);
  };

  const recorded = async (key, url, init) => {
    const file = path.join(DIR, `${createHash("sha1").update(key).digest("hex")}.json`);
    if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
    for (let attempt = 0; attempt < 60; attempt++) {
      const res = await real(url, init);
      if (res.status === 429) {
        await sleep(2500);
        continue;
      }
      const body = await res.json();
      if (res.ok && !body.error?.code?.toString().startsWith("-32005")) writeFileSync(file, JSON.stringify(body));
      log(`RECORD ${key.slice(0, 160)}`);
      return body;
    }
    throw new Error(`could not record ${key.slice(0, 120)}`);
  };

  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (url.startsWith("https://api.geckoterminal.com/")) {
      const parsed = new URL(url);
      geckoCalls += 1;
      const refused = failing("gecko") || (failing("prices") && parsed.pathname.includes("token_price")) || (REFUSE > 0 && geckoCalls % REFUSE === 0);
      log(`gecko ${refused ? 429 : 200} ${parsed.pathname.replace("/api/v2/networks/", "")}${parsed.search}`);
      if (refused) {
        await sleep(60);
        return new Response("", { status: 429, headers: { "retry-after": "0" } });
      }
      // One recording of 1000 candles answers every smaller limit.
      const limit = Number(parsed.searchParams.get("limit") ?? 0);
      if (limit) parsed.searchParams.set("limit", "1000");
      const body = await recorded(parsed.href, parsed.href, init);
      await sleep(GECKO_MS);
      const rows = body.data?.attributes?.ohlcv_list;
      if (rows && limit) body.data.attributes.ohlcv_list = rows.slice(0, limit);
      return Response.json(body);
    }
    if (init?.method === "POST" && typeof init.body === "string" && init.body.includes('"jsonrpc"')) {
      const request = JSON.parse(init.body);
      const list = Array.isArray(request) ? request : [request];
      log(`rpc ${list.map((item) => item.method).join(",")}`);
      const selector = { decimals: "0x313ce567", owner: "0x6352211e" };
      if (Object.entries(selector).some(([name, data]) => failing(name) && init.body.includes(`"data":"${data}`))) return new Response("", { status: 503 });
      if (failing("rpc") || (failing("batch") && init.body.length > 2500)) return new Response("", { status: 503 });
      const answers = await Promise.all(
        list.map(async (item) => {
          const key = JSON.stringify([item.method, item.params ?? []]);
          const body = await recorded(key, url, { ...init, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: item.method, params: item.params }) });
          return { ...body, id: item.id };
        }),
      );
      await sleep(RPC_MS);
      return Response.json(Array.isArray(request) ? answers : answers[0]);
    }
    return real(input, init);
  };
}
