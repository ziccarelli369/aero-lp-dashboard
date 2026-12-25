import { SAVED_POOLS } from "../lib/saved";
import { readSimulateState } from "../lib/simulateState";
import { getSqrtRatioAtTick, simulatePosition } from "../lib/simulator";
import { chainClient } from "../lib/rpc";
import { readSlot0 } from "../lib/positions";
import { getAddress } from "viem";

const pools = [
  SAVED_POOLS.find((pool) => pool.pool.toLowerCase() === "0xce56168c09f4b7fca30523822c48008705c01156"),
  SAVED_POOLS.find((pool) => pool.pool.toLowerCase() === "0xee141c6878256984d5b8f88c4b70aa3d29226d50"),
].filter((pool) => pool !== undefined);

for (const saved of pools) {
  const state = await readSimulateState(saved);
  const slot = await readSlot0(chainClient(saved.chain), getAddress(saved.pool));
  const tickMatch = slot.tick === state.tick && slot.sqrt.toString() === state.sqrtPriceX96;
  const sim = simulatePosition({
    price: state.price,
    sqrtPriceX96: BigInt(state.sqrtPriceX96),
    tick: state.tick,
    tickSpacing: state.tickSpacing,
    feePips: state.feePips,
    unstakedFeePips: state.unstakedFeePips,
    poolLiquidity: BigInt(state.liquidity),
    stakedLiquidity: state.stakedLiquidity === null ? null : BigInt(state.stakedLiquidity),
    pMin: state.price * 0.92,
    pMax: state.price * 1.08,
    depositUsd: 1000,
    decimals0: saved.token0.decimals,
    decimals1: saved.token1.decimals,
    usd0: state.usd0 ?? 0,
    usd1: state.usd1 ?? 0,
    volume24hUsd: state.volume24hUsd,
    rewardPerSecond: state.rewardRatePerSecond === null ? null : Number(state.rewardRatePerSecond),
    rewardUsd: state.rewardUsd,
    gasUsd: state.gasUsd ?? 0,
    candles: [],
  });
  const sqrtAtTick = getSqrtRatioAtTick(state.tick);
  const sqrt = BigInt(state.sqrtPriceX96);
  const sqrtNext = getSqrtRatioAtTick(Math.min(887272, state.tick + 1));
  const tickAgrees = sqrt >= sqrtAtTick && sqrt < sqrtNext;
  console.log(
    JSON.stringify(
      {
        chain: saved.chain,
        pool: saved.pool,
        pair: `${saved.token0.symbol}/${saved.token1.symbol}`,
        block: state.block,
        tick: state.tick,
        price: state.price,
        tickSpacing: state.tickSpacing,
        feePips: state.feePips,
        unstakedFeePips: state.unstakedFeePips,
        liquidity: state.liquidity,
        stakedLiquidity: state.stakedLiquidity,
        gauge: state.gauge,
        rewardSymbol: state.rewardSymbol,
        rewardRatePerSecond: state.rewardRatePerSecond,
        rewardRateSource: state.rewardRateSource,
        rewardUsd: state.rewardUsd,
        volume24hUsd: state.volume24hUsd,
        volumeSource: state.volumeSource,
        gasUsd: state.gasUsd,
        usd0: state.usd0,
        usd1: state.usd1,
        slot0MatchesReader: tickMatch,
        sqrtInsideTick: tickAgrees,
        liquidityYou: sim.liquidity.toString(),
        amount0: sim.amount0,
        amount1: sim.amount1,
        feeShare: sim.feeShare,
        stakeShare: sim.stakeShare,
        unstakedApr: sim.unstakedApr,
        stakedApr: sim.stakedApr,
        recommended: sim.recommended,
        notes: state.notes,
      },
      null,
      2,
    ),
  );
}
