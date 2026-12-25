# Verify the Aero range chart

Run this after every change to the chart, positions, or theme. A view is verified only when a screenshot of that view has been taken and the checks below have been applied to it.

```bash
npm test
npm run verify
```

`npm test` runs the Bollinger comparison and the checks that do not need a browser. `npm run verify` builds the app and runs `scripts/verify-ui.mjs`, which screenshots every timeframe and fails the run if a check does not pass.

1. Self-contained. `test/self-contained.test.ts` fails if a default wallet or a private indicator module is present. The app must build with that code absent.
2. Timeframes. `test/timeframes.test.ts` requires 1h, 4h, 1D, 3D and 1W, and also 1m, 5m and 15m. 1h, 4h and 1D candle times must match GeckoTerminal. 3D and 1W must be the rollup of those daily candles. `verify-ui` screenshots each one.
3. Toolbar. `toolbarAgainstChart` fails when the controls are not on the top or left edge of the canvas (gap over 8px, or anything between the toolbar and the canvas). The v1 layout is asserted to fail. `scripts/verify-ui.mjs` measures the live page.
4. Contrast. `themeContrastFailures` requires candles, Bollinger bands and range lines to be at least 3:1 against the chart background. Colors live in `lib/theme.ts`.
5. Simulate. With an empty wallet, the first curated pool opens, Simulate LP paints draggable Sim Min / Sim Entry / Sim Max handles, and Flip price direction inverts the pair.
6. Position value. Every open position is named with a dollar value, on the position card and on the chart legend (`#100001 · $1,484`). A demo fixture is available at `?fixture=position`.
7. Viewport. A pan and a zoom survive two refresh cycles: the visible logical range and the price range stay where the user left them. Switching timeframe fits the default window again. `scripts/verify-viewport.mjs`.

`scripts/verify-ui.mjs` screenshots the old v1 page and requires that page to fail, then writes `proof/verify/`.
