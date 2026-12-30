import {
  AreaSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, PriceScaleMode, createChart,
  type IChartApi, type IPriceLine, type Logical, type ISeriesApi, type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import type { Market } from "../shared/markets.ts";
import type { Blip, Position } from "../shared/types.ts";
import { saved, api, decimals, go, onQuotes, price as fmt, usd, useStore, who } from "./store.ts";
import { pfpUrl } from "./ui.tsx";

interface Bar { time: number; open: number; high: number; low: number; close: number; volume: number }
type Kind = "candles" | "heikin" | "line" | "area";
const TFS: [string, number][] = [["5s", 5], ["1m", 60], ["5m", 300], ["15m", 900], ["1h", 3600], ["4h", 14400], ["1d", 86400]];
const KINDS: [Kind, string][] = [["candles", "Candles"], ["heikin", "Heikin Ashi"], ["line", "Line"], ["area", "Area"]];
const STUDIES = [["ema", "EMA 9 / 21"], ["bb", "Bollinger bands"], ["vwap", "VWAP"], ["vol", "Volume"], ["rsi", "RSI 14"], ["macd", "MACD"]] as const;
type Study = (typeof STUDIES)[number][0];
const LIGHT = { up: "#2f9e76", down: "#d2503f", ink: "#12241d", tag: "#12241d", muted: "#5d7068", line: "#e6eeea", hair: "#9db0a7", a: "#c98a1b", b: "#4667c9", c: "#8a5bb8", band: "#8fa69b", mid: "#b9c8c1" };
const DARK: typeof LIGHT = { up: "#46c795", down: "#ee6f5c", ink: "#e6f2ec", tag: "#35564a", muted: "#8fa79c", line: "#172a23", hair: "#4a665a", a: "#e3ae4c", b: "#86a3f5", c: "#bd93e6", band: "#5d7d70", mid: "#3c564b" };

const ema = (v: number[], n: number) => { const k = 2 / (n + 1); let p = v[0]; return v.map((x, i) => (p = i ? x * k + p * (1 - k) : x)); };
function bands(v: number[], n = 20) {
  return v.map((_, i) => {
    if (i < n - 1) return null;
    const s = v.slice(i - n + 1, i + 1), m = s.reduce((a, b) => a + b, 0) / n, d = Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / n);
    return [m + 2 * d, m, m - 2 * d] as const;
  });
}
function rsi(v: number[], n = 14) {
  let g = 0, l = 0;
  return v.map((x, i) => {
    if (!i) return null;
    const d = x - v[i - 1], up = Math.max(0, d), dn = Math.max(0, -d);
    if (i <= n) { g += up / n; l += dn / n; if (i < n) return null; } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
    return g + l === 0 ? 50 : (100 * g) / (g + l);
  });
}
function vwap(b: Bar[]) {
  let pv = 0, vol = 0, day = -1;
  return b.map((x) => { const d = Math.floor(x.time / 86400); if (d !== day) { day = d; pv = vol = 0; } pv += ((x.high + x.low + x.close) / 3) * x.volume; vol += x.volume; return vol ? pv / vol : null; });
}
function heikin(b: Bar[]): Bar[] {
  let o = 0, c = 0;
  return b.map((x, i) => { const close = (x.open + x.high + x.low + x.close) / 4, open = i ? (o + c) / 2 : (x.open + x.close) / 2; o = open; c = close; return { ...x, open, close, high: Math.max(x.high, open, close), low: Math.min(x.low, open, close) }; });
}
type Point = { time: UTCTimestamp; value?: number; color?: string };
type Layer = { series: ISeriesApi<any>; data: (b: Bar[]) => any[] };

const load = <T,>(k: string, d: T): T => { try { const v = JSON.parse(saved.get(k) ?? "") as T; return v === null || typeof v !== typeof d || Array.isArray(v) !== Array.isArray(d) ? d : v; } catch { return d; } };

