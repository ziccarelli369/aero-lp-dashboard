import assert from "node:assert/strict";
import { test } from "node:test";
import { formatUsd, positionTitle, positionValue } from "../lib/usd";

test("position value is the token amounts times the USD prices", () => {
  assert.equal(positionValue(0.25, 2, 1400, 180), 0.25 * 1400 + 2 * 180);
  assert.equal(positionValue(0, 0, 1400, 180), 0);
});

test("a position is named with its dollar value", () => {
  assert.equal(formatUsd(1484.46), "$1,484");
  assert.equal(positionTitle(100001, 1484.46), "#100001 · $1,484");
  assert.equal(positionTitle(null, 12.5), "LP · $12.50");
  assert.equal(positionTitle(100001, null), "#100001");
});
