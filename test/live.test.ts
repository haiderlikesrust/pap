// Regressions for the live-mode money path: each of these once paid wrong, or could have.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import { ChainHolders, Payer, outcome, type Outcome } from "../server/chain.ts";
import { kvGet, openDb } from "../server/db.ts";
import { marketId } from "../server/markets.ts";
import { PriceFeed } from "../server/prices.ts";
import { Treasury } from "../server/treasury.ts";
import { MARKETS, setMarkets } from "../shared/markets.ts";
import { SOL, game } from "./helpers.ts";

function owed(wins: [string, number][]) {
  const db = openDb(":memory:");
  const add = (w: string, lamports: number) => {
    const { lastInsertRowid } = db.prepare("INSERT INTO positions (wallet, round_id, market, side, margin, leverage, entry, opened_at) VALUES (?, 1, 'BTC', 'long', 1, 1, 1, 1)").run(w);
    db.prepare("INSERT INTO payouts (position_id, wallet, lamports, usd, created_at) VALUES (?, ?, ?, 1, 1)").run(lastInsertRowid, w, lamports);
  };
  for (const [w, l] of wins) add(w, l);
  return { db, add };
}
const quiet = async (fn: () => Promise<void>) => { const log = console.log; console.log = () => {}; try { await fn(); } finally { console.log = log; } };

test("a payment that landed but isn't confirmed to us yet is not subtracted twice", () => quiet(async () => {
  const { db } = owed([["a", 5 * SOL]]);
  const treasury = new Treasury(db, 0);
  let wallet = 100 * SOL, state: Outcome = "pending", n = 0;
  const payer = new Payer({ db, treasury, minLamports: 1, enabled: true, balance: async () => wallet, rpc: {
    sign: async () => ({ raw: new Uint8Array([1]), signature: `s${n++}`, lastValid: 1, fee: 0 }), send: async () => { wallet -= 5 * SOL; }, outcome: async () => state,
  } });
  await payer.run();
  assert.equal(treasury.inFlight, 1);
  await treasury.refresh(async () => wallet); // the 5-second balance job lands here
  assert.equal(treasury.available(), 95 * SOL);
  assert.equal(new Treasury(db, 0).inFlight, 1, "a restart remembers the open payment");
  state = "ok"; await payer.run();
  assert.equal(treasury.inFlight, 0);
  assert.ok(Math.abs(treasury.available() - 95 * SOL) < 10_000);
}));

test("payments that never land don't use up a wallet's tries", () => quiet(async () => {
  const { db, add } = owed([["a", 5000]]);
  const treasury = new Treasury(db, 0); treasury.set(1e12);
  let state: Outcome = "expired", n = 0; const paid: number[] = [];
  const payer = new Payer({ db, treasury, minLamports: 1, enabled: true, rpc: {
    sign: async (t) => { if (state === "ok") paid.push(...t.map((x) => x.lamports)); return { raw: new Uint8Array([1]), signature: `s${n++}`, lastValid: 1, fee: 0 }; }, send: async () => {}, outcome: async () => state,
  } });
  for (let i = 0; i < 12; i++) await payer.run();
  add("a", 700);
  state = "ok";
  for (let i = 0; i < 3; i++) await payer.run();
  assert.equal((db.prepare("SELECT SUM(lamports) AS s FROM payouts WHERE status = 'paid'").get() as any).s, 5700);
}));

test("a payment only counts as failed or lost when that is final", async () => {
  const ask = (status: object | null, slot = 1000, blockHeight = 900) => outcome({
    getEpochInfo: async () => ({ blockHeight, absoluteSlot: 1000 }), getSignatureStatuses: async () => ({ context: { slot }, value: [status] }),
  } as any, "sig", 500);
  assert.equal(await ask({ err: { x: 1 }, confirmationStatus: "processed", slot: 1 }), "pending"); // may be on a dropped fork
  assert.equal(await ask({ err: { x: 1 }, confirmationStatus: "confirmed", slot: 1 }), "failed");
  assert.equal(await ask({ err: null, confirmationStatus: "confirmed", slot: 1 }), "ok");
  assert.equal(await ask(null), "expired");
  assert.equal(await ask(null, 990), "pending"); // this node hasn't caught up, so it may just not know yet
  assert.equal(await ask(null, 1000, 510), "pending");
});