/** Everyone's recent entries as round pfps, kept glued to the chart while it pans and zooms. */
function Blips({ market, step, locate }: { market: string; step: number; locate: (at: number, price: number) => { x: number; y: number } | null }) {
  const [rows, setRows] = useState<Blip[]>([]), layer = useRef<HTMLDivElement>(null), find = useRef(locate), me = useStore((s) => s.me?.wallet);
  find.current = locate;
  useEffect(() => {
    let dead = false;
    const pull = () => api<Blip[]>(`/trades?market=${market}`).then((r) => { if (!dead) setRows(r); }, () => {});
    setRows([]); void pull(); const t = setInterval(pull, 4000);
    return () => { dead = true; clearInterval(t); };
  }, [market]);
  useEffect(() => {
    let f = 0;
    const place = () => {
      const els = layer.current?.children, put: { x: number; y: number; el: HTMLElement; n: number }[] = [];
      for (let i = 0; els && i < rows.length; i++) {
        const el = els[i] as HTMLElement | undefined, at = el && find.current(rows[i].at, rows[i].entry);
        if (!el) continue;
        if (!at) { el.style.display = "none"; continue; }
        const near = put.find((p) => Math.hypot(p.x - at.x, p.y - at.y) < 22);
        if (near) { near.n++; el.style.display = "none"; continue; }
        el.style.display = ""; el.style.transform = `translate(${at.x}px,${at.y}px)`; el.classList.toggle("flip", at.y < 120); put.push({ ...at, el, n: 1 });
      }
      for (const p of put) { const v = p.n > 1 ? String(p.n) : ""; if (p.el.dataset.n !== v) p.el.dataset.n = v; }
      f = requestAnimationFrame(place);
    };
    f = requestAnimationFrame(place); return () => cancelAnimationFrame(f);
  }, [rows, step]);
  return <div className="blips" ref={layer}>{rows.map((r) => <button key={r.id} className={`blip ${r.side} ${r.open ? "live" : ""}`} style={{ display: "none" }} onClick={() => go(`/u/${r.wallet}`)} aria-label={`${who(r)}, ${r.side} ${r.leverage}x at ${fmt(r.entry)}`}>
    <img src={pfpUrl(r.wallet, r.pfp)} alt="" width="26" height="26" /><span className="tip"><b>{r.wallet === me ? "You" : who(r)}</b><span className="num"><em className={r.side === "long" ? "up" : "down"}>{r.side === "long" ? "Long" : "Short"} {r.leverage}x</em> with {usd(r.margin, 0)}</span><span className="num">In at {fmt(r.entry)}</span><span className="num">{r.open ? "Still open" : r.paid > 0 ? `Earned ${usd(r.paid)}` : "Closed, no payout"}</span></span></button>)}</div>;
}

