import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { bollinger } from "../lib/bollinger";

type Candle = { time: number; open: number; high: number; low: number; close: number };

test("Bollinger (20, 2) matches an independent population-stdev reference on the last 20 bars", () => {
  const candles = JSON.parse(
    readFileSync(new URL("./fixtures/ohlcv-500.json", import.meta.url), "utf8"),
  ) as Candle[];
  const closes = candles.map((c) => c.close);
  const ts = bollinger(closes);
  const count = execFileSync(
    "python3",
    [
      "-c",
      `
import json, statistics
closes = [c["close"] for c in json.load(open("test/fixtures/ohlcv-500.json"))]
out = []
n, k = 20, 2
for i in range(n - 1, len(closes)):
    w = closes[i - n + 1 : i + 1]
    mid = statistics.fmean(w)
    sd = statistics.pstdev(w)
    out.append({"index": i, "mid": mid, "upper": mid + k * sd, "lower": mid - k * sd})
json.dump(out, open("/tmp/bb-ref.json", "w"))
print(len(out))
`,
    ],
    { encoding: "utf8" },
  ).trim();
  const ref = JSON.parse(readFileSync("/tmp/bb-ref.json", "utf8")) as typeof ts;
  assert.equal(count, String(ref.length));
  assert.equal(ts.length, ref.length);
  const last = ts.slice(-20);
  const lastRef = ref.slice(-20);
  let maxRel = 0;
  const rows: string[] = [
    "| bar index | close | mid TS | mid ref | rel mid | upper rel | lower rel |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  last.forEach((point, i) => {
    const other = lastRef[i];
    const close = closes[point.index];
    for (const key of ["mid", "upper", "lower"] as const) {
      const rel = Math.abs(point[key] - other[key]) / Math.abs(other[key]);
      if (rel > maxRel) maxRel = rel;
      assert.ok(rel <= 0.005, `${key} bar ${point.index} rel ${rel}`);
    }
    const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
    rows.push(
      `| ${point.index} | ${close.toFixed(8)} | ${point.mid.toFixed(8)} | ${other.mid.toFixed(8)} | ${rel(point.mid, other.mid).toExponential(2)} | ${rel(point.upper, other.upper).toExponential(2)} | ${rel(point.lower, other.lower).toExponential(2)} |`,
    );
  });
  mkdirSync("proof", { recursive: true });
  writeFileSync(
    "proof/bollinger.md",
    [
      "# Bollinger Bands (20, 2)",
      "",
      "TradingView's site answers from this VM, but it has no symbol for this Aero pool and no API that will run Bollinger on these GeckoTerminal candles. The comparison is against an independent reference: Python `statistics.pstdev` (population standard deviation, divide by N) and `statistics.fmean`, which is the estimator Pine `ta.stdev` / `ta.bb` uses.",
      "",
      `Candles: \`test/fixtures/ohlcv-500.json\` (${candles.length} hourly NVDAc/WETH closes).`,
      `Last 20 band values. Worst relative error: ${(maxRel * 100).toFixed(6)}% (limit 0.5%).`,
      "",
      ...rows,
      "",
    ].join("\n"),
  );
});
