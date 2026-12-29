import { createRequire } from "node:module";
import { ComputeBudgetProgram, PublicKey, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { NATIVE_MINT, TOKEN_PROGRAM_ID } from "@solana/spl-token";

// The SDK's ESM build pulls in CommonJS-only anchor exports, so load the CJS build.
const require = createRequire(import.meta.url);
const pump = require("@pump-fun/pump-sdk") as typeof import("@pump-fun/pump-sdk");
const { OnlinePumpSdk, PUMP_SDK, bondingCurvePda, canonicalPumpPoolPda, creatorVaultPda, feeSharingConfigPda } = pump;

export type ClaimRoute = "direct" | "sharing" | "none";

export interface ClaimPlan {
  route: ClaimRoute;
  /** Everything owed to the creator right now, in lamports, wherever it is sitting. */
  lamports: number;
  breakdown: { curveVault: number; ammVault: number; unsweptCurve: number; unsweptPool: number };
  instructions: TransactionInstruction[];
  /** Set when this coin can never pay the wallet, so the operator finds out at startup. */
  problem?: string;
}

export const CLAIM_COMPUTE_UNITS = 400_000;

/**
 * Works out what a coin owes its creator and how to collect it.
 *
 * Fees can sit in four places: the bonding-curve vault, the PumpSwap vault, and (since the
 * v3 curve / v2 pool trade instructions) an un-swept bucket on the curve or the pool itself.
 * A plain collect does not see the buckets, so they are swept into the vaults first.
 */
export async function planClaim(
  connection: Connection,
  mint: PublicKey,
  wallet: PublicKey,
  opts: { minLamports?: number; microLamports?: number } = {},
): Promise<ClaimPlan> {
  const sdk = new OnlinePumpSdk(connection);
  const sharing = feeSharingConfigPda(mint);
  const [curveInfo, poolInfo] = await connection.getMultipleAccountsInfo([bondingCurvePda(mint), canonicalPumpPoolPda(mint)]);
  const none = (problem: string): ClaimPlan => ({
    route: "none", lamports: 0, instructions: [], problem,
    breakdown: { curveVault: 0, ammVault: 0, unsweptCurve: 0, unsweptPool: 0 },
  });
  if (!curveInfo) return none("No pump.fun bonding curve exists for this mint.");

  const curve = PUMP_SDK.decodeBondingCurve(curveInfo);
  const quote = curve.quoteMint;
  if (!quote.equals(NATIVE_MINT) && !quote.equals(PublicKey.default)) {
    return none(`This coin is quoted in ${quote.toBase58()}, not SOL. Only SOL-quoted coins are supported.`);
  }
  if (curve.isHolderReward) return none("This is a holder-reward coin: pump.fun pays its fees to holders, not to a creator wallet.");
  if (curve.isCashbackCoin) return none("This is a cashback coin: its creator fee goes back to traders, so there is nothing to claim.");

  const pool = poolInfo ? readPool(poolInfo.data) : null;
  const viaSharing = curve.creator.equals(sharing);
  if (!viaSharing && !curve.creator.equals(wallet)) {
    return none(`The coin's creator is ${curve.creator.toBase58()}, which is not the configured dev wallet ${wallet.toBase58()}.`);
  }

  // With fee sharing on, only the wallet's own share reaches the prize pool.
  let share = 1;
  if (viaSharing) {
    const info = await connection.getAccountInfo(sharing);
    const holders = info ? PUMP_SDK.decodeSharingConfig(info).shareholders : [];
    share = (holders.find((h) => h.address.equals(wallet))?.shareBps ?? 0) / 10_000;
    if (share === 0) return none(`Fee sharing is on for this coin and ${wallet.toBase58()} is not one of the recipients.`);
  }

  const owner = viaSharing ? sharing : wallet;
  const [vaultInfo, ammVault] = await Promise.all([
    connection.getAccountInfo(creatorVaultPda(owner)),
    sdk["pumpAmmSdk"].getCoinCreatorVaultBalance(owner).then((b: { toString(): string }) => Number(b.toString())),
  ]);
  const rent = await rentExempt(connection, vaultInfo?.data.length ?? 0);
  const breakdown = {
    curveVault: Math.max(0, (vaultInfo?.lamports ?? 0) - rent),
    ammVault,
    unsweptCurve: Number(curve.creatorFee.toString()),
    unsweptPool: pool && pool.coinCreator.equals(owner) ? pool.creatorFees : 0,
  };
  const lamports = Math.floor((breakdown.curveVault + breakdown.ammVault + breakdown.unsweptCurve + breakdown.unsweptPool) * share);
  const route: ClaimRoute = viaSharing ? "sharing" : "direct";
  if (lamports < (opts.minLamports ?? 1)) return { route, lamports, breakdown, instructions: [] };

  const instructions: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CLAIM_COMPUTE_UNITS }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: opts.microLamports ?? 20_000 }),
  ];

  if (viaSharing) {
    const built = await sdk.buildDistributeCreatorFeesInstructions(mint, { payer: wallet });
    instructions.push(...built.instructions);
  } else {
    if (breakdown.unsweptCurve > 0) {
      instructions.push(await PUMP_SDK.sweepCreatorFeeInstruction({ payer: wallet, mint, creator: curve.creator, quoteMint: NATIVE_MINT }));
    }
    if (breakdown.unsweptPool > 0 && pool) {
      instructions.push(await PUMP_SDK.sweepPoolCreatorFeeInstruction({ payer: wallet, mint, coinCreator: pool.coinCreator, quoteMint: NATIVE_MINT }));
    }
    instructions.push(...(await sdk.collectCoinCreatorFeeV2Instructions(wallet, NATIVE_MINT, TOKEN_PROGRAM_ID, wallet)));
  }
  return { route, lamports, breakdown, instructions };
}

const rentCache = new Map<number, number>();
async function rentExempt(connection: Connection, size: number): Promise<number> {
  const hit = rentCache.get(size);
  if (hit !== undefined) return hit;
  const value = await connection.getMinimumBalanceForRentExemption(size);
  rentCache.set(size, value);
  return value;
}

// Same offsets as the SDK's private `readPoolFields`; older pools are shorter and have no bucket.
function readPool(data: Buffer): { coinCreator: PublicKey; creatorFees: number } {
  return {
    coinCreator: data.length >= 243 ? new PublicKey(data.subarray(211, 243)) : PublicKey.default,
    creatorFees: data.length >= 287 ? Number(data.readBigUInt64LE(279)) : 0,
  };
}
