import { transaction, type Db } from "./db.ts";
import type { Treasury } from "./treasury.ts";
import { MARKET_BY_ID } from "../shared/markets.ts";
import type { Bar, CloseReason, Me, PendingOrder, Position, Quote, RoundInfo, Side, Tier, Win } from "../shared/types.ts";

export interface Holders {
  /** Percent of supply held right now (refreshed every few seconds). */
  livePct(wallet: string): number;
  /** Percent held at the moment this round was refilled. */
  snapshotPct(wallet: string): number;
  takeSnapshot(roundId: number): Promise<void>;
}
export interface EngineConfig {
  roundMs: number; tiers: Tier[]; capPct: number; maxPositions: number; minMargin: number; fillDelayMs: number; excluded: Set<string>;
}
export interface EngineDeps {
  db: Db; config: EngineConfig; treasury: Treasury; holders: Holders;
  quote: (market: string) => Quote | undefined; now?: () => number;
  onWin?: (win: Win) => void; onAccount?: (wallet: string) => void; onRound?: (round: RoundInfo) => void; onClosed?: (p: Position) => void;
}

interface Account { wallet: string; minPct: number; allotment: number; balance: number; paidUsd: number; paidLamports: number }
interface Order extends PendingOrder { wallet: string }
interface Open extends Position { closeAt: number | null }
interface Closing { position: Open; price: number; reason: CloseReason }

const LAMPORTS = 1e9;
/** What other players see: the chosen name and picture, or null for the defaults. */
const face = (db: Db, wallet: string) => (db.prepare("SELECT name, pfp FROM wallets WHERE wallet = ?").get(wallet) as { name: string | null; pfp: number | null } | undefined) ?? { name: null, pfp: null };
const STALE_OPEN_MS = 15_000;
const STALE_SETTLE_MS = 30_000;
/** Markets that track the same thing. Being long one and short the other is the same free win as both sides of one market. */
const LINKED: Record<string, [group: string, direction: 1 | -1]> = {
  GOLD: ["gold", 1], PAXG: ["gold", 1], CL: ["oil", 1], BRENTOIL: ["oil", 1], XYZ100: ["nasdaq", 1], TQQQ: ["nasdaq", 1],
  SOXL: ["chips", 1], SOXS: ["chips", -1], SMH: ["chips", 1], KORU: ["korea", 1], EWY: ["korea", 1], KR200: ["korea", 1], JP225: ["japan", 1], EWJ: ["japan", 1],
};
const exposure = (market: string, side: Side): [string, number] => { const [group, d] = LINKED[market] ?? [market, 1]; return [group, side === "long" ? d : -d]; };
export const LOCKOUT_MS = 10_000;
/** Below this the pool is effectively empty: no new trades, and open ones wait for fees instead of closing for nothing. */
export const MIN_CAP_USD = 0.05;

export class GameError extends Error {}
const cents = (x: number) => Math.round(x * 100) / 100;

export function pnlOf(p: { side: Side; margin: number; leverage: number; entry: number }, price: number): number {
  const move = (price / p.entry - 1) * (p.side === "long" ? 1 : -1);
  return Math.max(-p.margin, p.margin * p.leverage * move);
}

export class Engine {
  round: RoundInfo;
  private d: EngineDeps;
  private now: () => number;
  private accounts = new Map<string, Account>();
  private open = new Map<number, Open>();
  private orders = new Map<number, Order>();
  private byWallet = new Map<string, Set<number>>();
  private nextOrder = 1;
  private rolling = false;

  constructor(deps: EngineDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
    this.round = { ...this.roundAt(this.now()), phase: "refilling" };
  }

  private roundAt(t: number) {
    const id = Math.floor(t / this.d.config.roundMs);
    return { id, start: id * this.d.config.roundMs, end: (id + 1) * this.d.config.roundMs };
  }

