import { Keypair } from "@solana/web3.js";
import { MARKETS } from "../shared/markets.ts";
import type { Tier } from "../shared/types.ts";
import type { PayerRpc } from "./chain.ts";
import type { Db } from "./db.ts";
import type { Engine, Holders } from "./engine.ts";
import type { Treasury } from "./treasury.ts";

/** Demo mode: real prices, pretend holders, pretend fees, pretend payouts. Nothing touches a blockchain. */
export class DemoHolders implements Holders {
  private pct = new Map<string, number>();
  livePct(w: string) { return this.pct.get(w) ?? 0; }
  snapshotPct(w: string) { return this.pct.get(w) ?? 0; }
  async takeSnapshot() {}
  set(w: string, pct: number) { this.pct.set(w, pct); }
}

export function demoPayerRpc(): PayerRpc {
  let n = 0;
  return {
    async sign() { return { raw: new Uint8Array(), signature: `demo-${Date.now()}-${n++}`, lastValid: 0, fee: 5_000 }; },
    async send() {},
    async outcome() { return "ok"; },
  };
}

const NAMES = ["softlong", "mintcondition", "tenbagger", "papercuts", "wickhunter", "sidewaysam", "origami", "basisgirl", "delta.neutral", "gm_ser", "candlelit", "foldedace"];

export function startDemo(o: { db: Db; engine: () => Engine; holders: DemoHolders; treasury: Treasury; tiers: Tier[]; claimEveryMs: number; bots: boolean }) {
  const { db, holders, treasury } = o;
  const net = (db.prepare("SELECT COALESCE((SELECT SUM(lamports) FROM claims), 0) - COALESCE((SELECT SUM(lamports) FROM payouts WHERE status = 'paid'), 0) AS n").get() as { n: number }).n;
  treasury.set(Math.max(30e9, 160e9 + net));
  for (const r of db.prepare("SELECT k, v FROM kv WHERE k LIKE 'demo:%'").all() as { k: string; v: string }[]) holders.set(r.k.slice(5), Number(r.v));

  const claim = () => {
    const lamports = Math.floor((0.08 + Math.random() ** 3 * 1.1) * 1e9);
    db.prepare("INSERT INTO claims (lamports, signature, at) VALUES (?, ?, ?)").run(lamports, `demo-${Date.now()}`, Date.now());
    treasury.claimedLamports += lamports;
    treasury.lastClaimAt = Date.now();
    treasury.claimStatus = "Watching";
    treasury.set(treasury.walletLamports() + lamports);
  };
  claim();
  setInterval(claim, o.claimEveryMs);
  if (!o.bots) return;

  const bots = NAMES.map((name, i) => {
    const row = db.prepare("SELECT wallet FROM wallets WHERE lower(name) = ?").get(name) as { wallet: string } | undefined;
    const wallet = row?.wallet ?? Keypair.generate().publicKey.toBase58();
    if (!row) db.prepare("INSERT INTO wallets (wallet, name, joined_at) VALUES (?, ?, ?)").run(wallet, name, Date.now());
    holders.set(wallet, o.tiers[i % o.tiers.length].minPct * 1.2);
    return wallet;
  });
  setInterval(() => {
    const engine = o.engine();
    const wallet = bots[Math.floor(Math.random() * bots.length)];
    try {
      const me = engine.me(wallet);
      if (me.positions.length && Math.random() < 0.45) return engine.requestClose(wallet, me.positions[Math.floor(Math.random() * me.positions.length)].id);
      if (!me.tier || me.balance < 5) return;
      const market = MARKETS[Math.floor(Math.random() ** 1.6 * Math.min(30, MARKETS.length))];
      engine.placeOrder(wallet, {
        market: market.id, side: Math.random() < 0.55 ? "long" : "short",
        margin: Math.max(1, Math.round(me.balance * (0.15 + Math.random() * 0.5))), leverage: Math.max(1, Math.round(market.maxLeverage * (0.3 + Math.random() * 0.7))),
      });
    } catch { /* a bot asking for something the rules forbid is fine */ }
  }, 2_500);
}
