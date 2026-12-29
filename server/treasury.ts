import type { Db } from "./db.ts";

/**
 * Tracks what the game can pay out right now:
 *   wallet balance - operator reserve - winnings already promised but not yet confirmed on chain.
 */
export class Treasury {
  private wallet = 0;
  private outstanding = 0;
  private epoch = 0;
  /** Payments that are signed but not settled. The wallet may or may not have paid them yet, so its balance can't be trusted. */
  inFlight = 0;
  readAt = 0;
  ready = false;
  lastClaimAt: number | null = null;
  claimStatus = "Starting";
  claimedLamports = 0;
  paidLamports = 0;
  private reserve: number;

  constructor(db: Db, reserve: number) {
    this.reserve = reserve;
    const sum = (sql: string) => Number((db.prepare(sql).get() as { s: number | null }).s ?? 0);
    this.outstanding = sum("SELECT SUM(lamports) AS s FROM payouts WHERE status <> 'paid'");
    this.paidLamports = sum("SELECT SUM(lamports) AS s FROM payouts WHERE status = 'paid'");
    this.claimedLamports = sum("SELECT SUM(lamports) AS s FROM claims");
    this.inFlight = sum("SELECT COUNT(*) AS s FROM batches WHERE status = 'pending'");
    this.lastClaimAt = (db.prepare("SELECT MAX(at) AS s FROM claims").get() as { s: number | null }).s;
  }
  available(): number { return Math.max(0, this.wallet - this.reserve - this.outstanding); }
  walletLamports(): number { return this.wallet; }
  promise(lamports: number) { this.outstanding += lamports; }
  paid(lamports: number, fee: number) {
    this.outstanding -= lamports;
    this.wallet -= lamports + fee;
    this.paidLamports += lamports;
    this.epoch++;
  }
  /** A balance read that overlaps a payment is dropped, so the same SOL is never subtracted twice. */
  async refresh(read: () => Promise<number>) {
    if (this.inFlight > 0) return;
    const started = this.epoch;
    const lamports = await read();
    if (started === this.epoch && this.inFlight === 0) this.set(lamports);
  }
  set(lamports: number) { this.wallet = lamports; this.ready = true; this.readAt = Date.now(); }
}