  /** Resumes the current round after a restart. Trades from a round that ended while we were down are voided. */
  async start() {
    const { db } = this.d;
    const at = this.roundAt(this.now());
    db.prepare("UPDATE positions SET closed_at = ?, exit = entry, pnl = 0, reason = 'void' WHERE closed_at IS NULL AND round_id <> ?").run(this.now(), at.id);
    for (const r of db.prepare("SELECT * FROM accounts WHERE round_id = ?").all(at.id) as any[]) {
      this.accounts.set(r.wallet, { wallet: r.wallet, minPct: r.min_pct, allotment: r.allotment, balance: r.balance, paidUsd: r.paid_usd, paidLamports: r.paid_lamports });
    }
    for (const r of db.prepare("SELECT * FROM positions WHERE closed_at IS NULL").all() as any[]) this.track({ ...rowToPosition(r), closeAt: null });
    // Margin is taken when an order is placed, so an order lost in the restart must be handed back.
    for (const a of this.accounts.values()) {
      const used = this.positionsOf(a.wallet).reduce((s, p) => s + p.margin, 0);
      const lost = (db.prepare("SELECT COALESCE(SUM(MIN(margin, MAX(0, -pnl))), 0) AS s FROM positions WHERE wallet = ? AND round_id = ? AND closed_at IS NOT NULL").get(a.wallet, at.id) as { s: number }).s;
      a.balance = cents(Math.max(0, a.allotment - used - lost));
    }
    await this.d.holders.takeSnapshot(at.id);
    this.round = { ...at, phase: "open" };
    this.d.onRound?.(this.round);
  }

  // ---- reading -------------------------------------------------------------

  tierFor(pct: number): Tier | null { return this.d.config.tiers.find((t) => pct >= t.minPct) ?? null; }
  private solPrice(): number { return this.d.quote("SOL")?.price ?? 0; }

  /** What one wallet may still win this round: capPct of the pool, counting what it already took. */
  private roomLamports(a: Account | undefined, available = this.d.treasury.available()): number {
    const paid = a?.paidLamports ?? 0;
    return Math.max(0, Math.floor((this.d.config.capPct / 100) * (available + paid)) - paid);
  }
  capUsd(): number { return (this.roomLamports(undefined) / LAMPORTS) * this.solPrice(); }
  private isMaxed(a: Account): boolean { return a.paidLamports > 0 && (this.roomLamports(a) / LAMPORTS) * this.solPrice() < MIN_CAP_USD; }

  private account(wallet: string): Account | null {
    const hit = this.accounts.get(wallet);
    if (hit) return hit;
    if (this.round.phase !== "open" || this.d.config.excluded.has(wallet)) return null;
    // Both checks matter: the snapshot stops one bag being passed between wallets mid-round, the live balance stops dumping it.
    const tier = this.tierFor(Math.min(this.d.holders.snapshotPct(wallet), this.d.holders.livePct(wallet)));
    if (!tier) return null;
    const a: Account = { wallet, minPct: tier.minPct, allotment: tier.paper, balance: tier.paper, paidUsd: 0, paidLamports: 0 };
    this.d.db.prepare("INSERT INTO accounts (round_id, wallet, min_pct, allotment, balance) VALUES (?, ?, ?, ?, ?)").run(this.round.id, wallet, a.minPct, a.allotment, a.balance);
    this.accounts.set(wallet, a);
    return a;
  }

  private positionsOf(wallet: string): Open[] { return [...(this.byWallet.get(wallet) ?? [])].map((id) => this.open.get(id)!); }
  private ordersOf(wallet: string): Order[] { return [...this.orders.values()].filter((o) => o.wallet === wallet); }
  openCount(): number { return this.open.size; }

  me(wallet: string): Me {
    const a = this.account(wallet);
    const pct = this.d.config.excluded.has(wallet) ? 0 : this.d.holders.livePct(wallet);
    const usd = this.solPrice() / LAMPORTS;
    const { name, pfp } = face(this.d.db, wallet);
    const room = this.roomLamports(a ?? undefined);
    return {
      wallet, name, pfp, pct, tier: a ? this.d.config.tiers.find((t) => t.minPct === a.minPct) ?? null : null, nextTier: this.tierFor(pct),
      allotment: a?.allotment ?? 0, balance: a?.balance ?? 0, paidUsd: a?.paidUsd ?? 0,
      capUsd: (room + (a?.paidLamports ?? 0)) * usd, roomUsd: room * usd, maxed: a ? this.isMaxed(a) : false,
      positions: this.positionsOf(wallet).map(publicPosition),
      orders: this.ordersOf(wallet).map(({ wallet: _w, ...o }) => o),
    };
  }

