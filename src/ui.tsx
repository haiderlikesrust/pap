import type * as React from "react";
import { useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import type { Market } from "../shared/markets.ts";
import { PFPS } from "../shared/types.ts";
import { go, serverNow, short, useStore } from "./store.ts";

export function Link({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a href={to} {...rest} onClick={(e) => { rest.onClick?.(e); if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to); }} />;
}
export function useNow(ms = 250) { const [n, set] = useState(serverNow); useEffect(() => { const t = setInterval(() => set(serverNow()), ms); return () => clearInterval(t); }, [ms]); return n; }
export function useRound() {
  const round = useStore((s) => s.round), now = useNow();
  if (!round) return { text: "--:--", left: 1, refilling: false, closing: false };
  const ms = Math.max(0, round.end - now), s = Math.ceil(ms / 1000);
  return { text: `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`, left: ms / (round.end - round.start), refilling: round.phase !== "open" || ms === 0, closing: ms < 10_000 };
}
export const Glyph = ({ m, size = 28 }: { m: Market; size?: number }) => <span className="glyph" style={{ width: size, height: size, fontSize: size * (m.symbol.length > 3 ? 0.27 : 0.33) }} aria-hidden="true">{m.logo ? <img src={`/markets/${m.id}.webp`} alt="" width={size} height={size} loading="lazy" /> : m.symbol.replace(/^k/, "").slice(0, 4)}</span>;

/** The picture a player picked, or one of the ten worked out from the wallet so it never changes on its own. */
export function pfpUrl(wallet: string, pfp?: number | null) {
  if (pfp != null) return `/pfp/${pfp}.webp`;
  let h = 7; for (const c of wallet) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return `/pfp/${(h >>> 8) % PFPS}.webp`;
}
export const Avatar = ({ wallet, pfp, size = 28 }: { wallet: string; pfp: number | null; size?: number }) => <img className="avatar" src={pfpUrl(wallet, pfp)} alt="" width={size} height={size} />;
export const Who = ({ wallet, name, pfp }: { wallet: string; name: string | null; pfp: number | null }) => <Link to={`/u/${wallet}`} className="who"><Avatar wallet={wallet} pfp={pfp} size={24} /><span>{name ?? short(wallet)}</span></Link>;
export const Tx = ({ sig, children }: { sig: string | null | undefined; children: ReactNode }) => (!sig || sig.startsWith("demo-") ? <span>{children}</span> : <a href={`https://solscan.io/tx/${sig}`} target="_blank" rel="noreferrer">{children}</a>);
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[], every = 0) {
  const [s, set] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let dead = false;
    const run = () => fn().then((data) => { if (!dead) set({ data, error: null }); }, (e: Error) => { if (!dead) set((x) => ({ ...x, error: e.message })); });
    set({ data: null, error: null }); void run();
    const t = every ? setInterval(run, every) : 0;
    return () => { dead = true; clearInterval(t); };
  }, deps);
  return s;
}

/** Ten folds, one per slice of the round. Folds flatten as time is used up. */
export function Pleats({ left, labels }: { left: number; labels?: boolean }) {
  const used = (1 - left) * 10;
  return <div className="pleats" role="img" aria-label={`${Math.round((1 - left) * 100)}% of the round used`}>{Array.from({ length: 10 }, (_, i) => { const f = Math.min(1, Math.max(0, used - i)); return <i key={i} className={f > 0 && f < 1 ? "now" : ""} style={{ "--f": f } as React.CSSProperties}>{labels && <span className="num">{i}</span>}</i>; })}</div>;
}
/** Counts smoothly to the new value instead of jumping. */
export function Ticker({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, set] = useState(value), from = useRef(value);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { from.current = value; set(value); return; }
    const a = from.current, t0 = performance.now(); let f = 0;
    const run = (t: number) => { const k = Math.min(1, (t - t0) / 700), v = a + (value - a) * (1 - (1 - k) ** 3); from.current = v; set(v); if (k < 1) f = requestAnimationFrame(run); };
    f = requestAnimationFrame(run); return () => cancelAnimationFrame(f);
  }, [value]);
  return <>{format(shown)}</>;
}
export function Spark({ id, now, w = 84, h = 30 }: { id: string; now?: number; w?: number; h?: number }) {
  const past = useStore((s) => s.sparks[id]);
  if (!past?.length) return <svg width={w} height={h} aria-hidden="true" />;
  const v = now ? [...past.slice(0, -1), now] : past, lo = Math.min(...v), hi = Math.max(...v), up = v[v.length - 1] >= v[0];
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 3 - ((x - lo) / (hi - lo || 1)) * (h - 6)).toFixed(1)}`);
  return <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><path d={`M${pts.join("L")}`} fill="none" stroke={up ? "var(--spark-up)" : "var(--spark-down)"} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}
/** Paper leaves that fall when one of your trades pays out. */
export function Burst() {
  const n = useStore((s) => s.burst), [on, set] = useState(0);
  useEffect(() => { if (!n) return; set(n); const t = setTimeout(() => set(0), 3600); return () => clearTimeout(t); }, [n]);
  if (!on) return null;
  return <div className="burst" key={on} aria-hidden="true">{Array.from({ length: 22 }, (_, i) => { const r = (k: number) => { const x = Math.sin(i * 91.7 + k * 47.3 + on) * 9999; return x - Math.floor(x); }; return <img key={i} src="/logo.svg" alt="" style={{ left: `${r(1) * 100}%`, width: 18 + r(2) * 34, animationDelay: `${r(3) * 0.7}s`, animationDuration: `${1.9 + r(4) * 1.2}s`, "--r": `${(r(5) - 0.5) * 900}deg`, "--x": `${(r(6) - 0.5) * 240}px` } as React.CSSProperties} />; })}</div>;
}
export const Leaves = () => <span className="leaves" aria-hidden="true"><img src="/logo.svg" alt="" /><img src="/logo.svg" alt="" /><img src="/logo.svg" alt="" /></span>;
