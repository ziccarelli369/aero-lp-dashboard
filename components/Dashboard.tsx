"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { answer } from "../lib/answer";
import { alignCandles, candlesPerToken0 } from "../lib/align";
import { CHAINS, REFRESH_MS } from "../lib/chains";
import { TIMEFRAMES } from "../lib/ohlcv";
import { SAVED_POOLS, type SavedPool } from "../lib/saved";
import { priceDecimals } from "../lib/priceFormat";
import { repeat } from "../lib/repeat";
import { theme } from "../lib/theme";
import { frameKey, useCandles } from "../lib/useCandles";
import { canonicalPrice, displayCandles, displayPairLabel, displayPrice, displayPriceUnit, displayRange, visualBound } from "../lib/pairView";
import {
  coinSplit,
  dragBound,
  formatSplit,
  moveEntry,
  rangeFromPrices,
  rangePrices,
  resetEntryToSpot,
  symmetrizeAroundEntry,
  type CanonicalRange,
} from "../lib/simRange";
import { priceFromTick, snapTick, tickFromPrice } from "../lib/simulator";
import { positionTitle, unfinished } from "../lib/usd";
import type { Candle, LpPosition, OhlcvResponse, PositionsResponse, TimeframeId } from "../lib/types";
import PoolPicker from "./PoolPicker";
import SimulatePanel from "./SimulatePanel";
import PositionDetails from "./PositionDetails";
import AeroMark from "./AeroMark";
import { withPositionFixture } from "../lib/positionFixture";
import type { SimulateState } from "../lib/simulateState";

const RangeChart = dynamic(() => import("./RangeChart"), { ssr: false });

function nowAmount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", { maximumFractionDigits: priceDecimals(Math.abs(value)) });
}

/** Its own clock, so a second passing does not draw the charts again. */
function Ago({ iso }: { iso: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [iso]);
  return <>{ago(iso, now)}</>;
}

function ago(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 120) return `${seconds} s ago`;
  return seconds < 7200 ? `${Math.round(seconds / 60)} min ago` : `${Math.round(seconds / 3600)} h ago`;
}

/** Wait before reading the positions again when something was missing. */
const AGAIN_MS = 10_000;

const LAST_POSITIONS = "aero-ranges:positions";

function rememberedPositions(wallet: string): PositionsResponse | null {
  try {
    const last = JSON.parse(window.localStorage.getItem(LAST_POSITIONS) ?? "null") as PositionsResponse | null;
    return last && last.wallet.toLowerCase() === wallet.toLowerCase() && last.positions.length > 0 ? last : null;
  } catch {
    return null;
  }
}

/** The pool's own price on its chain, beside the last candle. */
function ChainPrice({ saved, unit, last, refreshMs, inverted }: { saved: SavedPool; unit: string; last: number | null; refreshMs: number; inverted: boolean }) {
  const [read, setRead] = useState<{ pool: string; price: number | null } | null>(null);
  useEffect(() => {
    let stop = false;
    const pull = async () => {
      const price = await fetch(`/api/price?pool=${saved.pool}`)
        .then(async (res) => (res.ok ? ((await res.json()) as { price: number }).price : null))
        .catch(() => null);
      if (!stop) setRead({ pool: saved.pool, price });
    };
    const end = repeat(pull, refreshMs);
    return () => {
      stop = true;
      end();
    };
  }, [saved.pool, refreshMs]);
  if (read?.pool !== saved.pool) return <p className="now">Reading the pool price…</p>;
  if (read.price === null) return <p className="now">{CHAINS[saved.chain].name} did not answer the price read.</p>;
  const shown = displayPrice(read.price, inverted);
  const gap = last ? (last / shown - 1) * 100 : null;
  return (
    <p className="now" data-chain-price={shown}>
      Pool price on chain {nowAmount(shown)} {unit}
      {gap === null ? "" : `. The last candle is ${Math.abs(gap) < 0.05 ? "the same" : `${Math.abs(gap).toFixed(1)}% ${gap > 0 ? "higher" : "lower"}`}.`}
    </p>
  );
}