  /** Who is playing this round, best first. Shows nothing the chart's trade markers don't already show. */
  bar(limit = 10): Bar {
    const rows: { a: Account; usd: number; open: number; sipping: boolean }[] = [];
    let paidUsd = 0;
    for (const a of this.accounts.values()) {
      paidUsd += a.paidUsd;
      const mine = this.positionsOf(a.wallet);
      if (!mine.length && a.paidUsd <= 0) continue;
      const winning = mine.reduce((s, p) => s + Math.max(0, pnlOf(p, this.d.quote(p.market)?.price ?? p.entry)), 0);
      const live = Math.min(winning, (this.roomLamports(a) / LAMPORTS) * this.solPrice());
      rows.push({ a, usd: cents(a.paidUsd + live), open: mine.length, sipping: live > 0 });
    }
    rows.sort((x, y) => y.usd - x.usd || y.open - x.open || (x.a.wallet < y.a.wallet ? -1 : 1));
    return { playing: rows.length, paidUsd: cents(paidUsd), seats: rows.slice(0, limit).map(({ a, usd, open, sipping }) => ({ wallet: a.wallet, ...face(this.d.db, a.wallet), usd, open, sipping })) };
  }

  // ---- trading -------------------------------------------------------------

  placeOrder(wallet: string, input: { market: unknown; side: unknown; margin: unknown; leverage: unknown }): PendingOrder {
    const { config } = this.d;
    const now = this.now();
    if (this.round.phase !== "open" || now >= this.round.end) throw new GameError("The round is refilling. Try again in a few seconds.");
    if (this.round.end - now < LOCKOUT_MS) throw new GameError("This round is about to close. Wait for the refill.");
    const market = typeof input.market === "string" ? MARKET_BY_ID.get(input.market) : undefined;
    if (!market) throw new GameError("Unknown market.");
    if (input.side !== "long" && input.side !== "short") throw new GameError("Choose long or short.");
    const side: Side = input.side;
    if (typeof input.margin !== "number" || !Number.isFinite(input.margin)) throw new GameError("Enter an amount.");
    if (typeof input.leverage !== "number" || !Number.isInteger(input.leverage) || input.leverage < 1 || input.leverage > market.maxLeverage) {
      throw new GameError(`Leverage on ${market.symbol} goes from 1x to ${market.maxLeverage}x.`);
    }
    const margin = cents(input.margin);
    if (margin < config.minMargin) throw new GameError(`The smallest trade is $${config.minMargin}.`);

    const a = this.account(wallet);
    if (!a) {
      if (config.excluded.has(wallet)) throw new GameError("This wallet can't play.");
      throw new GameError(this.tierFor(this.d.holders.livePct(wallet)) ? "Your paper money arrives at the next refill." : `Hold at least ${config.tiers[config.tiers.length - 1].minPct}% of supply to play.`);
    }
    if (this.d.holders.livePct(wallet) < a.minPct) throw new GameError("Your holdings dropped below your tier for this round.");
    if (margin > a.balance) throw new GameError(`You have $${a.balance.toFixed(2)} of paper money left.`);
    const mine = this.positionsOf(wallet);
    const pending = this.ordersOf(wallet);
    if (mine.length + pending.length >= config.maxPositions) throw new GameError(`You can have ${config.maxPositions} trades open at once.`);
    // Long and short on the same market would be a guaranteed winner, since losing costs nothing.
    const [group, way] = exposure(market.id, side);
    const against = [...mine, ...pending].find((x) => { const [g, w] = exposure(x.market, x.side); return g === group && w !== way; });
    if (against) throw new GameError(against.market === market.id ? `You already have the other side of ${market.symbol} open.` : `That would be the other side of your ${against.market} trade.`);
    if (this.isMaxed(a)) throw new GameError("You've hit your profit cap for this round. It resets at the refill.");
    if ((this.roomLamports(a) / LAMPORTS) * this.solPrice() < MIN_CAP_USD) throw new GameError("The prize pool is empty. Trading opens again when new fees arrive.");
    const quote = this.d.quote(market.id);
    if (!quote || now - quote.ts > STALE_OPEN_MS) throw new GameError(`${market.symbol} prices are paused right now.`);

    this.setBalance(a, a.balance - margin);
    const order: Order = { id: this.nextOrder++, wallet, market: market.id, side, margin, leverage: input.leverage, placedAt: now };
    this.orders.set(order.id, order);
    this.d.onAccount?.(wallet);
    const { wallet: _w, ...pub } = order;
    return pub;
  }

  requestClose(wallet: string, id: number) {
    const p = this.open.get(id);
    if (!p || p.wallet !== wallet) throw new GameError("That trade is already closed.");
    if (p.closeAt === null) { p.closeAt = this.now(); p.closing = true; this.d.onAccount?.(wallet); }
  }

