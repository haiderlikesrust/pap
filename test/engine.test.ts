import assert from "node:assert/strict";
import { test } from "node:test";
import { game, SOL } from "./helpers.ts";

const near = (a: number, b: number, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test("tiers hand out paper money by percent held", async () => {
  const g = await game({ holders: { a: 2, b: 1.99, c: 0.1, d: 0.099 } });
  assert.deepEqual(["a", "b", "c", "d"].map((w) => g.engine.me(w).balance), [2500, 1000, 100, 0]);
  assert.throws(() => g.engine.placeOrder("d", { market: "BTC", side: "long", margin: 1, leverage: 1 }), /at least 0.1%/);
});

test("the brief's example: $10k pool, $1,000 trade, auto-closed and paid at $500", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 1000, 100, 50_000);
  g.price("BTC", 50_200); // +$400
  assert.equal(g.wins.length, 0);
  g.price("BTC", 50_400); // +$800, over the cap
  assert.equal(g.wins.length, 1);
  assert.equal(g.wins[0].reason, "cap");
  near(g.wins[0].usd, 500);
  assert.equal(g.wins[0].lamports, 5 * SOL);
  assert.equal(g.treasury.available(), 95 * SOL);
  assert.equal(g.engine.me("ann").maxed, true);
  assert.throws(() => g.engine.placeOrder("ann", { market: "ETH", side: "long", margin: 10, leverage: 1 }), /profit cap/);
});

test("one wallet can't beat the cap by splitting into several trades", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 500, 100, 50_000);
  g.open("ann", "ETH", "long", 500, 100, 2_000);
  g.open("ann", "NVDA", "long", 500, 50, 140);
  g.price("BTC", 50_300); // +$300
  g.price("ETH", 2_006); // +$150
  assert.equal(g.wins.length, 0);
  g.price("NVDA", 145); // well over
  assert.equal(g.engine.me("ann").positions.length, 0);
  near(g.wins.reduce((s, w) => s + w.usd, 0), 500);
});

test("losses cost nothing: liquidation only burns paper", async () => {
  const g = await game();
  g.open("ann", "BTC", "short", 1000, 100, 50_000);
  g.price("BTC", 51_000);
  assert.equal(g.closed[0].reason, "liquidated");
  assert.equal(g.closed[0].pnl, -1000);
  assert.equal(g.engine.me("ann").balance, 1500);
  assert.equal(g.treasury.available(), 100 * SOL);
});

test("can't hold both sides of a market, even while the first order is still filling", async () => {
  const g = await game();
  g.engine.placeOrder("ann", { market: "BTC", side: "long", margin: 100, leverage: 10 });
  assert.throws(() => g.engine.placeOrder("ann", { market: "BTC", side: "short", margin: 100, leverage: 10 }), /other side/);
  g.wait(1500); g.price("BTC", 50_000);
  assert.throws(() => g.engine.placeOrder("ann", { market: "BTC", side: "short", margin: 100, leverage: 10 }), /other side/);
});

test("orders and closes use a later price, not the one on screen", async () => {
  const g = await game();
  g.engine.placeOrder("ann", { market: "BTC", side: "long", margin: 100, leverage: 100 });
  g.wait(1000); g.price("BTC", 50_050);
  assert.equal(g.engine.me("ann").positions.length, 0);
  g.wait(600); g.price("BTC", 50_100);
  const [p] = g.engine.me("ann").positions;
  assert.equal(p.entry, 50_100);
  g.engine.requestClose("ann", p.id);
  g.price("BTC", 50_150);
  assert.equal(g.closed.length, 0);
  g.wait(1500); g.price("BTC", 50_200);
  assert.equal(g.closed[0].exit, 50_200);
  near(g.wins[0].usd, 100 * 100 * (50_200 / 50_100 - 1));
});

test("a bag passed to a second wallet mid-round gets no paper money until the refill", async () => {
  const g = await game();
  g.live.set("dan", 2.5); g.live.set("ann", 0);
  assert.equal(g.engine.me("dan").balance, 0);
  assert.equal(g.engine.me("dan").nextTier?.paper, 2500);
  assert.throws(() => g.engine.placeOrder("dan", { market: "BTC", side: "long", margin: 10, leverage: 1 }), /next refill/);
  assert.throws(() => g.engine.placeOrder("ann", { market: "BTC", side: "long", margin: 10, leverage: 1 }), /Hold at least|dropped below/);
  await g.endRound({ SOL: 100 });
  assert.equal(g.engine.me("dan").balance, 2500);
});

