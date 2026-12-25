"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  LineStyle,
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { rangeAxisLabelVisible } from "../lib/axisLabels";
import { bollinger } from "../lib/bollinger";
import { priceDecimals } from "../lib/priceFormat";
import { theme, type ChartTheme } from "../lib/theme";
import type { Candle } from "../lib/types";

export type ChartPosition = {
  id: string;
  title: string;
  color: string;
  lower: number | null;
  upper: number | null;
  entry: number | null;
};

export type SimHandleId = "min" | "entry" | "max";

export type SimDrag = {
  min: number;
  entry: number;
  max: number;
  minTick: number;
  entryTick: number;
  maxTick: number;
  splitLabel: string;
};

type Props = {
  candles: Candle[];
  /** The timeframe of these candles. A new one fits the default window again. */
  frame: string;
  pool: string;
  /** Older candles are still to come. */
  partial?: boolean;
  positions: ChartPosition[];
  showBands: boolean;
  palette?: ChartTheme;
  fitAll?: boolean;
  onNeedHistory?: () => void;
  simDrag?: SimDrag | null;
  onSimDrag?: (handle: SimHandleId, displayPrice: number) => void;
};

type Bar = { time: UTCTimestamp; open: number; high: number; low: number; close: number };

function toBar(candle: Candle): Bar {
  return { time: candle.time as UTCTimestamp, open: candle.open, high: candle.high, low: candle.low, close: candle.close };
}

function sameBar(a: Candle, b: Candle) {
  return a.time === b.time && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close;
}

function publishViewport(chart: IChartApi, host: HTMLElement, bars: number) {
  const logical = chart.timeScale().getVisibleLogicalRange();
  const price = chart.priceScale("right").getVisibleRange();
  if (logical) {
    host.dataset.logicalFrom = String(logical.from);
    host.dataset.logicalTo = String(logical.to);
    host.dataset.following = logical.to >= bars - 1 ? "1" : "0";
  }
  if (price) {
    host.dataset.priceFrom = String(price.from);
    host.dataset.priceTo = String(price.to);
  }
  host.dataset.barCount = String(bars);
}

function fitWindow(chart: IChartApi, bars: number, fitAll: boolean) {
  const from = fitAll ? -0.5 : Math.max(0, bars - 160);
  chart.timeScale().setVisibleLogicalRange({ from, to: bars + 2 });
  chart.priceScale("right").applyOptions({ autoScale: true });
}

