import assert from "node:assert/strict";
import { test } from "node:test";
import { POSITION_FIXTURE } from "../lib/positionFixture";
import { positionMatrix } from "../lib/positionMatrix";
import { priceFromTick } from "../lib/simulator";

function matrixOf(position = POSITION_FIXTURE) {
  return positionMatrix({
    price: position.price,
    amount0: position.amount0,
    amount1: position.amount1,
    liquidity: BigInt(position.liquidity!),
    tickLower: position.tickLower!,
    tickUpper: position.tickUpper!,
    decimals0: position.decimals0!,
    decimals1: position.decimals1!,
    entryAmount0: position.entryAmount0!,
    entryAmount1: position.entryAmount1!,
    fees0: position.fees0 ?? 0,
    fees1: position.fees1 ?? 0,
    usd0: position.usd0 ?? null,
    usd1: position.usd1 ?? null,
    feePips: position.feePips ?? null,
    poolLiquidity: position.poolLiquidity ? BigInt(position.poolLiquidity) : null,
    gasUsd: position.gasUsd ?? null,
  });
}

test("at the range maximum the position is the quote coin, and at the minimum it is the base coin", () => {
  const matrix = matrixOf();
  assert.equal(matrix.max.amount0, 0);
  assert.ok(matrix.max.amount1 > 0);
  assert.equal(matrix.min.amount1, 0);
  assert.ok(matrix.min.amount0 > 0);
  assert.equal(matrix.max.price, priceFromTick(POSITION_FIXTURE.tickUpper!, 18, 8));
  assert.equal(matrix.min.price, priceFromTick(POSITION_FIXTURE.tickLower!, 18, 8));
});

test("rebalance cost is the swap fee plus price impact plus gas", () => {
  const matrix = matrixOf();
  for (const side of [matrix.min, matrix.max]) {
    assert.ok(side.rebalance);
    assert.equal(side.rebalance!.totalUsd, side.rebalance!.feeUsd + side.rebalance!.impactUsd + side.rebalance!.gasUsd);
    assert.ok(side.rebalance!.totalUsd > 0);
    assert.ok(side.valueUsd !== null && side.valueUsd > 0);
    assert.ok(side.ilUsd !== null);
  }
});

test("the fixture now row keeps the recorded coin amounts", () => {
  const matrix = matrixOf();
  assert.equal(matrix.now.amount0, POSITION_FIXTURE.amount0);
  assert.equal(matrix.now.amount1, POSITION_FIXTURE.amount1);
  assert.equal(matrix.now.valueUsd, POSITION_FIXTURE.amount0 * POSITION_FIXTURE.usd0! + POSITION_FIXTURE.amount1 * POSITION_FIXTURE.usd1!);
});
