import WebSocket from "ws";
import type { Market } from "../shared/markets.ts";
import type { Quote } from "../shared/types.ts";

export interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number }
export const TIMEFRAMES: Record<string, { seconds: number; bars: number; ttl: number }> = {
  "5s": { seconds: 5, bars: 720, ttl: 1_000 },
  "1m": { seconds: 60, bars: 300, ttl: 45_000 },
  "5m": { seconds: 300, bars: 300, ttl: 60_000 },
  "15m": { seconds: 900, bars: 300, ttl: 120_000 },
  "1h": { seconds: 3600, bars: 300, ttl: 300_000 },
  "4h": { seconds: 14400, bars: 300, ttl: 600_000 },
  "1d": { seconds: 86400, bars: 300, ttl: 900_000 },
};
const INFO = "https://api.hyperliquid.xyz/info";
// The exchange allows about 1,200 request points a minute per IP; one candle request costs about 25.
const CALLS_PER_MIN = 42;

/** Live mark prices (about one per second per market) plus candle history, both from Hyperliquid. */
export class PriceFeed {
  readonly quotes = new Map<string, Quote>();
  private live = new Map<string, Candle[]>();
  private calls: number[] = [];
  private markets: Market[] = [];
  private listeners: ((market: string, price: number, ts: number) => void)[] = [];
  private byFeed = new Map<string, Market>();
  private ws: WebSocket | null = null;
  private lastMessage = 0;
  private retry = 0;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private cache = new Map<string, { at: number; data: Candle[]; pending: Promise<Candle[]> | null }>();

  onTick(fn: (market: string, price: number, ts: number) => void) { this.listeners.push(fn); }
  price(market: string): Quote | undefined { return this.quotes.get(market); }

  /** Replaces the market list; new listings are picked up without a reconnect. */
  setMarkets(list: Market[]) {
    const known = this.byFeed;
    this.markets = list;
    this.byFeed = new Map(list.map((m) => [m.feed, m]));
    if (this.ws?.readyState === WebSocket.OPEN) this.subscribe(this.ws, list.filter((m) => !known.has(m.feed)));
  }
  private subscribe(ws: WebSocket, list: Market[]) {
    for (const m of list) ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "activeAssetCtx", coin: m.feed } }));
  }

  start() {
    this.connect();
    this.timer = setInterval(() => {
      if (this.ws?.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastMessage > 12_000) this.ws.terminate();
      else this.ws.send(JSON.stringify({ method: "ping" }));
    }, 5_000);
  }
  stop() { this.stopped = true; if (this.timer) clearInterval(this.timer); this.ws?.terminate(); }

  private connect() {
    if (this.stopped) return;
    const ws = (this.ws = new WebSocket("wss://api.hyperliquid.xyz/ws", { handshakeTimeout: 10_000 }));
    ws.on("open", () => {
      this.lastMessage = Date.now();
      this.subscribe(ws, this.markets);
    });
    ws.on("message", (raw) => {
      this.lastMessage = Date.now();
      this.retry = 0;
      let msg: any;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.channel !== "activeAssetCtx") return;
      const market = this.byFeed.get(msg.data?.coin);
      const price = Number(msg.data?.ctx?.markPx);
      if (market && price > 0) this.push(market.id, price, Number(msg.data.ctx.prevDayPx) || price, Date.now());
    });
    ws.on("error", () => {});
    ws.on("close", () => { if (!this.stopped) setTimeout(() => this.connect(), Math.min(10_000, 500 * 2 ** this.retry++)); });
  }

  push(market: string, price: number, prevDay: number, ts: number) {
    this.quotes.set(market, { price, prevDay, ts });
    let bars = this.live.get(market);
    if (!bars) this.live.set(market, (bars = []));
    const { seconds, bars: keep } = TIMEFRAMES["5s"], time = Math.floor(ts / 1000 / seconds) * seconds, last = bars[bars.length - 1];
    if (last?.time === time) { last.high = Math.max(last.high, price); last.low = Math.min(last.low, price); last.close = price; }
    else {
      const open = last?.close ?? price;
      bars.push({ time, open, high: Math.max(open, price), low: Math.min(open, price), close: price, volume: 0 });
      if (bars.length > keep + 60) bars.splice(0, 60);
    }
    for (const fn of this.listeners) fn(market, price, ts);
  }

  /** True when a request for these bars would not reach the exchange. */
  isCached(market: Market, tf: string): boolean {
    const hit = this.cache.get(`${market.id}:${tf}`);
    return tf === "5s" || (!!hit && (!!hit.pending || Date.now() - hit.at < TIMEFRAMES[tf].ttl));
  }
  async candles(market: Market, tf: string): Promise<Candle[]> {
    const spec = TIMEFRAMES[tf];
    if (tf === "5s") return this.live.get(market.id) ?? [];
    const key = `${market.id}:${tf}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < spec.ttl) return hit.data;
    if (hit?.pending) return hit.pending;
    const pending = this.fetchCandles(market, tf).then(
      (data) => { this.cache.set(key, { at: Date.now(), data, pending: null }); return data; },
      (error) => {
        if (hit) { this.cache.set(key, { at: Date.now() - spec.ttl + 5_000, data: hit.data, pending: null }); return hit.data; } // keep the old bars, try again in 5s
        this.cache.delete(key);
        throw error;
      },
    );
    this.cache.set(key, { at: hit?.at ?? 0, data: hit?.data ?? [], pending });
    return pending;
  }
  private async fetchCandles(market: Market, tf: string): Promise<Candle[]> {
    const { seconds, bars } = TIMEFRAMES[tf], now = Date.now();
    this.calls = this.calls.filter((t) => t > now - 60_000);
    if (this.calls.length >= CALLS_PER_MIN) throw new Error("Price history is busy");
    this.calls.push(now);
    const endTime = Date.now();
    const res = await fetch(INFO, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({ type: "candleSnapshot", req: { coin: market.feed, interval: tf, startTime: endTime - seconds * bars * 1000, endTime } }),
    });
    if (!res.ok) throw new Error(`Price history returned ${res.status}`);
    const rows = (await res.json()) as { t: number; o: string; h: string; l: string; c: string; v: string }[];
    return rows.map((r) => ({ time: Math.floor(r.t / 1000), open: +r.o, high: +r.h, low: +r.l, close: +r.c, volume: +r.v }));
  }
}
