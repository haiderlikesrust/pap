// Read-only: builds a claim for any coin and simulates it unsigned against mainnet. Sends nothing.
// Usage: node scripts/simulate-claim.ts <mint> <creator wallet> [rpc url]
import { Connection, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { planClaim } from "../server/pump.ts";

const [mint, creator, rpc] = process.argv.slice(2);
if (!mint || !creator) throw new Error("Usage: node scripts/simulate-claim.ts <mint> <creator> [rpc]");
const connection = new Connection(rpc ?? process.env.RPC_URL ?? "https://api.mainnet-beta.solana.com", "confirmed");
const wallet = new PublicKey(creator);
const plan = await planClaim(connection, new PublicKey(mint), wallet);
console.log(`${mint.slice(0, 6)} route=${plan.route} owed=${plan.lamports / 1e9} SOL`, JSON.stringify(plan.breakdown), plan.problem ?? "");
if (plan.instructions.length) {
  const { blockhash } = await connection.getLatestBlockhash();
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: wallet, recentBlockhash: blockhash, instructions: plan.instructions }).compileToV0Message());
  const before = await connection.getBalance(wallet);
  const { value } = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: "base64", addresses: [creator] } });
  const after = value.accounts?.[0]?.lamports ?? before;
  console.log(`  bytes=${tx.serialize().length} err=${JSON.stringify(value.err)} cu=${value.unitsConsumed} wallet delta=${(after - before) / 1e9} SOL`);
  if (value.err) console.log(value.logs?.slice(-12).join("\n"));
}
