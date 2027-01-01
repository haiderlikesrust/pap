import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { AppConfig, Bar, Me, PoolInfo, Position, Quote, Receipt, RoundInfo, ServerMessage, Win } from "../shared/types.ts";

export interface State {
  config: AppConfig | null; online: boolean; round: RoundInfo | null; pool: PoolInfo | null;
  quotes: Record<string, Quote>; wins: Win[]; me: Me | null; sparks: Record<string, number[]>; burst: { n: number; usd: number; at: number }; bar: Bar | null; receipt: Receipt | null; stars: string[]; dark: boolean; card: { position: Position; name: string | null; pfp: number | null } | null; toasts: { id: number; text: string; tone: "good" | "bad" | "plain"; big?: string; share?: Position; receipt?: Receipt }[];
}
/** localStorage that shrugs when the browser blocks it. */
export const saved = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode: the choice just isn't remembered */ } },
};
const starred = (): string[] => { try { const v = JSON.parse(saved.get("pm.stars") ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
let state: State = { config: null, online: false, round: null, pool: null, quotes: {}, wins: [], me: null, sparks: {}, burst: { n: 0, usd: 0, at: 0 }, bar: null, receipt: null, stars: starred(), dark: saved.get("pm.theme") ? saved.get("pm.theme") === "dark" : matchMedia("(prefers-color-scheme: dark)").matches, card: null, toasts: [] };
const subs = new Set<() => void>();
const quoteSubs = new Set<(q: Record<string, Quote>) => void>();
let skew = 0;
export const serverNow = () => Date.now() + skew;
export const get = () => state;
export function set(patch: Partial<State>) { state = { ...state, ...patch }; for (const f of subs) f(); }
export function useStore<T>(pick: (s: State) => T): T { return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => pick(state)); }
export function onQuotes(f: (q: Record<string, Quote>) => void) { quoteSubs.add(f); return () => void quoteSubs.delete(f); }

export function star(id: string) {
  const stars = state.stars.includes(id) ? state.stars.filter((x) => x !== id) : [...state.stars, id];
  saved.set("pm.stars", JSON.stringify(stars)); set({ stars });
}
/** Lets sounds react to the game without the game knowing about sounds. */
type Moment = "clink" | "slurp" | "pour" | "spill";
let onMoment: (m: Moment) => void = () => {};
export const hearMoments = (f: typeof onMoment) => { onMoment = f; };

let toastId = 1;
export function toast(text: string, tone: "good" | "bad" | "plain" = "plain", big?: string, share?: Position, receipt?: Receipt) {
  const id = toastId++;
  const next = [...state.toasts, { id, text, tone, big, share, receipt }];
  // Make room by dropping small notices before wins.
  if (next.length > 4) { const i = next.findIndex((t) => !t.big); next.splice(i < 0 || i === next.length - 1 ? 0 : i, 1); }
  set({ toasts: next });
  setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), big || receipt ? 9000 : 4200);
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new Error("Can't reach the server. Check your connection."); }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith("/auth/")) connect(); // the session ended: the new socket says who we are now
  if (!res.ok) throw new Error(data?.error ?? "Something went wrong. Try again.");
  return data as T;
}

