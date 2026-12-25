import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { askGecko, Refused } from "../lib/gecko";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

function answer(...statuses: number[]) {
  let calls = 0;
  globalThis.fetch = async () => new Response("{}", { status: statuses[Math.min(calls++, statuses.length - 1)], headers: { "retry-after": "0" } });
  return () => calls;
}

test("a refusal is asked again within a second", async () => {
  const calls = answer(429, 429, 200);
  const start = Date.now();
  assert.equal((await askGecko("https://example.test")).status, 200);
  assert.equal(calls(), 3);
  assert.ok(Date.now() - start < 1000);
});

test("another error is handed back without a retry", async () => {
  const calls = answer(500);
  assert.equal((await askGecko("https://example.test")).status, 500);
  assert.equal(calls(), 1);
});

test("steady refusal ends in Refused, so the page can say so", async () => {
  const calls = answer(429);
  await assert.rejects(askGecko("https://example.test"), Refused);
  assert.equal(calls(), 4);
  await assert.rejects(askGecko("https://example.test"), Refused);
  assert.equal(calls(), 4, "and nothing is asked during the rest that follows");
});
