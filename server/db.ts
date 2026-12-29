import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 4000;
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS wallets (wallet TEXT PRIMARY KEY, name TEXT, joined_at INTEGER NOT NULL, pfp INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS wallets_name ON wallets (lower(name)) WHERE name IS NOT NULL;
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, wallet TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS accounts (
      round_id INTEGER NOT NULL, wallet TEXT NOT NULL, min_pct REAL NOT NULL, allotment REAL NOT NULL, balance REAL NOT NULL,
      paid_usd REAL NOT NULL DEFAULT 0, paid_lamports INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (round_id, wallet)
    );
    CREATE TABLE IF NOT EXISTS positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, round_id INTEGER NOT NULL, market TEXT NOT NULL, side TEXT NOT NULL,
      margin REAL NOT NULL, leverage REAL NOT NULL, entry REAL NOT NULL, opened_at INTEGER NOT NULL,
      exit REAL, closed_at INTEGER, pnl REAL, payout_usd REAL NOT NULL DEFAULT 0, payout_lamports INTEGER NOT NULL DEFAULT 0, reason TEXT
    );
    CREATE INDEX IF NOT EXISTS positions_wallet ON positions (wallet, id DESC);
    CREATE INDEX IF NOT EXISTS positions_market ON positions (market, id DESC);
    CREATE INDEX IF NOT EXISTS positions_open ON positions (round_id) WHERE closed_at IS NULL;
    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT, signature TEXT NOT NULL UNIQUE, raw TEXT NOT NULL, last_valid INTEGER NOT NULL,
      status TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, position_id INTEGER NOT NULL UNIQUE REFERENCES positions (id), wallet TEXT NOT NULL,
      lamports INTEGER NOT NULL, usd REAL NOT NULL, status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
      batch_id INTEGER, signature TEXT, created_at INTEGER NOT NULL, paid_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS payouts_status ON payouts (status);
    CREATE INDEX IF NOT EXISTS payouts_wallet ON payouts (wallet, created_at);
    CREATE TABLE IF NOT EXISTS claims (id INTEGER PRIMARY KEY AUTOINCREMENT, lamports INTEGER NOT NULL, signature TEXT NOT NULL, at INTEGER NOT NULL);
  `);
  // Databases made before profile pictures existed.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('wallets') WHERE name = 'pfp'").get()) db.exec("ALTER TABLE wallets ADD COLUMN pfp INTEGER");
  return db;

}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export const kvGet = (db: Db, k: string): string | null => (db.prepare("SELECT v FROM kv WHERE k = ?").get(k) as { v: string } | undefined)?.v ?? null;
export const kvSet = (db: Db, k: string, v: string) => void db.prepare("INSERT INTO kv VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").run(k, v);
