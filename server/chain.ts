import { ComputeBudgetProgram, Connection, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import type { Config } from "./config.ts";
import { kvGet, kvSet, transaction, type Db } from "./db.ts";
import type { Holders } from "./engine.ts";
import { planClaim } from "./pump.ts";
import type { Treasury } from "./treasury.ts";

const log = (...args: unknown[]) => console.log(new Date().toISOString(), ...args);
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs `fn` forever with a pause between runs, so a slow run never overlaps the next one. */
export function every(ms: number, name: string, fn: () => Promise<void>): () => void {
  let stopped = false;
  void (async () => {
    while (!stopped) {
      const started = Date.now();
      try { await fn(); } catch (e) { log(`[${name}]`, reason(e)); }
      await sleep(Math.max(250, ms - (Date.now() - started)));
    }
  })();
  return () => { stopped = true; };
}

// ---- holders ---------------------------------------------------------------

export class ChainHolders implements Holders {
  private live = new Map<string, number>();
  private snapshot = new Map<string, number>();
  private program: PublicKey | null = null;
  private connection: Connection;
  private mint: PublicKey;
  private db: Db;
  private minPct: number;
  private refreshing: Promise<void> | null = null;
  private retryMs: number;

  constructor(connection: Connection, mint: PublicKey, db: Db, minPct: number, retryMs = 700) {
    this.retryMs = retryMs;
    this.connection = connection; this.mint = mint; this.db = db; this.minPct = minPct;
  }
  livePct(w: string) { return this.live.get(w) ?? 0; }
  snapshotPct(w: string) { return this.snapshot.get(w) ?? 0; }

  refresh(): Promise<void> {
    return (this.refreshing ??= this.load().finally(() => { this.refreshing = null; }));
  }
  private async load() {
    this.program ??= (await this.connection.getAccountInfo(this.mint))?.owner ?? null;
    if (!this.program) throw new Error("The coin's mint account was not found");
    const [supply, accounts] = await Promise.all([
      this.connection.getTokenSupply(this.mint),
      this.connection.getProgramAccounts(this.program, {
        dataSlice: { offset: 32, length: 40 }, // owner + amount
        filters: [{ memcmp: { offset: 0, bytes: this.mint.toBase58() } }],
      }),
    ]);
    const total = BigInt(supply.value.amount);
    if (total === 0n) throw new Error("The coin has no supply");
    const sums = new Map<string, bigint>();
    let seen = 0n;
    for (const { account } of accounts) {
      if (account.data.length < 40) continue;
      const amount = account.data.readBigUInt64LE(32);
      if (amount === 0n) continue;
      const owner = bs58.encode(account.data.subarray(0, 32));
      sums.set(owner, (sums.get(owner) ?? 0n) + amount);
      seen += amount;
    }
    // An empty or cut-off answer would make everyone look like they sold.
    if (seen * 100n < total * 99n) throw new Error("The RPC returned an incomplete holder list");
    this.live = new Map([...sums].map(([w, x]) => [w, Number((x * 100_000_000n) / total) / 1_000_000]));
  }

  /** Without one good holder list nobody can be judged fairly, so the round waits for it. */
  private async untilLoaded() {
    for (let i = 0; !this.live.size; i++) {
      try { await this.refresh(); } catch (e) { log("[holders] waiting for the first list:", reason(e)); await sleep(Math.min(this.retryMs * 2 ** i, 15_000)); }
    }
  }

  async takeSnapshot(roundId: number) {
    const saved = kvGet(this.db, "snapshot");
    if (saved) {
      const s = JSON.parse(saved) as { round: number; holders: [string, number][] };
      if (s.round === roundId && s.holders.length) {
        this.snapshot = new Map(s.holders);
        await this.untilLoaded(); // live holdings are unknown after a restart, and unknown must not count as sold
        return;
      }
    }
    // One in-flight refresh may predate the refill, so let it finish and read again.
    await this.refreshing?.catch(() => {});
    for (let i = 0; i < 3; i++) {
      try { await this.refresh(); break; } catch (e) { log("[holders] snapshot retry:", reason(e)); await sleep(this.retryMs * (i + 1)); }
    }
    await this.untilLoaded();
    this.snapshot = new Map([...this.live].filter(([, pct]) => pct >= this.minPct));
    kvSet(this.db, "snapshot", JSON.stringify({ round: roundId, holders: [...this.snapshot] }));
    log(`[holders] round ${roundId}: ${this.snapshot.size} wallets qualify out of ${this.live.size}`);
  }
}

// ---- claimer ---------------------------------------------------------------

export class Claimer {
  private c: { connection: Connection; mint: PublicKey; wallet: Keypair; db: Db; treasury: Treasury; config: Config; balance: () => Promise<number> };
  private lastProblem = "";
  constructor(c: Claimer["c"]) { this.c = c; }

  async run() {
    const { connection, mint, wallet, db, treasury, config } = this.c;
    try {
      const plan = await planClaim(connection, mint, wallet.publicKey, { minLamports: config.claimMinLamports, microLamports: config.microLamports });
      if (plan.problem) {
        treasury.claimStatus = "Unavailable";
        if (plan.problem !== this.lastProblem) log("[claim]", (this.lastProblem = plan.problem));
        return;
      }
      treasury.claimStatus = "Watching";
      if (!plan.instructions.length) return;
      const { signature, lastValid, raw } = await sign(connection, wallet, plan.instructions);
      await connection.sendRawTransaction(raw, { maxRetries: 3 });
      if ((await waitFor(connection, signature, lastValid, raw)) !== "ok") { log("[claim] did not land, trying again:", signature); return; }
      const got = await received(connection, signature, plan.lamports);
      db.prepare("INSERT INTO claims (lamports, signature, at) VALUES (?, ?, ?)").run(got, signature, Date.now());
      treasury.claimedLamports += got;
      treasury.lastClaimAt = Date.now();
      await treasury.refresh(this.c.balance);
      log(`[claim] +${got / 1e9} SOL ${signature}`);
    } catch (e) {
      treasury.claimStatus = "Retrying";
      throw e;
    }
  }
}

/** What the claim added to the wallet before network fees, read from the confirmed transaction. */
async function received(connection: Connection, signature: string, fallback: number): Promise<number> {
  try {
    const tx = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx?.meta) return fallback;
    return Math.max(0, tx.meta.postBalances[0] - tx.meta.preBalances[0] + tx.meta.fee);
  } catch { return fallback; }
}