  /** Runs on every price update: fills orders, then closes anything that is due, liquidated or at the cap. */
  tick(market: string, price: number, ts: number) {
    if (this.round.phase !== "open" || this.now() >= this.round.end) return;
    const delay = this.d.config.fillDelayMs;
    for (const o of [...this.orders.values()]) if (o.market === market && ts >= o.placedAt + delay) this.fill(o, price, ts);

    const wallets = new Set<string>();
    for (const p of this.open.values()) if (p.market === market) wallets.add(p.wallet);
    const closings: Closing[] = [];
    for (const wallet of wallets) closings.push(...this.dueFor(wallet, market, price, ts, delay));
    if (closings.length) this.settle(closings);
  }

  private dueFor(wallet: string, market: string, price: number, ts: number, delay: number): Closing[] {
    const priced = this.positionsOf(wallet).map((position) => {
      // A trade whose own market went quiet isn't counted or closed on an old price.
      const q = this.d.quote(position.market), fresh = position.market === market || (!!q && ts - q.ts <= STALE_SETTLE_MS);
      const px = position.market === market ? price : q?.price ?? position.entry;
      return { position, price: px, fresh, pnl: fresh ? pnlOf(position, px) : 0 };
    });
    const a = this.accounts.get(wallet)!;
    const room = this.roomLamports(a);
    const roomUsd = (room / LAMPORTS) * this.solPrice();
    const winning = priced.reduce((s, x) => s + Math.max(0, x.pnl), 0);
    if (this.d.treasury.ready && (this.isMaxed(a) || (roomUsd >= MIN_CAP_USD && winning >= roomUsd))) return priced.filter((x) => x.fresh).map((x) => ({ position: x.position, price: x.price, reason: "cap" }));
    const out: Closing[] = [];
    for (const x of priced) {
      if (x.position.market !== market) continue;
      if (x.pnl <= -x.position.margin) out.push({ position: x.position, price, reason: "liquidated" });
      else if (x.position.closeAt !== null && ts >= x.position.closeAt + delay) out.push({ position: x.position, price, reason: "manual" });
    }
    return out;
  }