export function Chart({ market, positions, rooms }: { market: Market; positions: Position[]; rooms: number[] }) {
  const box = useRef<HTMLDivElement>(null), wrap = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null), layers = useRef<Layer[]>([]), bars = useRef<Bar[]>([]), lines = useRef<IPriceLine[]>([]);
  const dark = useStore((s) => s.dark), C = dark ? DARK : LIGHT, [crowd, setCrowd] = useState(() => load("pm.crowd", false));
  const [tf, setTf] = useState(() => { const v = load("pm.tf", "1m"); return TFS.some(([k]) => k === v) ? v : "1m"; });
  const [kind, setKind] = useState<Kind>(() => load("pm.kind", "candles"));
  const [on, setOn] = useState<Study[]>(() => load("pm.studies", ["ema", "vol"]));
  const [log, setLog] = useState(false), [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [hover, setHover] = useState<Bar | null>(null), [last, setLast] = useState<Bar | null>(null), [version, setVersion] = useState(0);
  const step = TFS.find(([k]) => k === tf)?.[1] ?? 60;

  useEffect(() => { saved.set("pm.tf", JSON.stringify(tf)); saved.set("pm.kind", JSON.stringify(kind)); saved.set("pm.studies", JSON.stringify(on)); saved.set("pm.crowd", JSON.stringify(crowd)); }, [tf, kind, on, crowd]);
  useEffect(() => {
    const f = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && menu.current?.contains(document.activeElement)) { setOpen(false); menu.current.querySelector("button")?.focus(); } };
    addEventListener("pointerdown", f); addEventListener("keydown", k); return () => { removeEventListener("pointerdown", f); removeEventListener("keydown", k); };
  }, []);

  // Build the chart and its layers whenever the look changes.
  useEffect(() => {
    const p = bars.current[bars.current.length - 1]?.close ?? 100, precision = decimals(p), priceFormat = { type: "price" as const, precision, minMove: 10 ** -precision };
    const c = createChart(box.current!, {
      autoSize: true,
      handleScroll: { vertTouchDrag: false }, // let a thumb scroll the page past the chart
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: C.muted, fontFamily: "Schibsted Grotesk Variable, sans-serif", fontSize: 11, panes: { separatorColor: C.line, separatorHoverColor: C.mid } },
      grid: { vertLines: { visible: false }, horzLines: { color: C.line } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: C.hair, labelBackgroundColor: C.tag }, horzLine: { color: C.hair, labelBackgroundColor: C.tag } },
      rightPriceScale: { borderVisible: false, mode: log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal, scaleMargins: { top: 0.14, bottom: on.includes("vol") ? 0.2 : 0.08 } },
      timeScale: {
        borderVisible: false, timeVisible: true, secondsVisible: step < 60, rightOffset: 6, barSpacing: 8,
        tickMarkFormatter: (t: number, type: number) => { const d = new Date(t * 1000); return type < 3 ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(type === 4 ? { second: "2-digit" } : {}) }); },
      },
      localization: { timeFormatter: (t: number) => new Date(t * 1000).toLocaleString("en-GB", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", ...(step < 60 ? { second: "2-digit" } : {}) }) },
    });
    const out: Layer[] = [];
    const T = (b: Bar) => b.time as UTCTimestamp;
    const line = (color: string, pick: (b: Bar[]) => (number | null)[], pane = 0, opts = {}) => {
      const series = c.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat, ...opts }, pane);
      out.push({ series, data: (b) => { const v = pick(b); return b.map((x, i): Point => (v[i] === null ? { time: T(x) } : { time: T(x), value: v[i]! })); } });
      return series;
    };
    if (kind === "candles" || kind === "heikin") out.push({
      series: c.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false, priceFormat }),
      data: (b) => (kind === "heikin" ? heikin(b) : b).map((x) => ({ time: T(x), open: x.open, high: x.high, low: x.low, close: x.close })),
    });
    else out.push({
      series: kind === "line" ? c.addSeries(LineSeries, { color: C.up, lineWidth: 2, priceFormat }) : c.addSeries(AreaSeries, { lineColor: C.up, topColor: "rgba(79,195,151,.32)", bottomColor: "rgba(79,195,151,0)", lineWidth: 2, priceFormat }),
      data: (b) => b.map((x) => ({ time: T(x), value: x.close })),
    });
    if (on.includes("ema")) { line(C.a, (b) => ema(b.map((x) => x.close), 9)); line(C.b, (b) => ema(b.map((x) => x.close), 21)); }
    if (on.includes("bb")) for (const i of [0, 1, 2]) line(i === 1 ? C.mid : C.band, (b) => bands(b.map((x) => x.close)).map((x) => x && x[i]));
    if (on.includes("vwap")) line(C.c, vwap, 0, { lineWidth: 2 });
    if (on.includes("vol")) {
      const series = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false });
      series.priceScale().applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });
      out.push({ series, data: (b) => b.map((x) => ({ time: T(x), value: x.volume, color: x.close >= x.open ? "rgba(79,195,151,.4)" : "rgba(210,80,63,.28)" })) });
    }
    let pane = 1;
    if (on.includes("rsi")) {
      const s = line(C.c, (b) => rsi(b.map((x) => x.close)), pane++, { lineWidth: 2, lastValueVisible: true, priceFormat: { type: "price", precision: 1, minMove: 0.1 } });
      for (const price of [70, 30]) s.createPriceLine({ price, color: C.mid, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
    }
    if (on.includes("macd")) {
      const calc = (b: Bar[]) => { const v = b.map((x) => x.close), f = ema(v, 12), s = ema(v, 26), m = f.map((x, i) => x - s[i]); return { m, sig: ema(m, 9) }; };
      const h = c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat }, pane);
      out.push({ series: h, data: (b) => { const { m, sig } = calc(b); return b.map((x, i) => ({ time: T(x), value: m[i] - sig[i], color: m[i] >= sig[i] ? "rgba(79,195,151,.55)" : "rgba(210,80,63,.45)" })); } });
      line(C.b, (b) => calc(b).m, pane); line(C.a, (b) => calc(b).sig, pane);
    }
    c.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 3.4));
    c.subscribeCrosshairMove((e) => setHover(e.time === undefined ? null : bars.current.find((b) => b.time === e.time) ?? null));
    chart.current = c; layers.current = out; lines.current = [];
    if (bars.current.length) for (const l of out) l.series.setData(l.data(bars.current));
    setVersion((v) => v + 1);
    return () => { chart.current = null; layers.current = []; c.remove(); };
  }, [kind, on, log, step, market.id, status === "ok", dark]);

  // Load history, then keep the last bar alive from the price stream.
  useEffect(() => {
    let dead = false;
    bars.current = []; setStatus("loading"); setLast(null); setHover(null);
    const pull = async (first: boolean) => {
      try {
        const data = await api<Bar[]>(`/candles?market=${market.id}&tf=${tf}`);
        if (dead) return;
        if (!data.length) { if (first) setStatus("empty"); return; }
        const live = bars.current[bars.current.length - 1], end = data[data.length - 1];
        if (live && live.time === end.time) { end.close = live.close; end.high = Math.max(end.high, live.high); end.low = Math.min(end.low, live.low); }
        else if (live && live.time > end.time) data.push(live);
        bars.current = data; setLast({ ...data[data.length - 1] }); setStatus("ok");
        for (const l of layers.current) l.series.setData(l.data(data));
        if (first) chart.current?.timeScale().applyOptions({ rightOffset: 6 });
      } catch { if (!dead && first) setStatus("error"); }
    };
    let timer = 0;
    const loop = async () => { await pull(!bars.current.length); if (!dead) timer = window.setTimeout(loop, step < 60 || !bars.current.length ? 5_000 : 45_000); };
    void loop();
    const off = onQuotes((q) => {
      const x = q[market.id];
      if (!x || !bars.current.length) return;
      const time = Math.floor(x.ts / 1000 / step) * step, b = bars.current[bars.current.length - 1];
      if (time < b.time) return;
      if (time === b.time) { b.close = x.price; b.high = Math.max(b.high, x.price); b.low = Math.min(b.low, x.price); }
      else bars.current.push({ time, open: b.close, high: Math.max(b.close, x.price), low: Math.min(b.close, x.price), close: x.price, volume: 0 });
      for (const l of layers.current) { const d = l.data(bars.current); l.series.update(d[d.length - 1]); }
      setLast({ ...bars.current[bars.current.length - 1] });
    });
    return () => { dead = true; clearTimeout(timer); off(); };
  }, [market.id, tf, step]);

  // Entry, profit-cap and liquidation lines for open trades.
  const sig = positions.map((p) => p.id).join() + ":" + rooms.map((r) => Math.round(r)).join();
  useEffect(() => {
    const s = layers.current[0]?.series;
    if (!s) return;
    for (const l of lines.current) s.removePriceLine(l);
    lines.current = positions.flatMap((p, i) => {
      const d = p.side === "long" ? 1 : -1, size = p.margin * p.leverage;
      const add = (price: number, color: string, title: string, lineStyle: LineStyle) => s.createPriceLine({ price, color, title, lineStyle, lineWidth: 1, axisLabelVisible: true });
      return [
        add(p.entry, dark ? "#7d9c8f" : C.ink, `${p.side === "long" ? "Long" : "Short"} ${p.leverage}x`, LineStyle.Solid),
        add(p.entry * (1 + (d * rooms[i]) / size), C.up, "Cap", LineStyle.Dashed),
        add(p.entry * (1 - d / p.leverage), C.down, "Liquidation", LineStyle.Dotted),
      ];
    });
  }, [sig, version]);

  const locate = (at: number, value: number) => {
    const c = chart.current, s = layers.current[0]?.series, all = bars.current;
    if (!c || !s || !all.length || !box.current) return null;
    const time = Math.floor(at / 1000 / step) * step;
    if (time < all[0].time) return null;
    let i = all.length - 1; while (i > 0 && all[i].time > time) i--;
    const x = c.timeScale().logicalToCoordinate(i as Logical), y = s.priceToCoordinate(value), w = c.timeScale().width(), h = c.panes()[0].getHeight();
    return x === null || y === null || x < 0 || x > w || y < 0 || y > h ? null : { x, y };
  };
  const b = hover ?? last, chg = b ? (b.close / b.open - 1) * 100 : 0;
  const toggle = (s: Study) => setOn((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]));
  return (
    <div className="chart" ref={wrap}>
      <div className="chart-bar">
        <div className="seg" role="group" aria-label="Timeframe">{TFS.map(([k]) => <button key={k} aria-pressed={k === tf} onClick={() => setTf(k)}>{k}</button>)}</div>
        <label className="crowd"><input type="checkbox" checked={crowd} onChange={() => setCrowd(!crowd)} />Show other traders</label>
        <div className="menu" ref={menu}>
          <button className="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>Chart settings</button>
          {open && <div className="pop">
            <p>Style</p>{KINDS.map(([k, n]) => <label key={k}><input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />{n}</label>)}
            <p>Indicators</p>{STUDIES.map(([k, n]) => <label key={k}><input type="checkbox" checked={on.includes(k)} onChange={() => toggle(k)} />{n}</label>)}
            <p>Scale</p><label><input type="checkbox" checked={log} onChange={() => setLog(!log)} />Logarithmic</label>
          </div>}
        </div>
        {document.fullscreenEnabled && <button className="ghost full" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : wrap.current?.requestFullscreen())}>Full screen</button>}
      </div>
      <div className="chart-body">
        {b && <div className="ohlc num"><span>O {fmt(b.open)}</span><span>H {fmt(b.high)}</span><span>L {fmt(b.low)}</span><span>C {fmt(b.close)}</span><span className={chg >= 0 ? "up" : "down"}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span></div>}
        <div className="canvas" ref={box} />
        {crowd && status === "ok" && <Blips market={market.id} step={step} locate={locate} />}
        {status !== "ok" && <div className="chart-note">{status === "loading" ? "Loading prices" : status === "empty" ? "Collecting the first prices for this view" : "Price history isn't loading. Trying again shortly."}</div>}
      </div>
    </div>
  );
}
