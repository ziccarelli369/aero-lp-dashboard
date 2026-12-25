"use client";

import { useEffect, useMemo, useState } from "react";
import { canonicalPrice, displayPrice, displayPriceUnit } from "../lib/pairView";
import { rebalanceToAmounts } from "../lib/positionMatrix";
import {
  coinSplit,
  formatSplit,
  priceStep,
  rangePrices,
  type CanonicalRange,
} from "../lib/simRange";
import { dragBound, moveEntry } from "../lib/simRange";
import { breakevenDays, getSqrtRatioAtTick, simulatePosition, snapTick, tickFromPrice, type YieldMode } from "../lib/simulator";
import type { SimulateState } from "../lib/simulateState";
import type { Candle } from "../lib/types";
import { formatUsd } from "../lib/usd";

const PRESETS = [2, 5, 10, 20];

function money(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value !== 0 && Math.abs(value) < 0.01) return value < 0 ? "−<$0.01" : "<$0.01";
  return formatUsd(value);
}

function versusHold(ilUsd: number | null): string {
  if (ilUsd === null || !Number.isFinite(ilUsd)) return "—";
  if (ilUsd > 0.005) return `${money(ilUsd)} behind holding`;
  if (ilUsd < -0.005) return `${money(-ilUsd)} ahead of holding`;
  return "Same as holding";
}

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(2)}%`;
}

function days(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value < 1) {
    const hours = Math.max(1, Math.round(value * 24));
    return hours === 1 ? "1 hour" : `${hours} hours`;
  }
  return `${value.toFixed(1)} days`;
}

function num(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

function shown(price: number, inverted: boolean): string {
  return displayPrice(price, inverted).toPrecision(6);
}

export default function SimulatePanel({
  state,
  candles,
  problem,
  decimals0,
  decimals1,
  symbol0,
  symbol1,
  range,
  inverted,
  lockSplit,
  deposit,
  onRange,
  onLockSplit,
  onDeposit,
  onPreset,
  onSymmetrize,
  onResetEntry,
}: {
  state: SimulateState | null;
  candles: Candle[];
  problem: string | null;
  decimals0: number;
  decimals1: number;
  symbol0: string;
  symbol1: string;
  range: CanonicalRange | null;
  inverted: boolean;
  lockSplit: boolean;
  deposit: string;
  onRange: (range: CanonicalRange) => void;
  onLockSplit: (lock: boolean) => void;
  onDeposit: (value: string) => void;
  onPreset: (widthPct: number) => void;
  onSymmetrize: () => void;
  onResetEntry: () => void;
}) {
  const [mode, setMode] = useState<YieldMode | null>(null);
  const [draft, setDraft] = useState({ min: "", entry: "", max: "" });
  const prices = range ? rangePrices(range, decimals0, decimals1) : null;

  useEffect(() => {
    if (!prices) return;
    setDraft({
      min: shown(inverted ? prices.pMax : prices.pMin, inverted),
      entry: shown(prices.entry, inverted),
      max: shown(inverted ? prices.pMin : prices.pMax, inverted),
    });
  }, [prices?.pMin, prices?.pMax, prices?.entry, inverted]);

  const sim = useMemo(() => {
    if (!state || !range || !prices || state.usd0 === null || state.usd1 === null) return null;
    const usd = Number(deposit);
    if (!(usd > 0)) return null;
    return simulatePosition({
      price: state.price,
      sqrtPriceX96: BigInt(state.sqrtPriceX96),
      tick: state.tick,
      tickSpacing: state.tickSpacing,
      feePips: state.feePips,
      unstakedFeePips: state.unstakedFeePips,
      poolLiquidity: BigInt(state.liquidity),
      stakedLiquidity: state.stakedLiquidity === null ? null : BigInt(state.stakedLiquidity),
      pMin: prices.pMin,
      pMax: prices.pMax,
      entryTick: range.entryTick,
      depositUsd: usd,
      decimals0,
      decimals1,
      usd0: state.usd0,
      usd1: state.usd1,
      volume24hUsd: state.volume24hUsd,
      rewardPerSecond: state.rewardRatePerSecond === null ? null : Number(state.rewardRatePerSecond),
      rewardUsd: state.rewardUsd,
      gasUsd: state.gasUsd ?? 0,
      candles,
    });
  }, [state, candles, range, prices, deposit, decimals0, decimals1]);

  useEffect(() => {
    if (sim?.recommended && mode === null) setMode(sim.recommended);
  }, [sim, mode]);

  const active = mode ?? sim?.recommended ?? "unstaked";
  const daily = active === "staked" ? sim?.stakedDailyUsd ?? null : sim?.unstakedDailyUsd ?? null;
  const breakEven = sim ? breakevenDays(sim.entry.totalUsd, daily) : null;
  const split =
    range && state && state.usd0 !== null && state.usd1 !== null
      ? coinSplit({
          entryTick: range.entryTick,
          tickLower: range.tickLower,
          tickUpper: range.tickUpper,
          decimals0,
          decimals1,
          usd0: state.usd0,
          usd1: state.usd1,
        })
      : null;
  const splitLabel = split ? formatSplit(split, symbol0, symbol1, inverted) : "";
  const step = range && state ? priceStep(range.entryTick, state.tickSpacing, decimals0, decimals1) : null;
  const unit = displayPriceUnit(symbol0, symbol1, inverted);

  function commit(field: "min" | "entry" | "max", raw: string) {
    if (!range || !state) return;
    const typed = Number(raw);
    if (!(typed > 0)) return;
    const canonical = canonicalPrice(typed, inverted);
    const tick = snapTick(tickFromPrice(canonical, decimals0, decimals1), state.tickSpacing);
    if (field === "entry") {
      onRange(moveEntry(range, tick, lockSplit));
      return;
    }
    const visualMin = field === "min";
    const bound = inverted ? (visualMin ? "upper" : "lower") : visualMin ? "lower" : "upper";
    onRange(dragBound(range, bound, tick));
  }

  function stepBound(field: "min" | "max", displayDir: -1 | 1) {
    if (!range || !state) return;
    const visualMin = field === "min";
    const bound = inverted ? (visualMin ? "upper" : "lower") : visualMin ? "lower" : "upper";
    const tick = bound === "lower" ? range.tickLower : range.tickUpper;
    const canonicalDir = inverted ? -displayDir : displayDir;
    onRange(dragBound(range, bound, tick + canonicalDir * state.tickSpacing));
  }

  const edges =
    sim && state && state.usd0 !== null && state.usd1 !== null
      ? (inverted ? (["max", "min"] as const) : (["min", "max"] as const)).map((edge) => {
          const row = edge === "min" ? sim.lower : sim.upper;
          const tick = edge === "min" ? sim.tickLower : sim.tickUpper;
          const moved = rebalanceToAmounts({
            amount0: row.amount0,
            amount1: row.amount1,
            target0: sim.amount0,
            target1: sim.amount1,
            feePips: state.feePips,
            poolLiquidity: BigInt(state.liquidity),
            sqrtPriceX96: getSqrtRatioAtTick(tick),
            decimals0,
            decimals1,
            usd0: state.usd0! * (row.price / state.price),
            usd1: state.usd1!,
            gasUsd: state.gasUsd ?? 0,
          });
          const visualBottom = inverted ? edge === "max" : edge === "min";
          return { edge, row, moved, visualBottom };
        })
      : [];

  return (
    <div
      className="simulate"
      data-simulate-panel
      data-tick-spacing={state?.tickSpacing ?? ""}
      data-tick-lower={range?.tickLower ?? ""}
      data-tick-upper={range?.tickUpper ?? ""}
      data-entry-tick={range?.entryTick ?? ""}
      data-lock-split={lockSplit ? "1" : "0"}
      data-inverted={inverted ? "1" : "0"}
    >
      {problem ? <p className="notes">{problem}</p> : null}
      {!state && !problem ? <p className="notes">Reading pool, gauge, volume, and gas…</p> : null}
      {state && (state.usd0 === null || state.usd1 === null) ? <p className="notes">Token USD prices are missing, so the deposit split cannot be valued.</p> : null}
      {sim && state && range && prices ? (
        <>
          <p className="sim-split" data-sim-split data-sim-pct0={split ? Math.round(split.pct0) : ""} data-sim-pct1={split ? 100 - Math.round(split.pct0) : ""}>
            {splitLabel}. Now holds {num(sim.amount0)} {symbol0} and {num(sim.amount1)} {symbol1}
          </p>
          <div className="sim-headlines">
            <article className={sim.recommended === "staked" ? "sim-card rec" : "sim-card"} data-sim-staked-apr={sim.stakedApr ?? ""}>
              <h2>Staked {state.rewardSymbol ?? "xAERO"} APR</h2>
              <p className="price">{sim.inRange ? pct(sim.stakedApr) : "0.00%"}</p>
              <p className="meta">{money(sim.stakedDailyUsd)} / day</p>
              {sim.recommended === "staked" ? <p className="sim-winner">Higher APR</p> : null}
            </article>
            <article className={sim.recommended === "unstaked" ? "sim-card rec" : "sim-card"} data-sim-unstaked-apr={sim.unstakedApr ?? ""}>
              <h2>Unstaked Fee APR</h2>
              <p className="price">{sim.inRange ? pct(sim.unstakedApr) : "0.00%"}</p>
              <p className="meta">{money(sim.unstakedDailyUsd)} / day</p>
              {sim.recommended === "unstaked" ? <p className="sim-winner">Higher APR</p> : null}
            </article>
            <article className="sim-card" data-sim-daily={daily ?? ""}>
              <h2>Daily Earnings</h2>
              <p className="price">{money(daily)}/day</p>
              <p className="meta">{active === "staked" ? "Staked mode" : "Unstaked mode"}</p>
            </article>
            <article className="sim-card" data-sim-breakeven={breakEven ?? ""}>
              <h2>Days to Break Even</h2>
              <p className="price">{days(breakEven)}</p>
              <p className="meta">Entry cost {money(sim.entry.totalUsd)}</p>
            </article>
            <article className="sim-card" data-sim-history={sim.history.timeInRangePct}>
              <h2>Historical % Time in Range</h2>
              <p className="price">{sim.history.timeInRangePct.toFixed(1)}%</p>
              <p className="meta">{sim.history.bars} loaded candles</p>
            </article>
          </div>
        </>
      ) : null}
      <div className="simulate-inputs">
        <label>
          Deposit USD
          <input data-sim-deposit value={deposit} inputMode="decimal" onChange={(event) => onDeposit(event.target.value)} />
        </label>
        <label>
          Min price
          <span className="sim-stepper">
            <button type="button" data-sim-step="min-down" aria-label="Lower min by one tick spacing" onClick={() => stepBound("min", -1)}>
              −
            </button>
            <input
              data-sim-pmin
              value={draft.min}
              inputMode="decimal"
              onChange={(event) => setDraft((prev) => ({ ...prev, min: event.target.value }))}
              onBlur={(event) => commit("min", event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") commit("min", (event.target as HTMLInputElement).value);
              }}
            />
            <button type="button" data-sim-step="min-up" aria-label="Raise min by one tick spacing" onClick={() => stepBound("min", 1)}>
              +
            </button>
          </span>
        </label>
        <label>
          Entry price
          <input
            data-sim-entry
            value={draft.entry}
            inputMode="decimal"
            onChange={(event) => setDraft((prev) => ({ ...prev, entry: event.target.value }))}
            onBlur={(event) => commit("entry", event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit("entry", (event.target as HTMLInputElement).value);
            }}
          />
        </label>
        <label>
          Max price
          <span className="sim-stepper">
            <button type="button" data-sim-step="max-down" aria-label="Lower max by one tick spacing" onClick={() => stepBound("max", -1)}>
              −
            </button>
            <input
              data-sim-pmax
              value={draft.max}
              inputMode="decimal"
              onChange={(event) => setDraft((prev) => ({ ...prev, max: event.target.value }))}
              onBlur={(event) => commit("max", event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") commit("max", (event.target as HTMLInputElement).value);
              }}
            />
            <button type="button" data-sim-step="max-up" aria-label="Raise max by one tick spacing" onClick={() => stepBound("max", 1)}>
              +
            </button>
          </span>
        </label>
        <div className="sim-presets" role="group" aria-label="Range width">
          {PRESETS.map((width) => (
            <button key={width} type="button" data-sim-preset={width} onClick={() => onPreset(width)}>
              ±{width}%
            </button>
          ))}
          <button type="button" data-sim-5050 onClick={onSymmetrize}>
            50/50
          </button>
          <button type="button" data-sim-reset onClick={onResetEntry}>
            Reset to spot
          </button>
          <button type="button" data-sim-lock className={lockSplit ? "on" : ""} onClick={() => onLockSplit(!lockSplit)}>
            Lock range & split
          </button>
        </div>
      </div>
      {sim && state && range && prices ? (
        <>
          <p className="notes" data-sim-range>
            Range used {num(displayPrice(inverted ? prices.pMax : prices.pMin, inverted))} to {num(displayPrice(inverted ? prices.pMin : prices.pMax, inverted))} {unit}
            {" · "}
            {sim.inRange ? "price is inside the range" : "price is outside the range"}
          </p>
          <p className="notes" data-sim-step>
            Tick spacing {state.tickSpacing}. Price step {step === null ? "—" : num(inverted ? Math.abs(displayPrice(prices.entry, true) - displayPrice(priceFromTickSafe(range.entryTick + state.tickSpacing, decimals0, decimals1), true)) : step)} {unit}.
            Ticks {range.tickLower} to {range.tickUpper}, entry {range.entryTick}.
          </p>
          <div className="sim-modes">
            <button type="button" data-sim-mode="staked" className={active === "staked" ? "on" : ""} onClick={() => setMode("staked")}>
              Staked {state.rewardSymbol ?? "xAERO"}
            </button>
            <button type="button" data-sim-mode="unstaked" className={active === "unstaked" ? "on" : ""} onClick={() => setMode("unstaked")}>
              Unstaked fees
            </button>
          </div>
          <table className="sim-matrix" data-sim-matrix>
            <thead>
              <tr>
                <th> </th>
                <th>USD</th>
                <th>{symbol0}</th>
                <th>{symbol1}</th>
                <th>Compared with holding</th>
                <th>Cost to get the opening coins back</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Now</th>
                <td data-label="USD">{money(sim.depositUsd)}</td>
                <td data-label={symbol0}>{num(sim.amount0)} {symbol0}</td>
                <td data-label={symbol1}>{num(sim.amount1)} {symbol1}</td>
                <td data-label="Compared with holding">—</td>
                <td data-label="Cost to get the opening coins back">—</td>
              </tr>
              {edges.map(({ edge, row, moved, visualBottom }) => (
                <tr key={edge} data-sim-edge={visualBottom ? "lower" : "upper"} data-edge-price={displayPrice(row.price, inverted)}>
                  <th>
                    {visualBottom ? "If price falls to the bottom" : "If price rises to the top"} · {num(displayPrice(row.price, inverted))}
                  </th>
                  <td data-label="USD">{money(row.lpUsd)}</td>
                  <td data-label={symbol0}>{num(row.amount0)} {symbol0}</td>
                  <td data-label={symbol1}>{num(row.amount1)} {symbol1}</td>
                  <td data-label="Compared with holding" data-sim-il={row.ilUsd}>{versusHold(row.ilUsd)}</td>
                  <td data-label="Cost to get the opening coins back" data-sim-swap={moved.swap.totalUsd}>
                    {money(moved.swap.totalUsd)} (swap fee {money(moved.swap.feeUsd)}, price impact {money(moved.swap.impactUsd)}, gas {money(moved.swap.gasUsd)})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="notes">Staked APR and unstaked fee APR stay separate. Daily earnings use the mode you selected.</p>
          {state.notes.length ? <p className="notes">{state.notes.join(" · ")}</p> : null}
        </>
      ) : null}
    </div>
  );
}

function priceFromTickSafe(tick: number, decimals0: number, decimals1: number): number {
  return 1.0001 ** tick * 10 ** (decimals0 - decimals1);
}
