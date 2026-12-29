import { openDb } from "../server/db.ts";
import { Engine, type Holders } from "../server/engine.ts";
import { Treasury } from "../server/treasury.ts";
import type { Position, Quote, Win } from "../shared/types.ts";

export const SOL = 1e9;
const TIERS = [{ minPct: 2, paper: 2500, label: "Gold" }, { minPct: 1, paper: 1000, label: "Silver" }, { minPct: 0.1, paper: 100, label: "Bronze" }];

/** SOL is $100 here, so a 100 SOL pool is $10,000 and the 5% cap is $500: the example from the brief. */
export async function game(opts: { poolSol?: number; holders?: Record<string, number>; excluded?: string[]; db?: ReturnType<typeof openDb>; start?: number } = {}) {
  const db = opts.db ?? openDb(":memory:");
  const treasury = new Treasury(db, 0);
  treasury.set((opts.poolSol ?? 100) * SOL);
  let now = opts.start ?? 1_000 * 600_000 + 1_000;
  const live = new Map(Object.entries(opts.holders ?? { ann: 2.5, bob: 1.2, cat: 0.3 }));
  let snap = new Map(live);
  const holders: Holders = { livePct: (w) => live.get(w) ?? 0, snapshotPct: (w) => snap.get(w) ?? 0, takeSnapshot: async () => { snap = new Map(live); } };
  const quotes = new Map<string, Quote>();
  const wins: Win[] = [];
  const closed: Position[] = [];
  const engine = new Engine({
    db, treasury, holders, quote: (m) => quotes.get(m), now: () => now,
    config: { roundMs: 600_000, tiers: TIERS, capPct: 5, maxPositions: 5, minMargin: 1, fillDelayMs: 1500, excluded: new Set(opts.excluded ?? []) },
    onWin: (w) => wins.push(w), onClosed: (p) => closed.push(p),
  });
  const price = (m: string, p: number) => { quotes.set(m, { price: p, prevDay: p, ts: now }); engine.tick(m, p, now); };
  const g = {
    db, treasury, engine, live, quotes, wins, closed, price,
    now: () => now,
    wait: (ms: number) => { now += ms; },
    to: (t: number) => { now = t; },
    /** Places an order and fills it at `p`. */
    open: (w: string, m: string, side: "long" | "short", margin: number, leverage: number, p: number) => {
      price(m, p); engine.placeOrder(w, { market: m, side, margin, leverage }); now += 1500; price(m, p);
    },
    endRound: async (prices: Record<string, number>) => {
      now = engine.round.end - 500; for (const [m, p] of Object.entries(prices)) quotes.set(m, { price: p, prevDay: p, ts: now });
      now = engine.round.end + 1; await engine.clock();
    },
  };
  await engine.start();
  price("SOL", 100); price("BTC", 50_000); price("ETH", 2_000); price("NVDA", 140);
  return g;
}