async function sign(connection: Connection, wallet: Keypair, instructions: TransactionInstruction[]) {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: wallet.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message());
  tx.sign([wallet]);
  return { raw: tx.serialize(), signature: bs58.encode(tx.signatures[0]), lastValid: lastValidBlockHeight };
}

export type Outcome = "ok" | "failed" | "expired" | "pending";
/** The newest slot one of our transactions landed in. Balances are never read from a node that is behind it. */
let seenSlot = 0;
export const walletBalance = (connection: Connection, wallet: PublicKey) => connection.getBalance(wallet, { commitment: "confirmed", ...(seenSlot ? { minContextSlot: seenSlot } : {}) });
export async function outcome(connection: Connection, signature: string, lastValid: number): Promise<Outcome> {
  // Finalized height first, then the status from a node that has seen at least that far. Only then is a missing status final:
  // behind a load balancer the two answers can come from different nodes, and a lagging one would "lose" a payment that landed.
  const tip = await connection.getEpochInfo("finalized");
  const { value, context } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
  const s = value[0];
  // An error seen only at "processed" can be on a fork that gets dropped, while the same transaction succeeds on the real one.
  if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) { seenSlot = Math.max(seenSlot, s.slot); return s.err ? "failed" : "ok"; }
  return !s && (tip.blockHeight ?? 0) > lastValid + 20 && context.slot >= tip.absoluteSlot ? "expired" : "pending";
}
async function waitFor(connection: Connection, signature: string, lastValid: number, raw: Uint8Array): Promise<Outcome> {
  for (;;) {
    await sleep(1500);
    const o = await outcome(connection, signature, lastValid).catch((): Outcome => "pending");
    if (o !== "pending") return o;
    await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
  }
}

// ---- payer -----------------------------------------------------------------

export interface PayerRpc {
  sign(transfers: { to: string; lamports: number }[]): Promise<{ raw: Uint8Array; signature: string; lastValid: number; fee: number }>;
  send(raw: Uint8Array): Promise<void>;
  outcome(signature: string, lastValid: number): Promise<Outcome>;
}

export function chainPayerRpc(connection: Connection, wallet: Keypair, microLamports: number): PayerRpc {
  return {
    async sign(transfers) {
      const units = 1_000 + transfers.length * 600;
      const signed = await sign(connection, wallet, [
        ComputeBudgetProgram.setComputeUnitLimit({ units }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
        ...transfers.map((t) => SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: new PublicKey(t.to), lamports: t.lamports })),
      ]);
      return { ...signed, fee: 5_000 + Math.ceil((units * microLamports) / 1e6) };
    },
    async send(raw) { await connection.sendRawTransaction(raw, { maxRetries: 0 }); },
    outcome: (signature, lastValid) => outcome(connection, signature, lastValid),
  };
}

const BATCH = 15;
const MAX_PENDING = 6;
const MAX_ATTEMPTS = 6;

/**
 * Sends winnings. Every signed transaction is saved before it is broadcast, and its payouts are only
 * re-queued once that exact transaction can no longer land. A crash or a flaky RPC can delay a payout, never double it.
 */
