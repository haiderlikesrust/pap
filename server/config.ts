import { readFileSync } from "node:fs";
import type { Tier } from "../shared/types.ts";

const env = process.env;
const num = (key: string, fallback: number, min = 0): number => {
  const raw = env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) throw new Error(`${key} must be a number of at least ${min} (got "${raw}")`);
  return value;
};

/** TIERS="2:2500,1:1000,0.1:100" means: hold 2% -> $2,500 of paper money, and so on. */
export function parseTiers(raw: string): Tier[] {
  const names = ["Small", "Medium", "Large"];
  const tiers = raw.split(",").map((part) => {
    const [pct, paper] = part.split(":").map(Number);
    if (!(pct > 0) || !(paper > 0)) throw new Error(`TIERS entry "${part}" should look like percent:paperDollars`);
    return { minPct: pct, paper, label: "" };
  }).sort((a, b) => b.minPct - a.minPct);
  return tiers.map((t, i) => ({ ...t, label: names[tiers.length - 1 - i] ?? `Tier ${tiers.length - i}` }));
}

const mode = (env.MODE ?? "demo").toLowerCase();
if (mode !== "demo" && mode !== "live") throw new Error(`MODE must be "demo" or "live" (got "${env.MODE}")`);

const capPct = num("PROFIT_CAP_PCT", 5);
if (capPct <= 0 || capPct > 100) throw new Error("PROFIT_CAP_PCT must be above 0 and at most 100");

export const config = {
  demo: mode === "demo",
  /** Live, but the coin isn't out yet: visitors get one page that says so. */
  waiting: mode === "live" && !env.MINT?.trim(),
  port: num("PORT", 8787),
  dbPath: env.DB_PATH || (mode === "demo" ? "data/demo.db" : "data/live.db"),
  publicUrl: env.PUBLIC_URL?.replace(/\/$/, "") || null,
  trustProxy: env.TRUST_PROXY === "true",

  roundMs: num("ROUND_MINUTES", 10, 1) * 60_000,
  tiers: parseTiers(env.TIERS || "2:2500,1:1000,0.1:100"),
  capPct,
  maxPositions: num("MAX_POSITIONS", 5, 1),
  maxLeverage: num("MAX_LEVERAGE", 100, 1),
  minMargin: num("MIN_MARGIN", 1, 0.01),
  /** Orders fill on the first price that arrives at least this long after they are placed. */
  fillDelayMs: num("FILL_DELAY_MS", 1500),

  rpcUrl: env.RPC_URL || "https://api.mainnet-beta.solana.com",
  mint: env.MINT?.trim() || null,
  reserveLamports: Math.round(num("WALLET_RESERVE_SOL", 0.05) * 1e9),
  claimEveryMs: num("CLAIM_EVERY_SEC", 10, 1) * 1000,
  claimMinLamports: Math.round(num("CLAIM_MIN_SOL", 0.002) * 1e9),
  holdersEveryMs: num("HOLDERS_EVERY_SEC", 20, 5) * 1000,
  payoutMinLamports: Math.round(num("PAYOUT_MIN_SOL", 0.001) * 1e9),
  payoutsEnabled: env.PAYOUTS_ENABLED !== "false",
  microLamports: num("PRIORITY_MICROLAMPORTS", 50_000),
  excluded: new Set((env.EXCLUDED_WALLETS ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
};
export type Config = typeof config;

/** Reads the dev wallet secret (base58 string or a solana-keygen JSON array). Never logged. */
export async function loadDevWallet() {
  const { Keypair } = await import("@solana/web3.js");
  const { default: bs58 } = await import("bs58");
  const raw = (env.DEV_WALLET_KEYFILE ? readFileSync(env.DEV_WALLET_KEYFILE, "utf8") : env.DEV_WALLET_KEY ?? "").trim();
  if (!raw) throw new Error("Live mode needs DEV_WALLET_KEYFILE or DEV_WALLET_KEY in .env");
  try {
    return Keypair.fromSecretKey(raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw));
  } catch {
    throw new Error("The dev wallet key could not be read. Use a base58 secret key or a solana-keygen JSON array.");
  }
}