/** GeckoTerminal leaves out bars without a trade, so an old last candle means a quiet pool. */
function quietSince(frame: OhlcvResponse): string | null {
  const last = frame.candles.at(-1);
  if (!last) return null;
  const spec = TIMEFRAMES[frame.timeframe];
  const bar = "from" in spec ? spec.span : spec.seconds;
  const ended = last.time + bar;
  if (Date.parse(frame.fetchedAt) / 1000 - ended < Math.max(2 * bar, 3600)) return null;
  return new Date(ended * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function Dashboard() {
  const [wallet, setWallet] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const fresh = useMemo(() => ({ current: false }), []);
  const [draft, setDraft] = useState<string>("");
  const [data, setData] = useState<PositionsResponse | null>(null);
  /** True while the positions on screen are the ones from the last visit. */
  const [remembered, setRemembered] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [bands, setBands] = useState(true);
  const [timeframe, setTimeframe] = useState<TimeframeId>("1h");
  const [fitAll, setFitAll] = useState(false);
  const [refreshMs, setRefreshMs] = useState(REFRESH_MS);
  const [limit, setLimit] = useState(500);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const walletQuery = query.get("wallet");
    const initial = walletQuery && /^0x[a-fA-F0-9]{40}$/.test(walletQuery) ? walletQuery : "";
    setDraft(initial);
    setWallet(initial || null);
    const last = initial ? rememberedPositions(initial) : null;
    setData(last);
    setRemembered(last !== null);
    const poolQuery = query.get("pool")?.toLowerCase();
    setSelected(SAVED_POOLS.find((pool) => pool.pool.toLowerCase() === poolQuery)?.pool ?? null);
    const frameQuery = query.get("timeframe") ?? "";
    if (Object.hasOwn(TIMEFRAMES, frameQuery)) setTimeframe(frameQuery as TimeframeId);
    if (query.get("span") === "all") setFitAll(true);
    const refreshQuery = Number(query.get("refresh"));
    if (Number.isFinite(refreshQuery) && refreshQuery >= 200) setRefreshMs(refreshQuery);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(theme)) root.style.setProperty(`--${name}`, value);
    document.body.dataset.span = fitAll ? "all" : "window";
  }, [fitAll]);

  useEffect(() => {
    if (!wallet) return;
    let stop = false;
    const pull = async () => {
      setLoading(true);
      const q = fresh.current ? "&fresh=1" : "";
      fresh.current = false;
      try {
        const res = await fetch(`/api/positions?wallet=${wallet}${q}`);
        const body = await answer<PositionsResponse>(res);
        if (stop) return;
        setData(body);
        setRemembered(false);
        try {
          if (!body.incomplete) window.localStorage.setItem(LAST_POSITIONS, JSON.stringify(body));
        } catch {
          /* storage is off: the next visit waits for the chain */
        }
        if (unfinished(body)) return AGAIN_MS;
        setError(null);
        setShown((prev) => {
          const next = { ...prev };
          for (const position of body.positions) if (next[position.id] === undefined) next[position.id] = true;
          return next;
        });
      } catch (err) {
        if (!stop) setError(err instanceof Error ? err.message : "Read failed.");
        return AGAIN_MS;
      } finally {
        if (!stop) setLoading(false);
      }
    };
    const end = repeat(pull, refreshMs);
    return () => {
      stop = true;
      end();
    };
  }, [wallet, reload, fresh, refreshMs]);

  // With no wallet, nothing open, or no answer about it, the first saved pool is on screen instead of an empty page.
  const shownPool =
    selected ??
    (!wallet || (data ? data.positions.length === 0 : Boolean(error)) ? SAVED_POOLS[0].pool : null);
  const saved = SAVED_POOLS.find((pool) => pool.pool === shownPool);
  const poolKey = shownPool ?? [...new Set((data?.positions ?? []).map((position) => position.pool))].join(",");
  const { frames, failed } = useCandles(saved?.chain ?? "base", poolKey, timeframe, limit, reload, refreshMs);

  const [fixtureOn, setFixtureOn] = useState(false);
  useEffect(() => {
    setFixtureOn(new URLSearchParams(window.location.search).get("fixture") === "position");
  }, []);
  const livePositions = data?.positions ?? [];
  const positions = withPositionFixture(livePositions, fixtureOn);
  const visible = positions.filter((position) => shown[position.id] !== false);
  const pools = shownPool ? [shownPool] : [...new Set(visible.map((position) => position.pool))];

  /** The address holds what is on screen, so a reload or a shared link opens the same chart. */
  function remember(name: string, value: string | null) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
    window.history.replaceState(null, "", url);
  }

  function select(pool: string | null) {
    remember("pool", pool);
    setSelected(pool);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const next = draft.trim();
    if (!next) {
      remember("wallet", null);
      setData(null);
      setError(null);
      setRemembered(false);
      setWallet(null);
      setReload((value) => value + 1);
      return;
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(next)) {
      setError("Wallet must be a 0x address (40 hex digits).");
      return;
    }
    remember("wallet", next);
    setData(null);
    setError(null);
    setRemembered(false);
    setWallet(next);
    setReload((value) => value + 1);
  }

  return (
    <main>
      <header className="top">
        <div className="brand">
          <a
            className="aero-home"
            href="https://app.aero.xyz"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open Aero"
          >
            <AeroMark />
          </a>
          <div>
            <p className="eyebrow">
              Base · Robinhood Chain · read-only
              <a
                className="aero-ref"
                href="https://app.aero.xyz"
                target="_blank"
                rel="noopener noreferrer"
              >
                app.aero.xyz
              </a>
            </p>
            <h1>Aero ranges</h1>
          </div>
        </div>
        <form onSubmit={submit} className="wallet">
          <label htmlFor="wallet">Wallet</label>
          <input
            id="wallet"
            name="wallet"
            value={draft}
            placeholder="Paste any Base or Robinhood Chain wallet (0x...)"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
          />
          <button type="submit">Load</button>
          <button
            type="button"
            onClick={() => {
              fresh.current = true;
              setReload((value) => value + 1);
            }}
          >
            Refresh
          </button>
        </form>
      </header>

      <p className="status">
        {!wallet && !loading ? "Paste a public wallet to load its open LP positions. Curated pools are ready below." : null}
        {loading && !data ? "Reading open positions from Base…" : null}
        {remembered && data ? `Positions as of ${new Date(data.fetchedAt).toLocaleString()}. Reading them again from Base…` : null}
        {data && !remembered ? (
          <>
            Block {data.block.toLocaleString("en-US")} · {data.source} · read <Ago iso={data.fetchedAt} />
          </>
        ) : null}
        {error ? <span> {error}</span> : null}
      </p>
      {data?.notes.length ? <p className="notes">{data.notes.join(" · ")}</p> : null}

      <section className="cards">
        {positions.map((position, index) => (
          <PositionCard
            key={position.id}
            position={position}
            color={index % 2 === 0 ? theme.rangeA : theme.rangeB}
            checked={shown[position.id] !== false}
            onToggle={(checked) => setShown((prev) => ({ ...prev, [position.id]: checked }))}
          />
        ))}
        {data && positions.length === 0 && !data.incomplete ? <p className="empty">No open Base LP positions for this wallet.</p> : null}
        {data?.incomplete ? (
          <p className="empty" role="alert">
            Could not read every position: Base did not answer some requests. {positions.length ? "Another one" : "One"} may be open.
          </p>
        ) : null}
      </section>

      <PoolPicker pools={SAVED_POOLS} selected={shownPool} openCount={data ? positions.length : null} onSelect={select} />
      {saved?.notes.length ? <p className="notes">{saved.notes.join(". ")}.</p> : null}

      {pools.map((pool) => {
        const frame = frames[frameKey(pool, timeframe)];
        const group = visible.filter((position) => position.pool === pool);
        return (
          <ChartPanel
            key={pool}
            frame={frame}
            saved={saved}
            problem={failed[frameKey(pool, timeframe)]}
            positions={group}
            colors={positions.map((position) => position.id)}
            showBands={bands}
            timeframe={timeframe}
            refreshMs={refreshMs}
            fitAll={fitAll}
            onNeedHistory={() => setLimit((value) => (value >= 1000 ? value : Math.min(1000, value + 500)))}
            onTimeframe={(id) => {
              remember("timeframe", id);
              setTimeframe(id);
            }}
            onBands={() => setBands((value) => !value)}
          />
        );
      })}

      {!shownPool && data && visible.length === 0 ? <p className="empty">Select a position to plot its range.</p> : null}
    </main>
  );
}

