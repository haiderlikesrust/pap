import { getWallets } from "@wallet-standard/app";
import bs58 from "bs58";
import { api, connect, refreshMe, sessionChanged, set } from "./store.ts";
import type { Me } from "../shared/types.ts";

interface Found { name: string; icon: string; features: Record<string, any>; accounts: readonly any[] }
export function listWallets(): Found[] {
  return getWallets().get().filter((w) => "standard:connect" in w.features && "solana:signMessage" in w.features) as unknown as Found[];
}
export function onWallets(f: () => void) {
  const w = getWallets();
  const a = w.on("register", f), b = w.on("unregister", f);
  return () => { a(); b(); };
}
export async function signIn(w: Found) {
  const { accounts } = await w.features["standard:connect"].connect();
  const account = accounts.find((a: any) => a.chains.some((c: string) => c.startsWith("solana:"))) ?? accounts[0];
  if (!account) throw new Error("That wallet didn't share a Solana account.");
  const { nonce, message } = await api<{ nonce: string; message: string }>("/auth/nonce", { wallet: account.address });
  const [{ signature }] = await w.features["solana:signMessage"].signMessage({ account, message: new TextEncoder().encode(message) });
  await api("/auth/verify", { nonce, signature: bs58.encode(signature) });
  await refreshMe();
  sessionChanged();
}
export async function signInDemo(pct: number) { set({ me: await api<Me>("/auth/demo", { pct }) }); connect(); sessionChanged(); }
export async function signOut() { await api("/auth/logout", {}); set({ me: null }); connect(); sessionChanged(); }