  private fill(o: Order, price: number, ts: number) {
    const id = Number(this.d.db.prepare("INSERT INTO positions (wallet, round_id, market, side, margin, leverage, entry, opened_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(o.wallet, this.round.id, o.market, o.side, o.margin, o.leverage, price, ts).lastInsertRowid);
    this.orders.delete(o.id);
    this.track({
      id, wallet: o.wallet, roundId: this.round.id, market: o.market, side: o.side, margin: o.margin, leverage: o.leverage, entry: price, openedAt: ts,
      closing: false, exit: null, closedAt: null, pnl: null, payoutUsd: 0, payoutLamports: 0, reason: null, closeAt: null,
    });
    this.d.onAccount?.(o.wallet);
  }

  /**
   * Closes trades and books winnings. Each wallet is held to its own cap, all measured against the same pool,
   * and if everyone together won more than the pool holds, they share it pro rata. It can never promise SOL it doesn't have.
   */
  private settle(closings: Closing[]) {
    const { db, treasury, holders } = this.d;
    const sol = this.solPrice();
    // Winners need a current SOL price and a known pool. Until both are there, nothing closes and the next call tries again.
    const solAt = this.d.quote("SOL")?.ts ?? 0, canPay = sol > 0 && this.now() - solAt <= STALE_SETTLE_MS && treasury.ready;
    if (!canPay && closings.some((c) => c.reason !== "void" && pnlOf(c.position, c.price) > 0)) return;
    const available = treasury.available();
    const room = new Map<string, number>();
    const rows = closings.map(({ position: p, price, reason }) => {
      const a = this.accounts.get(p.wallet)!;
      const pnl = reason === "void" ? 0 : pnlOf(p, price);
      let want = 0;
      let why = reason;
      if (pnl > 0) {
        if (holders.livePct(p.wallet) < a.minPct) why = "void";
        else {
          const left = room.get(p.wallet) ?? this.roomLamports(a, available);
          want = Math.min(left, Math.floor((pnl / sol) * LAMPORTS));
          room.set(p.wallet, left - want);
        }
      }
      return { p, a, price, pnl, why, want };
    });
    const total = rows.reduce((s, r) => s + r.want, 0);
    const scale = total > available ? available / total : 1;
    const at = this.now();
    const done = rows.map((r) => {
      const lamports = Math.floor(r.want * scale);
      return { ...r, lamports, usd: (lamports / LAMPORTS) * sol, back: r.p.margin + Math.min(0, r.pnl) };
    });

    const balances = new Map<Account, { balance: number; usd: number; lamports: number }>();
    for (const r of done) {
      const b = balances.get(r.a) ?? { balance: r.a.balance, usd: r.a.paidUsd, lamports: r.a.paidLamports };
      balances.set(r.a, { balance: cents(b.balance + r.back), usd: b.usd + r.usd, lamports: b.lamports + r.lamports });
    }
    transaction(db, () => {
      const close = db.prepare("UPDATE positions SET exit = ?, closed_at = ?, pnl = ?, payout_usd = ?, payout_lamports = ?, reason = ? WHERE id = ? AND closed_at IS NULL");
      const pay = db.prepare("INSERT INTO payouts (position_id, wallet, lamports, usd, created_at) VALUES (?, ?, ?, ?, ?)");
      const acc = db.prepare("UPDATE accounts SET balance = ?, paid_usd = ?, paid_lamports = ? WHERE round_id = ? AND wallet = ?");
      for (const r of done) {
        if (close.run(r.price, at, r.pnl, r.usd, r.lamports, r.why, r.p.id).changes !== 1) throw new Error(`Position ${r.p.id} was already closed`);
        if (r.lamports > 0) pay.run(r.p.id, r.p.wallet, r.lamports, r.usd, at);
      }
      for (const [a, b] of balances) acc.run(b.balance, b.usd, b.lamports, this.round.id, a.wallet);
    });

    for (const [a, b] of balances) { a.balance = b.balance; a.paidUsd = b.usd; a.paidLamports = b.lamports; }
    for (const r of done) {
      this.untrack(r.p);
      if (r.lamports > 0) treasury.promise(r.lamports);
      const closed: Position = { ...publicPosition(r.p), closing: false, exit: r.price, closedAt: at, pnl: r.pnl, payoutUsd: r.usd, payoutLamports: r.lamports, reason: r.why };
      this.d.onClosed?.(closed);
      if (r.lamports > 0) {
        const { name, pfp } = face(db, r.p.wallet);
        this.d.onWin?.({ id: r.p.id, wallet: r.p.wallet, name, pfp, market: r.p.market, side: r.p.side, leverage: r.p.leverage, usd: r.usd, lamports: r.lamports, reason: r.why, at });
      }
    }
    for (const a of balances.keys()) this.d.onAccount?.(a.wallet);
  }

  // ---- rounds --------------------------------------------------------------

  /** Call often. When the clock runs out: close everything, snapshot holders, hand out fresh paper money. */
  async clock() {
    const now = this.now();
    if (this.rolling || now < this.round.end) return;
    this.rolling = true;
    try {
      for (const o of this.orders.values()) {
        const a = this.accounts.get(o.wallet);
        if (a) this.setBalance(a, a.balance + o.margin);
      }
      this.orders.clear();
      if (this.open.size) {
        this.settle([...this.open.values()].map((position): Closing => {
          const q = this.d.quote(position.market);
          return q && now - q.ts <= STALE_SETTLE_MS ? { position, price: q.price, reason: "round" } : { position, price: position.entry, reason: "void" };
        }));
        if (this.open.size) return; // no SOL price or pool balance yet; retry on the next call
      }
      const next = this.roundAt(now);
      this.round = { ...next, phase: "refilling" };
      this.d.onRound?.(this.round);
      await this.d.holders.takeSnapshot(next.id);
      this.accounts.clear();
      this.round = { ...next, phase: "open" };
      this.d.onRound?.(this.round);
    } finally { this.rolling = false; }
  }

  private setBalance(a: Account, balance: number) {
    const next = cents(balance);
    this.d.db.prepare("UPDATE accounts SET balance = ? WHERE round_id = ? AND wallet = ?").run(next, this.round.id, a.wallet);
    a.balance = next;
  }
  private track(p: Open) {
    this.open.set(p.id, p);
    let set = this.byWallet.get(p.wallet);
    if (!set) this.byWallet.set(p.wallet, (set = new Set()));
    set.add(p.id);
  }
  private untrack(p: Open) {
    this.open.delete(p.id);
    const set = this.byWallet.get(p.wallet);
    set?.delete(p.id);
    if (!set?.size) this.byWallet.delete(p.wallet);
  }
}

const publicPosition = ({ closeAt: _c, ...p }: Open): Position => p;
export function rowToPosition(r: any): Position {
  return {
    id: r.id, wallet: r.wallet, roundId: r.round_id, market: r.market, side: r.side, margin: r.margin, leverage: r.leverage, entry: r.entry,
    openedAt: r.opened_at, closing: false, exit: r.exit, closedAt: r.closed_at, pnl: r.pnl, payoutUsd: r.payout_usd, payoutLamports: r.payout_lamports,
    reason: r.reason, signature: r.signature ?? null, payoutStatus: r.payout_status ?? null,
  };
}