function PositionCard({
  position,
  color,
  checked,
  onToggle,
}: {
  position: LpPosition;
  color: string;
  checked: boolean;
  onToggle: (checked: boolean) => void;
}) {
  return (
    <article className="card" style={{ borderTopColor: color }}>
      <label>
        <input type="checkbox" checked={checked} onChange={(event) => onToggle(event.target.checked)} />
        <span data-position={position.id} data-value={position.valueUsd ?? ""}>
          {position.pairLabel} {positionTitle(position.tokenId, position.valueUsd)}
        </span>
      </label>
      <p className="meta">
        {position.staked ? "Staked" : "Unstaked"}
        {position.inRange === null ? "" : position.inRange ? " · in range" : " · out of range"}
      </p>
      <p className="price">
        {nowAmount(position.price)} <span>{position.priceUnit}</span>
      </p>
      {position.lower !== null && position.upper !== null ? (
        <p className="range">
          Range {nowAmount(position.lower)} to {nowAmount(position.upper)} {position.priceUnit}
        </p>
      ) : (
        <p className="range">Basic pool. No price range.</p>
      )}
      <p className="range">Opened at {nowAmount(position.entry)}</p>
      <p className="range">
        Holds {nowAmount(position.amount0)} {position.symbol0} and {nowAmount(position.amount1)} {position.symbol1}
      </p>
    </article>
  );
}