test("selling out before the trade closes voids the winnings", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 1000, 50, 50_000);
  g.live.set("ann", 0.5);
  g.price("BTC", 51_000);
  assert.equal(g.closed[0].reason, "void");
  assert.equal(g.closed[0].payoutLamports, 0);
  assert.equal(g.treasury.available(), 100 * SOL);
});

test("round end closes every trade, pays winners and refills everyone", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 1000, 10, 50_000);
  g.open("bob", "BTC", "short", 400, 10, 50_000);
  const before = g.engine.round.id;
  await g.endRound({ SOL: 100, BTC: 50_500 });
  assert.equal(g.engine.round.id, before + 1);
  assert.equal(g.closed.length, 2);
  assert.ok(g.closed.every((c) => c.reason === "round"));
  near(g.wins[0].usd, 100);
  assert.equal(g.engine.me("ann").balance, 2500);
  assert.equal(g.engine.me("bob").balance, 1000);
  assert.equal(g.engine.me("ann").paidUsd, 0);
});

test("trades are voided, not guessed, when the price feed died before the round ended", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 1000, 10, 50_000);
  g.quotes.set("BTC", { price: 60_000, prevDay: 1, ts: g.now() });
  g.to(g.engine.round.end + 1); g.quotes.set("SOL", { price: 100, prevDay: 1, ts: g.now() });
  await g.engine.clock();
  assert.equal(g.closed[0].reason, "void");
  assert.equal(g.wins.length, 0);
});

test("the cap shrinks as others win, and closes trades that are now over it", async () => {
  const g = await game({ holders: { ann: 2.5, bob: 2.5 } });
  g.open("bob", "ETH", "long", 1000, 100, 2_000);
  g.price("ETH", 2_009.7); // +$485, under $500
  assert.equal(g.closed.length, 0);
  g.open("ann", "BTC", "long", 1000, 100, 50_000);
  g.price("BTC", 51_000); // ann takes $500; pool $9,500, cap $475
  g.price("ETH", 2_009.7);
  assert.equal(g.closed.length, 2);
  near(g.closed[1].payoutUsd, 475);
});

test("a crowd that wins together can never be promised more than the pool", async () => {
  const holders = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`w${i}`, 2.5]));
  const g = await game({ holders });
  for (const w of Object.keys(holders)) g.engine.placeOrder(w, { market: "BTC", side: "long", margin: 2500, leverage: 100 });
  g.wait(1500); g.price("BTC", 50_000);
  g.price("BTC", 52_000);
  assert.equal(g.wins.length, 60);
  const total = g.wins.reduce((s, w) => s + w.lamports, 0);
  assert.ok(total <= 100 * SOL && total > 99.99 * SOL, `paid ${total / SOL}`);
  assert.ok(new Set(g.wins.map((w) => w.lamports)).size === 1, "everyone gets the same share");
  assert.ok(g.treasury.available() >= 0);
});

test("random play stays solvent and within each wallet's cap", async () => {
  const holders = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`w${i}`, [2.5, 1.2, 0.2][i % 3]]));
  const g = await game({ holders, poolSol: 20 });
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const px: Record<string, number> = { SOL: 100, BTC: 50_000, ETH: 2_000, NVDA: 140 };
  const paidIn = new Map<string, number>();
  for (let step = 0; step < 4_000; step++) {
    g.wait(500);
    if (g.now() >= g.engine.round.end) await g.engine.clock();
    for (const m of Object.keys(px)) { px[m] *= 1 + (rnd() - 0.5) * 0.004; g.price(m, px[m]); }
    const w = `w${Math.floor(rnd() * 25)}`;
    const m = Object.keys(px)[Math.floor(rnd() * 4)];
    try { g.engine.placeOrder(w, { market: m, side: rnd() < 0.5 ? "long" : "short", margin: 1 + rnd() * 1500, leverage: 1 + Math.floor(rnd() * 50) }); } catch { /* rules said no */ }
    const me = g.engine.me(w);
    if (me.positions.length && rnd() < 0.3) g.engine.requestClose(w, me.positions[0].id);
    assert.ok(me.balance >= 0 && me.balance <= me.allotment, `balance ${me.balance} of ${me.allotment}`);
    assert.ok(g.treasury.available() >= 0);
  }
  const promised = Number((g.db.prepare("SELECT SUM(lamports) AS s FROM payouts").get() as any).s);
  assert.ok(promised > 0 && promised <= 20 * SOL);
  for (const r of g.db.prepare("SELECT round_id, wallet, paid_lamports FROM accounts").all() as any[]) {
    assert.ok(r.paid_lamports <= 0.05 * 20 * SOL + 1, `${r.wallet} took ${r.paid_lamports / SOL} SOL in one round`);
    paidIn.set(r.wallet, 1);
  }
  const mismatch = g.db.prepare("SELECT COUNT(*) AS n FROM positions p LEFT JOIN payouts y ON y.position_id = p.id WHERE p.payout_lamports <> COALESCE(y.lamports, 0)").get() as any;
  assert.equal(mismatch.n, 0);
});

