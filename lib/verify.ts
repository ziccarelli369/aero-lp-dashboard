import { theme, type ChartTheme } from "./theme";
import { REQUIRED_TIMEFRAMES, TIMEFRAMES } from "./ohlcv";
import type { TimeframeId } from "./types";

export type Box = { top: number; right: number; bottom: number; left: number };

export function contrastRatio(hexA: string, hexB: string): number {
  const lum = (hex: string) => {
    const n = hex.replace("#", "");
    const channel = (pair: string) => {
      const value = parseInt(pair, 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const r = channel(n.slice(0, 2));
    const g = channel(n.slice(2, 4));
    const b = channel(n.slice(4, 6));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = lum(hexA);
  const b = lum(hexB);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

export function themeContrastFailures(palette: ChartTheme = theme): string[] {
  const pairs: [string, string][] = [
    ["candleUp", palette.candleUp],
    ["candleDown", palette.candleDown],
    ["band", palette.band],
    ["rangeA", palette.rangeA],
    ["rangeB", palette.rangeB],
  ];
  return pairs.flatMap(([name, color]) => {
    const ratio = contrastRatio(color, palette.bg);
    return ratio >= 3 ? [] : [`${name} contrast ${ratio.toFixed(2)} is below 3:1`];
  });
}

export function missingTimeframes(labels: string[]): string[] {
  const required = [...REQUIRED_TIMEFRAMES, "1m", "5m", "15m"] as TimeframeId[];
  return required.filter((label) => !labels.includes(label)).map((label) => `missing timeframe ${label}`);
}

export function toolbarAgainstChart(toolbar: Box, canvas: Box): { ok: boolean; gap: number; detail: string } {
  const topGap = canvas.top - toolbar.bottom;
  const leftGap = canvas.left - toolbar.right;
  const horizontal = Math.min(toolbar.right, canvas.right) - Math.max(toolbar.left, canvas.left);
  const vertical = Math.min(toolbar.bottom, canvas.bottom) - Math.max(toolbar.top, canvas.top);
  const onTop = topGap >= -1 && topGap <= 8 && horizontal > 40;
  const onLeft = leftGap >= -1 && leftGap <= 8 && vertical > 40;
  const gap = onLeft && !onTop ? leftGap : topGap;
  return {
    ok: onTop || onLeft,
    gap,
    detail: onTop ? `toolbar on the top edge, gap ${topGap.toFixed(1)}px` : onLeft ? `toolbar on the left edge, gap ${leftGap.toFixed(1)}px` : `toolbar is not against the chart (top gap ${topGap.toFixed(1)}px, left gap ${leftGap.toFixed(1)}px)`,
  };
}

export function offeredTimeframes(): string[] {
  return Object.values(TIMEFRAMES).map((frame) => frame.label);
}
