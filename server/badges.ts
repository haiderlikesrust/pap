import type { BadgeId } from "../shared/badges.ts";
import type { MarketKind } from "../shared/markets.ts";
import type { Db } from "./db.ts";

/** Badges are worked out from closed trades, so they can't drift from what really happened. Returns when each was earned. */
export function badgesFor(db: Db, wallet: string, kindOf: (market: string) => MarketKind | undefined): Partial<Record<BadgeId, number>> {
  const got: Partial<Record<BadgeId, number>> = {};
  const give = (id: BadgeId, at: number) => { got[id] ??= at; };
  let wins = 0, streak = 0, crypto = false, stock = false;
  const rows = db.prepare("SELECT market, side, leverage, reason, closed_at AS at, payout_usd AS usd, payout_lamports AS lamports FROM positions WHERE wallet = ? AND closed_at IS NOT NULL AND reason <> 'void' ORDER BY closed_at, id")
    .all(wallet) as { market: string; side: string; leverage: number; reason: string; at: number; usd: number; lamports: number }[];
  for (const r of rows) {
    if (r.lamports <= 0) { streak = 0; continue; }
    wins++; streak++;
    const kind = kindOf(r.market);
    if (kind === "crypto") crypto = true;
    if (kind === "stock") stock = true;
    give("first", r.at);
    if (streak >= 3) give("streak", r.at);
    if (r.reason === "cap") give("cap", r.at);
    if (r.side === "short") give("bear", r.at);
    if (crypto && stock) give("both", r.at);
    if (r.leverage >= 50) give("lever", r.at);
    if (r.usd >= 100) give("big", r.at);
    if (wins >= 10) give("ten", r.at);
  }
  return got;
}