export class Payer {
  private c: { db: Db; treasury: Treasury; rpc: PayerRpc; minLamports: number; enabled: boolean; onPaid?: (wallets: string[]) => void; balance?: () => Promise<number> };
  constructor(c: Payer["c"]) {
    this.c = c;
    // A restart gives payouts that kept failing a fresh set of tries.
    c.db.prepare("UPDATE payouts SET attempts = 0 WHERE status = 'queued'").run();
  }
  private count() {
    return (this.c.treasury.inFlight = (this.c.db.prepare("SELECT COUNT(*) AS n FROM batches WHERE status = 'pending'").get() as { n: number }).n);
  }

  async run() {
    await this.settlePending();
    const { treasury, balance } = this.c;
    if (balance) {
      // The balance is only readable between payments. When it gets old, stop sending until the ones in flight are done.
      const age = Date.now() - treasury.readAt;
      if (!this.count() && age > 4_000) await treasury.refresh(balance);
      else if (age > 20_000) return;
    }
    if (this.c.enabled) while (await this.sendNext());
  }

  private async settlePending() {
    const { db, treasury, rpc, onPaid } = this.c;
    for (const b of db.prepare("SELECT * FROM batches WHERE status = 'pending' ORDER BY id").all() as any[]) {
      let result: Outcome;
      try { result = await rpc.outcome(b.signature, b.last_valid); } catch (e) { log("[payout] status check:", reason(e)); continue; }
      if (result === "pending") { await rpc.send(Buffer.from(b.raw, "base64")).catch(() => {}); continue; }
      const rows = db.prepare("SELECT wallet, lamports FROM payouts WHERE batch_id = ? AND status = 'sending'").all(b.id) as { wallet: string; lamports: number }[];
      transaction(db, () => {
        db.prepare("UPDATE batches SET status = ? WHERE id = ?").run(result, b.id);
        if (result === "ok") db.prepare("UPDATE payouts SET status = 'paid', signature = ?, paid_at = ? WHERE batch_id = ?").run(b.signature, Date.now(), b.id);
        else db.prepare("UPDATE payouts SET status = 'queued', batch_id = NULL, attempts = attempts + ? WHERE batch_id = ?").run(result === "failed" ? 1 : 0, b.id); // never landing isn't the wallet's fault
      });
      this.count();
      if (result === "ok") {
        const total = rows.reduce((s, r) => s + r.lamports, 0);
        treasury.paid(total, 5_000);
        onPaid?.([...new Set(rows.map((r) => r.wallet))]);
        log(`[payout] ${total / 1e9} SOL to ${new Set(rows.map((r) => r.wallet)).size} wallets ${b.signature}`);
      } else {
        log(`[payout] batch ${b.id} ${result}, queued again`);
        for (const w of db.prepare("SELECT DISTINCT wallet FROM payouts WHERE status = 'queued' AND attempts = ?").all(MAX_ATTEMPTS) as { wallet: string }[]) log(`[payout] giving up on ${w.wallet} until the next restart: the transfer failed ${MAX_ATTEMPTS} times`);
      }
    }
  }

  private async sendNext(): Promise<boolean> {
    const { db, treasury, rpc, minLamports } = this.c;
    if (this.count() >= MAX_PENDING) return false;
    const due = db.prepare(`SELECT wallet, SUM(lamports) AS lamports, MAX(attempts) AS attempts, GROUP_CONCAT(id) AS ids FROM payouts
      WHERE status = 'queued' AND attempts < ? GROUP BY wallet HAVING SUM(lamports) >= ? ORDER BY MAX(attempts), MIN(id) LIMIT ?`)
      .all(MAX_ATTEMPTS, minLamports, BATCH) as { wallet: string; lamports: number; attempts: number; ids: string }[];
    if (!due.length) return false;
    // After a failure, retry that wallet alone so one bad address can't hold up everyone else.
    const picked = due[0].attempts > 0 ? due.slice(0, 1) : due.filter((d) => d.attempts === 0);
    const total = picked.reduce((s, d) => s + d.lamports, 0);
    if (treasury.walletLamports() < total + 50_000) return false;

    const { raw, signature, lastValid } = await rpc.sign(picked.map((d) => ({ to: d.wallet, lamports: d.lamports })));
    transaction(db, () => {
      const id = Number(db.prepare("INSERT INTO batches (signature, raw, last_valid, status, created_at) VALUES (?, ?, ?, 'pending', ?)")
        .run(signature, Buffer.from(raw).toString("base64"), lastValid, Date.now()).lastInsertRowid);
      const mark = db.prepare("UPDATE payouts SET status = 'sending', batch_id = ? WHERE id = ? AND status = 'queued'");
      for (const d of picked) for (const pid of d.ids.split(",")) if (mark.run(id, Number(pid)).changes !== 1) throw new Error("Payout changed while batching");
    });
    this.count();
    await rpc.send(raw).catch((e) => log("[payout] send:", reason(e)));
    return true;
  }
}