test("bad input is refused", async () => {
  const g = await game({ excluded: ["bob"] });
  const bad = (x: object, re: RegExp) => assert.throws(() => g.engine.placeOrder("ann", { market: "BTC", side: "long", margin: 10, leverage: 5, ...x } as any), re);
  bad({ margin: NaN }, /amount/); bad({ margin: -5 }, /smallest/); bad({ margin: Infinity }, /amount/); bad({ margin: "10" }, /amount/);
  bad({ margin: 2501 }, /left/); bad({ leverage: 101 }, /Leverage/); bad({ leverage: 2.5 }, /Leverage/); bad({ leverage: 0 }, /Leverage/);
  bad({ side: "up" }, /long or short/); bad({ market: "__proto__" }, /market/);
  assert.throws(() => g.engine.placeOrder("bob", { market: "BTC", side: "long", margin: 10, leverage: 5 }), /can't play/);
  g.open("ann", "BTC", "long", 10, 5, 50_000);
  assert.throws(() => g.engine.requestClose("cat", g.engine.me("ann").positions[0].id), /already closed/);
  g.to(g.engine.round.end - 5_000);
  bad({}, /about to close/);
});

test("an empty pool blocks new trades but doesn't close open winners for nothing", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 1000, 10, 50_000);
  g.treasury.set(0);
  g.price("BTC", 50_500);
  assert.equal(g.engine.me("ann").positions.length, 1);
  assert.throws(() => g.engine.placeOrder("bob", { market: "BTC", side: "long", margin: 10, leverage: 5 }), /pool is empty/);
  g.treasury.set(100 * SOL);
  await g.endRound({ SOL: 100, BTC: 50_500 });
  near(g.wins[0].usd, 100);
});

test("the bar lists players by what they earned, held to their cap, and empties at the refill", async () => {
  const g = await game();
  assert.deepEqual(g.engine.bar(), { seats: [], playing: 0, paidUsd: 0 });
  g.open("bob", "ETH", "long", 100, 10, 2_000);
  g.open("ann", "BTC", "long", 1000, 10, 50_000);
  g.price("BTC", 50_500); // ann is up $100
  let bar = g.engine.bar();
  assert.deepEqual(bar.seats.map((s) => [s.wallet, s.usd, s.open, s.sipping]), [["ann", 100, 1, true], ["bob", 0, 1, false]]);
  assert.equal(bar.paidUsd, 0);
  g.price("BTC", 60_000); // far past the $500 cap, so it closes and pays the cap
  bar = g.engine.bar();
  near(bar.seats[0].usd, 500); near(bar.paidUsd, 500);
  assert.equal(bar.seats[0].open, 0);
  assert.equal(g.engine.bar(1).seats.length, 1);
  assert.equal(g.engine.bar(1).playing, 2);
  await g.endRound({ SOL: 100, BTC: 60_000, ETH: 2_000 });
  assert.equal(g.engine.bar().playing, 0);
});

test("restart mid-round keeps balances and open trades; restart after the round voids them", async () => {
  const g = await game();
  g.open("ann", "BTC", "long", 1000, 10, 50_000);
  g.engine.placeOrder("ann", { market: "ETH", side: "long", margin: 200, leverage: 10 }); // never filled
  const same = await game({ db: g.db, start: g.now() + 1000 });
  assert.equal(same.engine.me("ann").positions.length, 1);
  assert.equal(same.engine.me("ann").balance, 1500);
  const later = await game({ db: g.db, start: g.now() + 700_000 });
  assert.equal(later.engine.me("ann").positions.length, 0);
  assert.equal((g.db.prepare("SELECT reason FROM positions").get() as any).reason, "void");
});