function ChartPanel({
  frame,
  saved,
  problem,
  positions,
  colors,
  showBands,
  timeframe,
  refreshMs,
  fitAll,
  onNeedHistory,
  onTimeframe,
  onBands,
}: {
  frame: OhlcvResponse | undefined;
  saved: SavedPool | undefined;
  problem: string | undefined;
  positions: LpPosition[];
  colors: string[];
  showBands: boolean;
  timeframe: TimeframeId;
  refreshMs: number;
  fitAll: boolean;
  onNeedHistory: () => void;
  onTimeframe: (id: TimeframeId) => void;
  onBands: () => void;
}) {
  const lastFrame = useRef(frame);
  if (frame) lastFrame.current = frame;
  const loading = !frame;
  frame ??= lastFrame.current;
  const empty = frame?.candles.length === 0;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const old = Boolean(frame) && Date.now() - Date.parse(frame!.fetchedAt) > Math.max(90_000, 1.5 * refreshMs);
  const price = positions.find((position) => position.price)?.price ?? null;
  const canonicalCandles = !frame ? [] : saved ? candlesPerToken0(frame, saved.token0.address) : alignCandles(frame.candles, price);
  const [inverted, setInverted] = useState(false);
  const candles = displayCandles(canonicalCandles, inverted);
  const built = frame?.builtFrom ?? null;
  const quiet = frame ? quietSince(frame) : null;
  const colorOf = (id: string) => (Math.max(0, colors.indexOf(id)) % 2 === 0 ? theme.rangeA : theme.rangeB);
  const poolMeta = saved ?? SAVED_POOLS.find((row) => row.pool.toLowerCase() === (frame?.pool ?? "").toLowerCase());
  const symbol0 = poolMeta?.token0.symbol ?? positions[0]?.symbol0 ?? "token0";
  const symbol1 = poolMeta?.token1.symbol ?? positions[0]?.symbol1 ?? "token1";
  const pair = poolMeta ? displayPairLabel(symbol0, symbol1, inverted) : (positions[0]?.pairLabel ?? frame?.pairLabel ?? "Pool");
  const unit = poolMeta ? displayPriceUnit(symbol0, symbol1, inverted) : (positions[0]?.priceUnit ?? frame?.priceUnit ?? "");
  const [simulate, setSimulate] = useState(false);
  const [simState, setSimState] = useState<SimulateState | null>(null);
  const [simProblem, setSimProblem] = useState<string | null>(null);
  const [range, setRange] = useState<CanonicalRange | null>(null);
  const [lockSplit, setLockSplit] = useState(true);
  const [deposit, setDeposit] = useState("1000");

  useEffect(() => {
    if (!simulate || !poolMeta || poolMeta.kind !== "cl") return;
    let stop = false;
    const pull = async () => {
      try {
        const res = await fetch(`/api/simulate?pool=${poolMeta.pool}`);
        const body = (await res.json()) as SimulateState & { error?: string };
        if (stop) return;
        if (!res.ok) {
          setSimProblem(body.error ?? "Pool read failed.");
          return AGAIN_MS;
        }
        setSimState((current) => {
          const open = positionsRef.current.find(
            (position) =>
              position.pool.toLowerCase() === poolMeta.pool.toLowerCase() &&
              position.usd0 !== null &&
              position.usd0 !== undefined &&
              position.usd0 > 0 &&
              position.usd1 !== null &&
              position.usd1 !== undefined &&
              position.usd1 > 0,
          );
          const usd0 = body.usd0 ?? current?.usd0 ?? open?.usd0 ?? null;
          const usd1 = body.usd1 ?? current?.usd1 ?? open?.usd1 ?? null;
          if (usd0 === body.usd0 && usd1 === body.usd1) return body;
          return {
            ...body,
            usd0,
            usd1,
            rewardUsd: body.rewardUsd ?? current?.rewardUsd ?? null,
            gasUsd: body.gasUsd ?? current?.gasUsd ?? open?.gasUsd ?? null,
          };
        });
        setSimProblem(null);
        setRange((current) => {
          if (current || !poolMeta) return current;
          const entryTick = snapTick(body.tick, body.tickSpacing);
          return rangeFromPrices(
            body.price * 0.92,
            body.price * 1.08,
            priceFromTick(entryTick, poolMeta.token0.decimals, poolMeta.token1.decimals),
            body.tickSpacing,
            poolMeta.token0.decimals,
            poolMeta.token1.decimals,
          );
        });
      } catch (err) {
        if (!stop) setSimProblem(err instanceof Error ? err.message : "Pool read failed.");
        return AGAIN_MS;
      }
    };
    const end = repeat(pull, refreshMs);
    return () => {
      stop = true;
      end();
    };
  }, [simulate, poolMeta, refreshMs]);

  const wethUsd = poolMeta?.token0.symbol.includes("ETH") ? simState?.usd0 : poolMeta?.token1.symbol.includes("ETH") ? simState?.usd1 : null;
  const hour = 3600;
  const recent = canonicalCandles.filter((candle) => candle.time >= (canonicalCandles.at(-1)?.time ?? 0) - 24 * hour);
  const candleVolumeUsd =
    wethUsd && recent.length >= 12 ? recent.reduce((sum, candle) => sum + candle.volume, 0) * wethUsd : null;
  const panelState =
    simState && simState.volume24hUsd === null && candleVolumeUsd
      ? { ...simState, volume24hUsd: candleVolumeUsd, volumeSource: "candles" as const }
      : simState;
  const prices = range && poolMeta ? rangePrices(range, poolMeta.token0.decimals, poolMeta.token1.decimals) : null;
  const shownRange = prices ? displayRange(prices.pMin, prices.pMax, prices.entry, inverted) : null;
  const split =
    range && poolMeta && panelState && panelState.usd0 !== null && panelState.usd1 !== null
      ? coinSplit({
          entryTick: range.entryTick,
          tickLower: range.tickLower,
          tickUpper: range.tickUpper,
          decimals0: poolMeta.token0.decimals,
          decimals1: poolMeta.token1.decimals,
          usd0: panelState.usd0,
          usd1: panelState.usd1,
        })
      : null;
  const simLines =
    simulate && shownRange && range
      ? [{ id: "simulate", title: "Simulate", color: theme.band, lower: shownRange.lower, upper: shownRange.upper, entry: shownRange.entry }]
      : [];
  const chartPositions = [
    ...positions.map((position) => {
      const shown = displayRange(position.lower, position.upper, position.entry, inverted);
      return {
        id: position.id,
        title: positionTitle(position.tokenId, position.valueUsd),
        color: colorOf(position.id),
        lower: shown.lower,
        upper: shown.upper,
        entry: shown.entry,
      };
    }),
    ...simLines,
  ];
  const simDrag =
    simulate && shownRange && range && shownRange.lower !== null && shownRange.upper !== null && shownRange.entry !== null
      ? {
          min: shownRange.lower,
          max: shownRange.upper,
          entry: shownRange.entry,
          minTick: inverted ? range.tickUpper : range.tickLower,
          maxTick: inverted ? range.tickLower : range.tickUpper,
          entryTick: range.entryTick,
          splitLabel: split ? formatSplit(split, symbol0, symbol1, inverted) : "",
        }
      : null;

  function applyDisplayDrag(handle: "min" | "entry" | "max", display: number) {
    if (!range || !poolMeta) return;
    const tick = tickFromPrice(canonicalPrice(display, inverted), poolMeta.token0.decimals, poolMeta.token1.decimals);
    if (handle === "entry") setRange(moveEntry(range, tick, lockSplit));
    else setRange(dragBound(range, visualBound(handle, inverted), tick));
  }

  return (
    <section
      className="chart-panel"
      data-chart-panel
      data-chrome="top"
      data-position-labels={positions.map((position) => positionTitle(position.tokenId, position.valueUsd)).join("|")}
    >
      {chartPositions.length ? (
        <div className="chart-legend" data-chart-legend>
          {chartPositions.map((position) => (
            <div className="chart-legend-item" key={position.id}>
              <span className="chart-legend-swatch" style={{ background: position.color }} />
              <span className="chart-legend-name">{position.id === "simulate" ? "Simulate" : position.title}</span>
              {position.lower !== null ? <span>{position.id === "simulate" ? "Sim Min" : "Min"}</span> : null}
              {position.entry !== null ? <span>Entry</span> : null}
              {position.upper !== null ? <span>{position.id === "simulate" ? "Sim Max" : "Max"}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className="chart-toolbar" data-chart-toolbar>
        <strong>{pair}</strong>
        <span className="chain">{CHAINS[saved?.chain ?? "base"].name}</span>
        <button
          type="button"
          data-simulate-toggle
          className={simulate ? "simulate-lp on" : "simulate-lp"}
          disabled={!poolMeta || poolMeta.kind !== "cl"}
          onClick={() => setSimulate((value) => !value)}
        >
          Simulate LP
        </button>
        {(Object.keys(TIMEFRAMES) as TimeframeId[]).map((id) => (
          <button key={id} type="button" data-timeframe={TIMEFRAMES[id].label} className={timeframe === id ? "on" : ""} onClick={() => onTimeframe(id)}>
            {TIMEFRAMES[id].label}
          </button>
        ))}
        <button type="button" data-indicator="bollinger" className={showBands ? "on" : ""} onClick={onBands}>
          BB
        </button>
        <button
          type="button"
          data-invert-pair
          className={inverted ? "on" : ""}
          aria-pressed={inverted}
          onClick={() => setInverted((value) => !value)}
        >
          Flip price direction
        </button>
      </div>
      <div className="chart-body">
        {frame && (loading || problem || old || built) ? (
          <p className="chart-wait" role="status">
            {loading ? `Loading ${TIMEFRAMES[timeframe].label}. Still showing ${frame.timeframe}.` : built ? `Built from the ${built} candles. Older history is loading.` : "These candles are not the newest."}
            {problem ? ` ${problem} Trying again.` : ""}
          </p>
        ) : null}
        {frame && empty ? <p className="empty">GeckoTerminal has no {frame.timeframe} candles for this pool.</p> : null}
        {empty ? null : frame ? (
          <RangeChart
            candles={candles}
            frame={frame.timeframe}
            partial={built !== null}
            pool={frame.pool}
            showBands={showBands}
            fitAll={fitAll}
            onNeedHistory={onNeedHistory}
            positions={chartPositions}
            simDrag={simDrag}
            onSimDrag={applyDisplayDrag}
          />
        ) : (
          <p className="empty">Loading candles…{problem ? ` ${problem} Trying again.` : ""}</p>
        )}
        {positions
          .filter((position) => position.kind === "cl")
          .map((position) => (
            <PositionDetails key={position.id} position={position} inverted={inverted} />
          ))}
        {simulate && poolMeta?.kind === "cl" ? (
          <SimulatePanel
            state={panelState}
            candles={canonicalCandles}
            problem={simProblem}
            decimals0={poolMeta.token0.decimals}
            decimals1={poolMeta.token1.decimals}
            symbol0={poolMeta.token0.symbol}
            symbol1={poolMeta.token1.symbol}
            range={range}
            inverted={inverted}
            lockSplit={lockSplit}
            deposit={deposit}
            onRange={setRange}
            onLockSplit={setLockSplit}
            onDeposit={setDeposit}
            onPreset={(width) => {
              if (!range || !poolMeta) return;
              const entry = priceFromTick(range.entryTick, poolMeta.token0.decimals, poolMeta.token1.decimals);
              setRange(
                rangeFromPrices(
                  entry * (1 - width / 100),
                  entry * (1 + width / 100),
                  entry,
                  range.tickSpacing,
                  poolMeta.token0.decimals,
                  poolMeta.token1.decimals,
                ),
              );
            }}
            onSymmetrize={() => range && setRange(symmetrizeAroundEntry(range))}
            onResetEntry={() => {
              if (!range || !simState) return;
              setRange(resetEntryToSpot(range, simState.tick, lockSplit));
            }}
          />
        ) : null}
        <div className="panel-foot">
          {saved ? <ChainPrice saved={saved} unit={unit} last={candles.at(-1)?.close ?? null} refreshMs={refreshMs} inverted={inverted} /> : null}
          {quiet ? <p className="quiet">GeckoTerminal has no trade since {quiet}. The last price is that old.</p> : null}
          <p className="legend">
            {unit} · {frame?.timeframe ?? TIMEFRAMES[timeframe].label}
            {frame ? (
              <>
                {" "}
                · candles read <Ago iso={frame.fetchedAt} />
              </>
            ) : null}
            {showBands ? " · Bollinger Bands (20, 2)" : ""}
          </p>
        </div>
      </div>
    </section>
  );
}