const mint = Keypair.generate().publicKey, ann = Keypair.generate().publicKey;
function chain(answer: { held: bigint | null; fail?: number }) {
  return {
    getAccountInfo: async () => ({ owner: PublicKey.default }),
    getTokenSupply: async () => ({ value: { amount: "1000" } }),
    getProgramAccounts: async () => {
      if (answer.fail) { answer.fail--; throw new Error("rpc down"); }
      if (answer.held === null) return [];
      const data = Buffer.alloc(40); ann.toBuffer().copy(data); data.writeBigUInt64LE(answer.held, 32);
      return [{ account: { data } }];
    },
  } as any;
}
test("an empty or partial holder list is refused and the last good one is kept", async () => {
  const answer: { held: bigint | null } = { held: 1000n }, h = new ChainHolders(chain(answer), mint, openDb(":memory:"), 0.1, 1);
  await h.refresh();
  for (const held of [null, 400n]) { answer.held = held; await assert.rejects(h.refresh(), /incomplete/); }
  assert.equal(h.livePct(ann.toBase58()), 100);
});
test("after a restart holdings are loaded before anyone is judged", () => quiet(async () => {
  const db = openDb(":memory:");
  await new ChainHolders(chain({ held: 1000n }), mint, db, 0.1, 1).takeSnapshot(7);
  const again = new ChainHolders(chain({ held: 1000n, fail: 4 }), mint, db, 0.1, 1);
  await again.takeSnapshot(7);
  assert.equal(again.livePct(ann.toBase58()), 100);
}));
test("a round never starts from an empty snapshot when the RPC is down", () => quiet(async () => {
  const db = openDb(":memory:"), h = new ChainHolders(chain({ held: 1000n, fail: 5 }), mint, db, 0.1, 1);
  await h.takeSnapshot(7);
  assert.equal(h.snapshotPct(ann.toBase58()), 100);
  assert.equal(JSON.parse(kvGet(db, "snapshot")!).holders.length, 1);
}));

test("a market id is never handed to a different asset", () => {
  const ids = new Map<string, string>();
  assert.equal(marketId("STX", ids), "STX");
  assert.equal(marketId("xyz:STX", ids), "STX-US");
  const later = new Map(JSON.parse(JSON.stringify([...ids])) as [string, string][]); // Stacks is delisted, then the server restarts
  assert.equal(marketId("xyz:STX", later), "STX-US");
  marketId("xyz:TSLA", later);
  assert.equal(marketId("TSLA", later), "TSLA-US"); // a coin that lists under a stock's name later
});

test("nothing is closed for nothing while the wallet balance is unknown", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 100, 10, 50_000);
  g.treasury.ready = false; g.treasury.set(0); g.treasury.ready = false;
  g.price("SOL", 100); g.price("BTC", 60_000);
  g.engine.requestClose("ann", g.engine.me("ann").positions[0].id); g.wait(2000); g.price("SOL", 100); g.price("BTC", 60_000);
  assert.equal(g.closed.length, 0);
  g.treasury.set(100 * SOL); g.price("BTC", 60_000);
  assert.equal(g.closed.length, 1);
  assert.ok(g.closed[0].payoutUsd > 0);
});

test("hitting the cap on one market doesn't cash in another on an old price", async () => {
  const g = await game();
  g.open("ann", "NVDA", "long", 100, 10, 140); g.price("NVDA", 154); // +$100, then NVDA goes quiet
  g.open("ann", "BTC", "long", 1000, 10, 50_000);
  g.wait(120_000); g.price("SOL", 100); g.price("BTC", 53_000);
  assert.deepEqual(g.closed.map((p) => [p.market, p.reason, Math.round(p.payoutUsd)]), [["BTC", "cap", 500]]);
});

test("winners wait for a current SOL price", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 1000, 10, 50_000);
  g.wait(60_000); g.price("BTC", 56_000);
  assert.equal(g.closed.length, 0);
  g.price("SOL", 100); g.price("BTC", 56_000);
  assert.equal(g.closed[0].reason, "cap");
});

test("two markets on the same thing can't be used as both sides", async () => {
  const before = [...MARKETS], like = (id: string) => ({ ...before[0], id, symbol: id });
  setMarkets([...before, like("SOXL"), like("SOXS"), like("GOLD"), like("PAXG")]);
  try {
    const g = await game();
    for (const m of ["SOXL", "SOXS", "GOLD", "PAXG"]) g.price(m, 10);
    const go = (market: string, side: string) => g.engine.placeOrder("ann", { market, side, margin: 10, leverage: 5 });
    go("GOLD", "long"); go("SOXL", "long");
    assert.throws(() => go("PAXG", "short"), /other side of your GOLD/);
    assert.throws(() => go("SOXS", "long"), /other side of your SOXL/);
    go("SOXS", "short"); go("PAXG", "long");
  } finally { setMarkets(before); }
});

test("chart history recovers after one failed refresh", async () => {
  const feed = new PriceFeed(), real = globalThis.fetch, now = Date.now; let calls = 0, up = true, t = now();
  globalThis.fetch = (async () => { calls++; if (!up) throw new Error("down"); return new Response(JSON.stringify([{ t: calls * 1000, o: "1", h: "1", l: "1", c: "1", v: "1" }])); }) as any;
  Date.now = () => t;
  try {
    const first = await feed.candles(MARKETS[0], "1m");
    up = false; t += 50_000;
    assert.deepEqual(await feed.candles(MARKETS[0], "1m"), first);
    up = true; t += 6_000;
    assert.notDeepEqual(await feed.candles(MARKETS[0], "1m"), first);
  } finally { globalThis.fetch = real; Date.now = now; }
});
