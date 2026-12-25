import assert from "node:assert/strict";
import { test } from "node:test";
import { priceDecimals } from "../lib/priceFormat";

test("a price step stays under 0.01% of the price, for the smallest and the largest pair", () => {
  for (const price of [0.000261, 0.00124, 0.0392, 0.4085, 1.07, 11.1, 235_381, 4_369_451]) {
    const step = 10 ** -priceDecimals(price);
    assert.ok(step / price <= 1e-4, `${price}: step ${step}`);
  }
});

test("a price near 11 keeps its four decimals", () => {
  assert.equal(priceDecimals(11.0991), 4);
});