export default function RangeChart({ candles, frame, pool, partial = false, positions, showBands, palette = theme, fitAll = false, onNeedHistory, simDrag = null, onSimDrag }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick", Time> | null>(null);
  const bandsRef = useRef<ISeriesApi<"Line", Time>[]>([]);
  const linesRef = useRef<IPriceLine[]>([]);
  const prevRef = useRef<Candle[] | null>(null);
  const fitRef = useRef("");
  const sigRef = useRef("");
  const historyAt = useRef(0);
  const historyRef = useRef(onNeedHistory);
  const countRef = useRef(0);
  const boundsRef = useRef<number[]>([]);
  const priceLabelRef = useRef(11);
  const fitAllRef = useRef(fitAll);
  const [showLatest, setShowLatest] = useState(false);
  const [handleY, setHandleY] = useState<{ min: number; entry: number; max: number } | null>(null);
  const dragRef = useRef<SimHandleId | null>(null);
  const simDragRef = useRef(simDrag);
  const onSimDragRef = useRef(onSimDrag);
  simDragRef.current = simDrag;
  onSimDragRef.current = onSimDrag;
  historyRef.current = onNeedHistory;
  fitAllRef.current = fitAll;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: palette.bg },
        textColor: palette.text,
        fontFamily: "Trebuchet MS, Verdana, sans-serif",
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: palette.grid },
        horzLines: { color: palette.grid },
      },
      rightPriceScale: { borderColor: palette.line },
      localization: {
        priceFormatter: (price: number) => price.toFixed(priceDecimals(priceLabelRef.current)),
      },
      timeScale: { borderColor: palette.line, timeVisible: true, secondsVisible: false, shiftVisibleRangeOnNewBar: true },
      crosshair: {
        vertLine: { color: palette.crosshair, labelBackgroundColor: palette.panel },
        horzLine: { color: palette.crosshair, labelBackgroundColor: palette.panel },
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
      kineticScroll: { touch: true, mouse: false },
    });
    const candle = chart.addSeries(CandlestickSeries, {
      upColor: palette.candleUp,
      downColor: palette.candleDown,
      borderUpColor: palette.candleUp,
      borderDownColor: palette.candleDown,
      wickUpColor: palette.candleUp,
      wickDownColor: palette.candleDown,
      priceLineVisible: false,
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const info = original();
        if (!info?.priceRange) return info;
        let min = info.priceRange.minValue;
        let max = info.priceRange.maxValue;
        for (const price of boundsRef.current) {
          min = Math.min(min, price);
          max = Math.max(max, price);
        }
        const pad = (max - min) * 0.08 || Math.abs(max) * 0.02;
        return { ...info, priceRange: { minValue: min - pad, maxValue: max + pad } };
      },
    });
    const makeBand = (style: LineStyle) =>
      chart.addSeries(LineSeries, {
        color: palette.band,
        lineWidth: 1,
        lineStyle: style,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
    bandsRef.current = [makeBand(LineStyle.Solid), makeBand(LineStyle.Dashed), makeBand(LineStyle.Solid)];
    chartRef.current = chart;
    candleRef.current = candle;
    const onRange = (range: LogicalRange | null) => {
      publishViewport(chart, el, countRef.current);
      const following = !range || range.to >= countRef.current - 1;
      setShowLatest(!following && countRef.current > 0);
      if (range && range.from < 8 && !fitAllRef.current && countRef.current >= 400) {
        const now = Date.now();
        if (now - historyAt.current > 2000) {
          historyAt.current = now;
          historyRef.current?.();
        }
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    const publish = () => publishViewport(chart, el, countRef.current);
    el.addEventListener("mouseup", publish);
    el.addEventListener("wheel", publish);
    let frameId = 0;
    const place = () => {
      const series = candleRef.current;
      const drag = simDragRef.current;
      if (series && drag) {
        const yOf = (price: number) => {
          const y = series.priceToCoordinate(price);
          if (y === null) return null;
          const height = el.clientHeight;
          return Math.min(height - 16, Math.max(16, y));
        };
        const min = yOf(drag.min);
        const entry = yOf(drag.entry);
        const max = yOf(drag.max);
        if (min !== null && entry !== null && max !== null) {
          setHandleY((prev) => (prev && prev.min === min && prev.entry === entry && prev.max === max ? prev : { min, entry, max }));
        }
      }
      frameId = requestAnimationFrame(place);
    };
    frameId = requestAnimationFrame(place);
    return () => {
      cancelAnimationFrame(frameId);
      el.removeEventListener("mouseup", publish);
      el.removeEventListener("wheel", publish);
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      bandsRef.current = [];
      linesRef.current = [];
      prevRef.current = null;
      fitRef.current = "";
      sigRef.current = "";
    };
  }, [palette]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = candleRef.current;
    const el = host.current;
    if (!chart || !series || !el || candles.length === 0) return;
    const signature = JSON.stringify({
      candles: candles.map((candle) => [candle.time, candle.open, candle.high, candle.low, candle.close]),
      positions: positions.map((position) => [position.id, position.title, position.color, position.lower, position.upper, position.entry]),
      showBands,
      fitAll,
      frame,
      pool,
      partial,
    });
    if (signature === sigRef.current) return;
    sigRef.current = signature;

    const prev = prevRef.current;
    const before = chart.timeScale().getVisibleLogicalRange();
    const beforePrice = chart.priceScale("right").getVisibleRange();
    const autoScale = chart.priceScale("right").options().autoScale !== false;
    const following = !before || !prev || before.to >= prev.length - 1;
    const pivot = prev ? candles.findIndex((candle) => candle.time === prev[0].time) : -1;
    const prepended = pivot > 0 ? pivot : 0;
    const tailStable =
      !!prev &&
      pivot === 0 &&
      candles.length >= prev.length &&
      prev.slice(0, -1).every((candle, index) => candles[index] && sameBar(candle, candles[index]));
    if (!prev || !tailStable) series.setData(candles.map(toBar));
    else {
      for (let index = Math.max(prev.length - 1, 0); index < candles.length; index++) series.update(toBar(candles[index]));
    }
    const precision = priceDecimals(candles[candles.length - 1].close);
    priceLabelRef.current = candles[candles.length - 1].close;
    chart.applyOptions({ localization: { priceFormatter: (price: number) => price.toFixed(precision) } });
    for (const line of [series, ...bandsRef.current]) line.applyOptions({ priceFormat: { type: "price", precision, minMove: 10 ** -precision } });
    prevRef.current = candles;
    countRef.current = candles.length;

    boundsRef.current = positions.flatMap((position) => [position.lower, position.upper, position.entry].filter((price): price is number => price !== null && Number.isFinite(price)));
    const bandData = showBands ? bollinger(candles.map((candle) => candle.close)) : [];
    const [upper, mid, lower] = bandsRef.current;
    const points = (pick: "upper" | "mid" | "lower") =>
      showBands ? bandData.map((row) => ({ time: candles[row.index].time as UTCTimestamp, value: row[pick] })) : [];
    upper?.setData(points("upper"));
    mid?.setData(points("mid"));
    lower?.setData(points("lower"));

    for (const line of linesRef.current) series.removePriceLine(line);
    linesRef.current = [];
    for (const position of positions) {
      const add = (price: number | null, style: LineStyle) => {
        if (price === null || !Number.isFinite(price)) return;
        linesRef.current.push(
          series.createPriceLine({
            price,
            color: position.color,
            lineWidth: 2,
            lineStyle: style,
            title: "",
            axisLabelVisible: rangeAxisLabelVisible(),
          }),
        );
      };
      add(position.lower, LineStyle.Dashed);
      add(position.upper, LineStyle.Dashed);
      add(position.entry, LineStyle.Solid);
    }
    const fitToken = `${pool}:${frame}:${fitAll ? "all" : "window"}:${positions.map((position) => position.id).join(",")}`;
    const candlesSame = !!prev && prev.length === candles.length && prev.every((candle, index) => sameBar(candle, candles[index]));
    const appended = prev ? Math.max(0, candles.length - prev.length - prepended) : 0;
    // A view that already reached the first candle grows with the older ones.
    const wholeView = prepended > 0 && !!before && before.from <= 0.5;
    const prevClose = prev?.at(-1)?.close ?? 0;
    const nextClose = candles.at(-1)?.close ?? 0;
    const scaleJump = prevClose > 0 && nextClose > 0 && Math.abs(Math.log(nextClose / prevClose)) > 0.5;
    if (fitRef.current !== fitToken || wholeView) {
      fitWindow(chart, candles.length, fitAll);
      fitRef.current = fitToken;
    } else if (before) {
      const shift = prepended + (following ? appended : 0);
      const from = before.from + shift;
      const to = before.to + shift;
      const now = chart.timeScale().getVisibleLogicalRange();
      if (!now || Math.abs(now.from - from) > 0.25 || Math.abs(now.to - to) > 0.25) {
        chart.timeScale().setVisibleLogicalRange({ from, to });
      }
      if (scaleJump) chart.priceScale("right").applyOptions({ autoScale: true });
      else if (beforePrice && (!autoScale || candlesSame)) chart.priceScale("right").setVisibleRange(beforePrice);
    }
    publishViewport(chart, el, candles.length);
    el.dataset.frame = frame;
    el.dataset.partial = partial ? "1" : "0";
    el.dataset.pool = pool;
    el.dataset.chartReady = "1";
    setShowLatest((chart.timeScale().getVisibleLogicalRange()?.to ?? candles.length) < candles.length - 1);
  }, [candles, positions, showBands, fitAll, frame, pool, partial, palette]);

  function scrollLatest() {
    const chart = chartRef.current;
    const count = countRef.current;
    if (!chart || count === 0) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    const width = range ? range.to - range.from : 162;
    const to = count + 2;
    chart.timeScale().setVisibleLogicalRange({ from: to - width, to });
  }

  function setChartDrag(locked: boolean) {
    const chart = chartRef.current;
    if (!chart) return;
    chart.applyOptions({
      handleScroll: locked ? false : { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: locked
        ? false
        : { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
    });
  }

  function priceAt(clientY: number): number | null {
    const series = candleRef.current;
    const el = host.current;
    if (!series || !el) return null;
    const y = clientY - el.getBoundingClientRect().top;
    const price = series.coordinateToPrice(y);
    return price === null || !Number.isFinite(price) || price <= 0 ? null : price;
  }

  function onHandleDown(handle: SimHandleId, event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = handle;
    setChartDrag(true);
    const price = priceAt(event.clientY);
    if (price !== null) onSimDragRef.current?.(handle, price);
  }

  function onHandleMove(event: PointerEvent<HTMLDivElement>) {
    const handle = dragRef.current;
    if (!handle) return;
    const price = priceAt(event.clientY);
    if (price !== null) onSimDragRef.current?.(handle, price);
  }

  function onHandleUp(event: PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setChartDrag(false);
  }

  const handles: { id: SimHandleId; label: string; price: number; tick: number; y: number }[] =
    simDrag && handleY
      ? [
          { id: "max", label: "Sim Max", price: simDrag.max, tick: simDrag.maxTick, y: handleY.max },
          { id: "entry", label: "Sim Entry", price: simDrag.entry, tick: simDrag.entryTick, y: handleY.entry },
          { id: "min", label: "Sim Min", price: simDrag.min, tick: simDrag.minTick, y: handleY.min },
        ]
      : [];

  return (
    <div className="chart-slot">
      <div ref={host} className="chart-frame" data-chart-canvas />
      {handles.length ? (
        <div className="sim-handles" data-sim-handles>
          {handles.map((handle) => (
            <div
              key={handle.id}
              className={`sim-handle sim-handle-${handle.id}`}
              role="slider"
              aria-label={handle.label}
              aria-valuenow={handle.price}
              data-sim-handle={handle.id}
              data-price={handle.price}
              data-tick={handle.tick}
              style={{ top: handle.y }}
              onPointerDown={(event) => onHandleDown(handle.id, event)}
              onPointerMove={onHandleMove}
              onPointerUp={onHandleUp}
              onPointerCancel={onHandleUp}
            >
              <span className="sim-handle-label">
                {handle.label} {handle.price.toPrecision(6)}
                {handle.id === "entry" ? <span className="sim-handle-split">{simDrag?.splitLabel}</span> : null}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {showLatest ? (
        <button type="button" className="scroll-latest" data-scroll-latest onClick={scrollLatest}>
          Latest
        </button>
      ) : null}
    </div>
  );
}
