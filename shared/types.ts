import type { BadgeId } from "./badges.ts";
import type { Market } from "./markets.ts";

export type Side = "long" | "short";
export type CloseReason = "manual" | "cap" | "liquidated" | "round" | "void";
export interface Tier { minPct: number; paper: number; label: string }
export interface Quote { price: number; prevDay: number; ts: number }
export interface RoundInfo { id: number; start: number; end: number; phase: "open" | "refilling" }

export interface PoolInfo {
  availableLamports: number; availableUsd: number; solPrice: number;
  capUsd: number; claimedLamports: number; paidLamports: number; lastClaimAt: number | null; claimStatus: string;
}
export interface Position {
  id: number; wallet: string; roundId: number; market: string; side: Side; margin: number; leverage: number;
  entry: number; openedAt: number; closing: boolean;
  exit: number | null; closedAt: number | null; pnl: number | null; payoutUsd: number; payoutLamports: number;
  reason: CloseReason | null; signature?: string | null; payoutStatus?: string | null;
}
/** How many profile pictures there are in public/pfp. */
export const PFPS = 10;
export interface PendingOrder { id: number; market: string; side: Side; margin: number; leverage: number; placedAt: number }
export interface Me {
  wallet: string; name: string | null; pfp: number | null; pct: number; tier: Tier | null; nextTier: Tier | null;
  allotment: number; balance: number; paidUsd: number; capUsd: number; roomUsd: number; maxed: boolean;
  positions: Position[]; orders: PendingOrder[];
}
export interface Win { id: number; wallet: string; name: string | null; pfp: number | null; market: string; side: Side; leverage: number; usd: number; lamports: number; reason: CloseReason; at: number }
export interface Blip { id: number; wallet: string; name: string | null; pfp: number | null; side: Side; leverage: number; margin: number; entry: number; at: number; open: boolean; paid: number }
/** One player at the bar: what they have earned this round, plus what their open trades would pay right now. */
export interface Seat { wallet: string; name: string | null; pfp: number | null; usd: number; open: number; sipping: boolean }
export interface Bar { seats: Seat[]; playing: number; paidUsd: number }
/** Everything one wallet closed in one round. */
export interface Receipt { roundId: number; start: number; end: number; name: string | null; pfp: number | null; positions: Position[] }
export interface AppConfig {
  demo: boolean; markets: Market[]; tiers: Tier[]; roundMs: number; capPct: number; claimEveryMs: number;
  mint: string | null; devWallet: string | null; maxPositions: number; payoutMinLamports: number;
}
export type ServerMessage =
  | { t: "hello"; round: RoundInfo; pool: PoolInfo; quotes: Record<string, Quote>; wins: Win[]; now: number }
  | { t: "quotes"; quotes: Record<string, number>; ts: number }
  | { t: "round"; round: RoundInfo; now: number }
  | { t: "pool"; pool: PoolInfo }
  | { t: "win"; win: Win }
  | { t: "me"; me: Me | null }
  | { t: "bar"; bar: Bar }
  /** Sent every few seconds so a browser can tell a quiet connection from a dead one. */
  | { t: "beat"; prevDay?: Record<string, number> }
  | { t: "closed"; position: Position }
  | { t: "notice"; text: string };
export interface LeaderRow { wallet: string; name: string | null; pfp: number | null; usd: number; lamports: number; wins: number; trades: number; best: number }
export interface Profile {
  wallet: string; name: string | null; pfp: number | null; joinedAt: number | null; pct: number; tier: Tier | null; rank: number | null;
  usd: number; lamports: number; trades: number; wins: number; best: number; volume: number;
  curve: { t: number; usd: number }[]; history: Position[]; badges: Partial<Record<BadgeId, number>>;
}
export interface PoolActivity {
  /** Fees in and winnings out per 10-minute round, oldest first. */
  flow: { t: number; in: number; out: number }[];
  claims: { id: number; lamports: number; signature: string; at: number }[];
  payouts: { id: number; wallet: string; name: string | null; pfp: number | null; lamports: number; usd: number; status: string; signature: string | null; at: number }[];
}
