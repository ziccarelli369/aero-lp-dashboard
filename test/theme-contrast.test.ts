import assert from "node:assert/strict";
import { test } from "node:test";
import { themeContrastFailures } from "../lib/verify";

test("candles, bands, and range lines clear 3:1 on the chart background", () => {
  assert.deepEqual(themeContrastFailures(), []);
});
