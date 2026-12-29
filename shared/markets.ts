export type MarketKind = "crypto" | "stock" | "index" | "commodity" | "fx";
/** `id` is unique and URL-safe; `feed` is the Hyperliquid coin name ("xyz:" is its 24/7 stock exchange). */
export interface Market { id: string; symbol: string; name: string; kind: MarketKind; maxLeverage: number; feed: string; logo: boolean }

const m = (id: string, name: string, kind: MarketKind, feed = id): Market => ({ id, symbol: id, name, kind, maxLeverage: 100, feed, logo: true });
/** Used until the full list has loaded from the exchange, and as the fallback if it can't be reached. */
export const MARKETS: Market[] = [
  m("SOL", "Solana", "crypto"), m("BTC", "Bitcoin", "crypto"), m("ETH", "Ethereum", "crypto"),
  m("NVDA", "NVIDIA", "stock", "xyz:NVDA"), m("TSLA", "Tesla", "stock", "xyz:TSLA"), m("AAPL", "Apple", "stock", "xyz:AAPL"), m("SP500", "S&P 500", "index", "xyz:SP500"),
];
export const MARKET_BY_ID = new Map(MARKETS.map((x) => [x.id, x]));
export function setMarkets(list: Market[]) {
  MARKETS.splice(0, MARKETS.length, ...list);
  MARKET_BY_ID.clear();
  for (const x of list) MARKET_BY_ID.set(x.id, x);
}
