"use client";

import { displayPrice } from "../lib/pairView";
import { positionMatrix } from "../lib/positionMatrix";
import type { LpPosition } from "../lib/types";
import { formatUsd } from "../lib/usd";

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

function coins(value: number, symbol: string): string {
  if (!Number.isFinite(value)) return "—";
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${symbol}`;
}

function ready(position: LpPosition): boolean {
  return (
    position.kind === "cl" &&
    position.liquidity !== undefined &&
    position.tickLower != null &&
    position.tickUpper != null &&
    position.decimals0 !== undefined &&
    position.decimals1 !== undefined &&
    position.entryAmount0 != null &&
    position.entryAmount1 != null
  );
}

export default function PositionDetails({ position, inverted = false }: { position: LpPosition; inverted?: boolean }) {
  if (!ready(position)) {
    return (
      <details className="position-details" data-position-details={position.id}>
        <summary>Dollar details for {position.pairLabel}</summary>
        <p className="range">Range amounts are still loading.</p>
      </details>
    );
  }
  const matrix = positionMatrix({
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
  const rows = (
    inverted
      ? ([
          ["Now", matrix.now],
          ["If price goes up to max", matrix.min],
          ["If price goes down to min", matrix.max],
        ] as const)
      : ([
          ["Now", matrix.now],
          ["If price goes up to max", matrix.max],
          ["If price goes down to min", matrix.min],
        ] as const)
  );
  const edgePrice = (side: typeof matrix.now) => {
    const price = displayPrice(side.price, inverted);
    return Number.isFinite(price) ? price.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "";
  };
  return (
    <details className="position-details" data-position-details={position.id}>
      <summary>
        Dollar details · {position.pairLabel} {position.tokenId ? `#${position.tokenId}` : ""}
      </summary>
      <table data-position-matrix>
        <thead>
          <tr>
            <th> </th>
            <th>USD</th>
            <th>{position.symbol0}</th>
            <th>{position.symbol1}</th>
            <th>Compared with holding</th>
            <th>Cost to get the opening coins back</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, side]) => (
            <tr key={label} data-matrix-row={label}>
              <th>
                {label === "Now"
                  ? "Now"
                  : `${label === "If price goes up to max" ? "If price rises to the top" : "If price falls to the bottom"} · ${edgePrice(side)}`}
              </th>
              <td data-matrix-usd data-label="USD">{money(side.valueUsd)}</td>
              <td data-label={position.symbol0}>{coins(side.amount0, position.symbol0)}</td>
              <td data-label={position.symbol1}>{coins(side.amount1, position.symbol1)}</td>
              <td data-label="Compared with holding">{label === "Now" ? "—" : versusHold(side.ilUsd)}</td>
              <td data-matrix-rebalance data-label="Cost to get the opening coins back">
                {label === "Now" || !side.rebalance
                  ? "—"
                  : `${money(side.rebalance.totalUsd)} (swap fee ${money(side.rebalance.feeUsd)}, price impact ${money(side.rebalance.impactUsd)}, gas ${money(side.rebalance.gasUsd)})`}
                {side.short0 > 0.000001 || side.short1 > 0.000001
                  ? `. After that swap you would still be short ${coins(side.short0, position.symbol0)} and ${coins(side.short1, position.symbol1)}.`
                  : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