let ws: WebSocket | null = null;
let traded = false; // whether this wallet closed anything in the current round
let retry = 0;
let timer = 0;
let heard = 0;
const SILENT_MS = 15_000;
const checkAlive = () => { if (ws && Date.now() - heard > SILENT_MS) { set({ online: false }); connect(); } };
setInterval(checkAlive, 5_000);
addEventListener("online", checkAlive);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkAlive(); });
export function connect() {
  clearTimeout(timer);
  heard = Date.now();
  const old = ws;
  ws = null;
  old?.close();
  const sock = (ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`));
  sock.onmessage = (e) => { heard = Date.now(); if (sock === ws) receive(JSON.parse(e.data)); };
  sock.onclose = () => {
    if (sock !== ws) return;
    set({ online: false });
    timer = window.setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  };
}
function receive(m: ServerMessage) {
  switch (m.t) {
    case "hello": retry = 0; skew = m.now - Date.now(); set({ online: true, round: m.round, pool: m.pool, quotes: { ...state.quotes, ...m.quotes }, wins: m.wins }); for (const f of quoteSubs) f(m.quotes); break;
    case "quotes": {
      const fresh: Record<string, Quote> = {};
      for (const [id, price] of Object.entries(m.quotes)) fresh[id] = { price, prevDay: state.quotes[id]?.prevDay ?? price, ts: m.ts };
      set({ quotes: { ...state.quotes, ...fresh } }); for (const f of quoteSubs) f(fresh);
      break;
    }
    case "round":
      skew = m.now - Date.now();
      if (m.round.phase === "open") {
        const refilled = "Paper money refilled. New round is open.";
        if (state.me?.tier) onMoment("pour");
        if (state.me && traded) {
          // The receipt is only offered, never opened: a new round has started and there is trading to do.
          const last = m.round.id - 1;
          api<Receipt | null>("/receipt").then((r) => {
            if (r?.roundId !== last) return toast(refilled);
            const won = r.positions.reduce((s, p) => s + p.payoutUsd, 0);
            toast(won > 0 ? "Earned last round. Paper is refilled too." : "Last round is closed and only paper was lost. Yours is refilled.", won > 0 ? "good" : "plain", won > 0 ? `+${money(won)}` : undefined, undefined, r);
          }, () => toast(refilled));
        } else if (state.me?.tier) toast(refilled);
        traded = false;
      }
      set({ round: m.round });
      break;
    case "pool": set({ pool: m.pool }); break;
    case "win": set({ wins: [m.win, ...state.wins].slice(0, 30) }); break;
    case "bar": set({ bar: m.bar }); break;
    case "me": { const me = m.me, old = state.me; if (me && old?.wallet === me.wallet && me.positions.some((p) => !old.positions.some((o) => o.id === p.id))) onMoment("clink"); set(me ? { me, wins: state.wins.map((w) => (w.wallet === me.wallet ? { ...w, name: me.name, pfp: me.pfp } : w)) } : { me: null }); break; }
    case "beat":
      if (m.prevDay) { const days = m.prevDay; set({ quotes: Object.fromEntries(Object.entries(state.quotes).map(([id, q]) => [id, { ...q, prevDay: days[id] ?? q.prevDay }])) }); }
      break;
    case "closed": {
      const p = m.position;
      const what = `${p.market} ${p.side}`;
      traded = true;
      // Trades that pay out together, like at the end of a round, are one big sip.
      if (p.payoutUsd > 0) { const b = state.burst, now = Date.now(), same = now - b.at < 1500; set({ burst: { n: same ? b.n : b.n + 1, usd: (same ? b.usd : 0) + p.payoutUsd, at: same ? b.at : now } }); if (!same) onMoment("slurp"); }
      else if ((p.pnl ?? 0) < -0.005) onMoment("spill");
      if (p.reason === "round") break; // the receipt sums these up in one notice
      const small = p.payoutLamports < (state.config?.payoutMinLamports ?? 0), next = small ? `Small payouts are sent together once they reach ${(state.config?.payoutMinLamports ?? 0) / 1e9} SOL.` : "SOL is on its way.";
      if (p.payoutUsd > 0) toast(p.reason === "cap" ? `${what} hit your profit cap. ${next}` : `${what} closed in profit. ${next}`, "good", `+${money(p.payoutUsd)}`, p);
      else if (p.reason === "liquidated") toast(`${what} was liquidated. Only paper was lost.`, "bad");
      else if (p.reason === "void") toast(`${what} was voided, so it pays nothing.`, "bad");
      else if (Math.abs(p.pnl ?? 0) < 0.005) toast(`${what} closed at break-even.`);
      else if ((p.pnl ?? 0) > 0) toast(`${what} closed in profit, but your cap for this round was already used.`);
      else toast(`${what} closed. Only paper was lost.`);
      break;
    }
  }
}
/** Tells other tabs that someone signed in or out here. */
export const sessionChanged = () => saved.set("pm.session", String(Date.now()));
addEventListener("storage", (e) => { if (e.key === "pm.session") void refreshMe().catch(() => {}); });
export async function refreshMe() { set({ me: await api<Me | null>("/me") }); connect(); }

// ---- routing ----
const navSubs = new Set<() => void>();
export function go(path: string) {
  const from = location.pathname;
  const swap = () => { if (path !== from) history.pushState(null, "", path); if (!(from.startsWith("/trade") && path.startsWith("/trade"))) window.scrollTo(0, 0); for (const f of navSubs) f(); };
  const doc = document as Document & { startViewTransition?: (f: () => void) => unknown };
  if (doc.startViewTransition && path.split("/")[1] !== from.split("/")[1] && !matchMedia("(prefers-reduced-motion: reduce)").matches) doc.startViewTransition(() => flushSync(swap)); else swap();
}
window.addEventListener("popstate", () => { for (const f of navSubs) f(); });
export function usePath() { return useSyncExternalStore((f) => { navSubs.add(f); return () => navSubs.delete(f); }, () => location.pathname); }

// ---- formatting ----
export const usd = (x: number, d = 2) => `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
export const signed = (x: number) => `${x >= 0 ? "+" : "-"}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Winnings under a cent keep enough digits to not read as zero. */
export const money = (x: number) => usd(x, x > 0 && x < 0.01 ? 4 : 2);
/** Whole dollars, with cents while the amount is small. */
export const round$ = (x: number) => usd(x, x > 0 && x < 10 ? 2 : 0);
/** About four significant digits for cheap coins, so entry, cap and liquidation stay distinct. */
export const decimals = (p: number) => (p >= 10_000 ? 1 : p >= 100 ? 2 : p >= 1 ? 3 : p > 0 ? Math.min(10, Math.max(5, 3 - Math.floor(Math.log10(p)))) : 5);
export const price = (p: number) => p.toLocaleString("en-US", { minimumFractionDigits: decimals(p), maximumFractionDigits: decimals(p) });
export const sol = (lamports: number, d = 3) => (lamports / 1e9).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;
export const who = (x: { name: string | null; wallet: string }) => x.name ?? short(x.wallet);
export function ago(t: number) {
  const s = Math.max(0, Math.round((serverNow() - t) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}
