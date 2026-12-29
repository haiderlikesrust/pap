import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, sign as edSign } from "node:crypto";
import bs58 from "bs58";
import { Auth } from "../server/auth.ts";
import { Payer, type PayerRpc } from "../server/chain.ts";
import { openDb } from "../server/db.ts";
import { Treasury } from "../server/treasury.ts";

type O = "ok" | "failed" | "expired" | "pending";
function setup(wins: [string, number][]) {
  const db = openDb(":memory:");
  wins.forEach(([w, l], i) => {
    db.prepare("INSERT INTO positions (id, wallet, round_id, market, side, margin, leverage, entry, opened_at) VALUES (?, ?, 1, 'BTC', 'long', 1, 1, 1, 1)").run(i + 1, w);
    db.prepare("INSERT INTO payouts (position_id, wallet, lamports, usd, created_at) VALUES (?, ?, ?, 1, 1)").run(i + 1, w, l);
  });
  const treasury = new Treasury(db, 0);
  treasury.set(1e12);
  const chain = new Map<string, { to: string; lamports: number }[]>();
  const signed = new Map<string, { to: string; lamports: number }[]>();
  let n = 0;
  const net = { result: "ok" as O, bad: "" };
  const rpc: PayerRpc = {
    async sign(t) { const signature = `sig${n++}`; signed.set(signature, t); return { raw: Buffer.from(signature), signature, lastValid: 1, fee: 5000 }; },
    async send(raw) { const s = Buffer.from(raw).toString(); const t = signed.get(s)!; if (net.result === "ok" && !t.some((x) => x.to === net.bad)) chain.set(s, t); },
    // "failed" means it landed with an error; a transaction nobody has seen yet is "pending".
    async outcome(s) {
      if (chain.has(s)) return "ok";
      if (net.result !== "ok") return net.result;
      return signed.get(s)!.some((x) => x.to === net.bad) ? "failed" : "pending";
    },
  };
  const make = () => new Payer({ db, treasury, rpc, minLamports: 1000, enabled: true });
  const received = () => { const m: Record<string, number> = {}; for (const t of chain.values()) for (const x of t) m[x.to] = (m[x.to] ?? 0) + x.lamports; return m; };
  return { db, treasury, net, make, received, signed };
}

test("wins are grouped per wallet and paid once", async () => {
  const s = setup([["a", 5000], ["a", 7000], ["b", 9000]]);
  const p = s.make();
  for (let i = 0; i < 4; i++) await p.run();
  assert.deepEqual(s.received(), { a: 12000, b: 9000 });
  assert.equal(s.treasury.paidLamports, 21000);
});

test("tiny wins wait until they add up to the minimum", async () => {
  const s = setup([["a", 400], ["a", 500]]);
  const p = s.make();
  await p.run(); await p.run();
  assert.deepEqual(s.received(), {});
  s.db.exec("INSERT INTO positions (id, wallet, round_id, market, side, margin, leverage, entry, opened_at) VALUES (9, 'a', 1, 'BTC', 'long', 1, 1, 1, 1); INSERT INTO payouts (position_id, wallet, lamports, usd, created_at) VALUES (9, 'a', 200, 1, 1)");
  await p.run(); await p.run();
  assert.deepEqual(s.received(), { a: 1100 });
});

test("an unconfirmed payment is never signed twice, even across a restart", async () => {
  const s = setup([["a", 5000]]);
  s.net.result = "pending";
  await s.make().run();
  for (let i = 0; i < 5; i++) await s.make().run(); // fresh process each time
  assert.equal(s.signed.size, 1);
  s.net.result = "ok";
  await s.make().run(); await s.make().run();
  assert.equal(s.signed.size, 1);
  assert.deepEqual(s.received(), { a: 5000 });
});

test("an expired payment is retried and paid exactly once", async () => {
  const s = setup([["a", 5000]]);
  s.net.result = "expired";
  await s.make().run(); await s.make().run();
  s.net.result = "ok";
  for (let i = 0; i < 4; i++) await s.make().run();
  assert.deepEqual(s.received(), { a: 5000 });
});

test("one unpayable wallet doesn't block the others", async () => {
  const s = setup([["bad", 5000], ["a", 6000], ["b", 7000]]);
  s.net.bad = "bad";
  const p = s.make();
  for (let i = 0; i < 20; i++) await p.run();
  assert.deepEqual(s.received(), { a: 6000, b: 7000 });
  assert.equal((s.db.prepare("SELECT status FROM payouts WHERE wallet = 'bad'").get() as any).status, "queued");
});

test("a balance read that raced a payout is ignored", async () => {
  const s = setup([]);
  s.treasury.set(1000);
  await s.treasury.refresh(async () => { s.treasury.promise(100); s.treasury.paid(100, 0); return 1000; });
  assert.equal(s.treasury.walletLamports(), 900);
});

test("sign-in needs a real signature and each challenge works once", () => {
  const auth = new Auth(openDb(":memory:"));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const wallet = bs58.encode(publicKey.export({ type: "spki", format: "der" }).subarray(-32));
  const c = auth.challenge(wallet, "localhost");
  const good = bs58.encode(edSign(null, Buffer.from(c.message), privateKey));
  assert.equal(auth.verify(c.nonce, good), wallet);
  assert.equal(auth.verify(c.nonce, good), null);
  const d = auth.challenge(wallet, "localhost");
  assert.equal(auth.verify(d.nonce, good), null);
  assert.equal(auth.wallet(auth.createSession(wallet)), wallet);
  assert.equal(auth.wallet("nope"), null);
});
