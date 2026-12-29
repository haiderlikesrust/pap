import { createHash, randomBytes } from "node:crypto";
import bs58 from "bs58";
import nacl from "tweetnacl";
import type { Db } from "./db.ts";

const NONCE_MS = 5 * 60_000;
export const SESSION_MS = 14 * 86_400_000;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

export function isWallet(w: unknown): w is string {
  if (typeof w !== "string" || w.length < 32 || w.length > 44) return false;
  try { return bs58.decode(w).length === 32; } catch { return false; }
}

/** Sign-in by message signature. It proves who owns the wallet and can't move funds. */
export class Auth {
  private nonces = new Map<string, { wallet: string; message: string; expires: number }>();
  private db: Db;
  constructor(db: Db) { this.db = db; db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now()); }

  challenge(wallet: string, host: string) {
    const now = Date.now();
    if (this.nonces.size > 5_000) for (const [k, v] of this.nonces) if (v.expires < now) this.nonces.delete(k);
    if (this.nonces.size > 20_000) this.nonces.delete(this.nonces.keys().next().value!); // drop the oldest instead of locking everyone out
    const nonce = randomBytes(16).toString("hex");
    const message = `${host} wants you to sign in to Papermint.\n\nWallet: ${wallet}\nNonce: ${nonce}\nIssued: ${new Date(now).toISOString()}\n\nThis is only a sign-in. It can't move funds and costs nothing.`;
    this.nonces.set(nonce, { wallet, message, expires: now + NONCE_MS });
    return { nonce, message };
  }
  verify(nonce: string, signature: string): string | null {
    const n = this.nonces.get(nonce);
    this.nonces.delete(nonce);
    if (!n || n.expires < Date.now()) return null;
    try {
      return nacl.sign.detached.verify(new TextEncoder().encode(n.message), bs58.decode(signature), bs58.decode(n.wallet)) ? n.wallet : null;
    } catch { return null; }
  }
  createSession(wallet: string): string {
    const token = randomBytes(32).toString("base64url");
    this.db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(hash(token), wallet, Date.now() + SESSION_MS);
    this.db.prepare("INSERT INTO wallets (wallet, joined_at) VALUES (?, ?) ON CONFLICT DO NOTHING").run(wallet, Date.now());
    return token;
  }
  wallet(token: string | undefined): string | null {
    if (!token) return null;
    return (this.db.prepare("SELECT wallet FROM sessions WHERE token_hash = ? AND expires_at > ?").get(hash(token), Date.now()) as { wallet: string } | undefined)?.wallet ?? null;
  }
  destroy(token: string | undefined) { if (token) this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token)); }
}
