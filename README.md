# Aero LP Dashboard

Read-only Aero Slipstream concentrated-liquidity range visualizer and interactive LP simulator for Base and Robinhood Chain. Built with Grok Bot / Cursor.

Paste any public wallet to inspect that address’s live Aero LP positions, or open the app with an empty wallet and explore curated pools, live candles, and Simulate LP.

![Simulate LP on the Aero ranges dashboard](docs/screenshots/dashboard-simulate.png)

![Flipped price direction](docs/screenshots/dashboard-flipped.png)

![Mobile dashboard](docs/screenshots/dashboard-mobile.png)

## Features

- Any-wallet read-only lookup on Base and Robinhood Chain (`?wallet=0x...`)
- Curated Aero pools with a live candlestick chart and Bollinger Bands
- Draggable Aero tick-snapped Simulate handles (`Sim Max`, `Sim Entry`, `Sim Min`)
- Live coin % split and range lock
- Staked xAERO APR vs Unstaked Fee APR, shown separately
- Flip price direction for the inverted pair view
- Collapsible Dollar details matrix for an open or fixture position

No seed phrases, no private keys, no trading.

## Quickstart

```bash
npm install
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000). Leave the wallet field empty to browse curated pools, or paste a public `0x` address and choose Load.

```bash
npm test
```

Optional production check:

```bash
npm run build
npm start
```

## License

MIT. See [LICENSE](LICENSE).
