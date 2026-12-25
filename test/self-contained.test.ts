import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const ROOTS = ["app", "components", "lib", "scripts", "vendor"];
const SKIP = new Set(["node_modules", ".next", "proof"]);

function files(dir: string, out: string[] = []): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) files(full, out);
    else if (/\.(ts|tsx|js|mjs|css|json)$/.test(name) && name !== "package-lock.json") out.push(full);
  }
  return out;
}

test("the public app has no private indicator module and no default wallet", () => {
  assert.equal(existsSync("oracle"), false);
  assert.equal(
    readdirSync("lib").some((name) => name.toLowerCase().includes("algo")),
    false,
  );
  const chains = readFileSync("lib/chains.ts", "utf8");
  assert.doesNotMatch(chains, /DEFAULT_WALLET/);
  const dashboard = readFileSync("components/Dashboard.tsx", "utf8");
  assert.match(dashboard, /useState<string>\(""\)/);
  assert.match(dashboard, /Paste any Base or Robinhood Chain wallet \(0x\.\.\.\)/);
});

test("the positions API requires a wallet query parameter", () => {
  const route = readFileSync("app/api/positions/route.ts", "utf8");
  assert.match(route, /Wallet query parameter is required/);
  assert.doesNotMatch(route, /DEFAULT_WALLET/);
});

test("source files do not hardcode a 40-byte owner address as the default wallet", () => {
  const hits: string[] = [];
  for (const root of ROOTS) {
    for (const file of files(root)) {
      const text = readFileSync(file, "utf8");
      if (/DEFAULT_WALLET/.test(text)) hits.push(file);
    }
  }
  assert.deepEqual(hits, []);
});
