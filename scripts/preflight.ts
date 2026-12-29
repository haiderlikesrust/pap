// Read-only check that live mode is ready: key, coin, fees, holders and balance. Signs and sends nothing.
import { Connection, PublicKey } from "@solana/web3.js";
import { config, loadDevWallet } from "../server/config.ts";
import { planClaim } from "../server/pump.ts";
import { ChainHolders } from "../server/chain.ts";
import { openDb } from "../server/db.ts";

let failed = false;
async function step<T>(name: string, fn: () => Promise<[T, string]>): Promise<T | undefined> {
  try { const [value, note] = await fn(); console.log(`ok    ${name}: ${note}`); return value; }
  catch (e) { failed = true; console.log(`FAIL  ${name}: ${e instanceof Error ? e.message.split("\n")[0] : e}`); }
}
const sol = (lamports: number) => `${lamports / 1e9} SOL`;

console.log(`MODE=${config.demo ? "demo (set MODE=live to go live)" : "live"}`);
if (!process.env.RPC_URL) console.log("warn  RPC_URL is not set. The public RPC will rate-limit a live game.");
if (!config.publicUrl) console.log("warn  PUBLIC_URL is not set. Set it to your https address before you share the site.");
if (config.publicUrl?.startsWith("https://") && !config.trustProxy) console.log("warn  TRUST_PROXY is not true. Behind an https proxy every visitor would share one rate limit. Set it if you use a proxy.");
const connection = new Connection(config.rpcUrl, "confirmed");

const [wallet, mint] = await Promise.all([
  step("Dev wallet", async () => { const k = (await loadDevWallet()).publicKey; return [k, k.toBase58()]; }),
  step("Coin", async () => {
    if (!config.mint) throw new Error("MINT is not set");
    const m = new PublicKey(config.mint);
    if (!(await connection.getAccountInfo(m))) throw new Error("No account exists at this address");
    return [m, m.toBase58()];
  }),
]);
await Promise.all([
  wallet && step("Prize pool", async () => {
    const balance = await connection.getBalance(wallet);
    if (balance <= config.reserveLamports) throw new Error(`Wallet holds ${sol(balance)}, which is not above the ${sol(config.reserveLamports)} reserve`);
    return [balance, `${sol(balance - config.reserveLamports)} of this wallet's ${sol(balance)} would be prize money`];
  }),
  wallet && mint && step("Creator fees", async () => {
    const plan = await planClaim(connection, mint, wallet, { minLamports: Number.MAX_SAFE_INTEGER });
    if (plan.problem) throw new Error(plan.problem);
    return [plan, `${sol(plan.lamports)} waiting (${plan.route})`];
  }),
  mint && step("Holders", async () => {
    const holders = new ChainHolders(connection, mint, openDb(":memory:"), config.tiers.at(-1)!.minPct);
    await holders.takeSnapshot(0);
    return [holders, "list loaded, counts are in the line above"];
  }),
]);
process.exit(failed ? 1 : 0);
