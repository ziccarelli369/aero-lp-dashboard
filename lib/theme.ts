/**
 * Aerodrome dark theme.
 * Deep navy canvas, elevated slate cards, and Aero electric blue for actions.
 * Chart candles stay TradingView teal and red so the plot remains readable.
 * Components and the stylesheet read these tokens. Do not put hex colors anywhere else.
 */
export const theme = {
  bg: "#0b1220",
  panel: "#141c2e",
  text: "#f4f7fb",
  muted: "#9aa6b8",
  line: "#2a3850",
  grid: "#243044",
  candleUp: "#26a69a",
  candleDown: "#ef5350",
  band: "#4d8dff",
  accent: "#0052ff",
  onAccent: "#ffffff",
  rangeA: "#ce93d8",
  rangeB: "#26c6da",
  crosshair: "#8ea0b8",
} as const;

export type ChartTheme = typeof theme;
export type ThemeName = keyof ChartTheme;

export function themeStyle(palette: ChartTheme = theme): string {
  return Object.entries(palette)
    .map(([name, value]) => `--${name}:${value}`)
    .join(";");
}
