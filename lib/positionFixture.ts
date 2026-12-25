import type { LpPosition } from "./types";

/** Synthetic WETH/NVDAc shape for matrix checks and `?fixture=position`. */
export const POSITION_FIXTURE: LpPosition = {
  id: "fixture:cl:100001",
  tokenId: 100001,
  pool: "0xCe56168C09f4B7FCa30523822C48008705C01156",
  staked: true,
  kind: "cl",
  pairLabel: "WETH/NVDAc",
  priceUnit: "NVDAc per WETH",
  symbol0: "WETH",
  symbol1: "NVDAc",
  inRange: true,
  price: 11.25,
  lower: 10.988863613251242,
  upper: 11.55224581990375,
  entry: 11.2609,
  amount0: 0.722252,
  amount1: 7.15293756,
  valueUsd: 0.722252 * 3000 + 7.15293756 * 180,
  liquidity: "1833584471511415",
  tickLower: -206300,
  tickUpper: -205800,
  decimals0: 18,
  decimals1: 8,
  entryAmount0: 0.6949255468346757,
  entryAmount1: 7.46048716,
  fees0: 0,
  fees1: 0,
  usd0: 3000,
  usd1: 180,
  feePips: 500,
  poolLiquidity: "5000000000000000",
  gasUsd: 0.02,
};

/** Adds the recorded position only when the live read does not already show that NFT. */
export function withPositionFixture(live: LpPosition[], fixtureOn: boolean, fixture: LpPosition = POSITION_FIXTURE): LpPosition[] {
  if (!fixtureOn) return live;
  const duplicate = live.some(
    (position) => position.id === fixture.id || (fixture.tokenId !== null && position.tokenId === fixture.tokenId),
  );
  return duplicate ? live : [...live, fixture];
}
