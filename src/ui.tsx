import type * as React from "react";
import { useEffect, useId, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import type { Market } from "../shared/markets.ts";
import { PFPS } from "../shared/types.ts";
import { go, money, serverNow, short, useStore } from "./store.ts";

export function Link({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a href={to} {...rest} onClick={(e) => { rest.onClick?.(e); if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to); }} />;
}
export function useNow(ms = 250) { const [n, set] = useState(serverNow); useEffect(() => { const t = setInterval(() => set(serverNow()), ms); return () => clearInterval(t); }, [ms]); return n; }
export function useRound() {
  const round = useStore((s) => s.round), now = useNow();
  if (!round) return { text: "--:--", left: 1, refilling: false, closing: false, last: false };
  const ms = Math.max(0, round.end - now), s = Math.ceil(ms / 1000);
  return { text: `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`, left: ms / (round.end - round.start), refilling: round.phase !== "open" || ms === 0, closing: ms < 10_000, last: round.phase === "open" && ms > 0 && ms <= 30_000 };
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

/** The round as a striped straw. What's left of the stripes is what's left of the time. */
export const Straw = ({ left, big }: { left: number; big?: boolean }) => <div className={`straw ${big ? "big" : ""}`} role="img" aria-label={`${Math.round((1 - left) * 100)}% of the round used`}><i style={{ clipPath: `inset(0 0 0 ${((1 - left) * 100).toFixed(2)}% round 99px)` }} /></div>;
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
/** A trade as a glass. In profit it fills with soda up to your cap. Losing, it tips over and spills paper. */
export function Glass({ fill, lost, art }: { fill: number; lost: number; art?: boolean }) {
  const id = useId(), up = lost <= 0, level = up ? 0.05 + 0.87 * Math.min(1, fill) : 0.5 * (1 - Math.min(1, lost)), y = 82 - 74 * level;
  return (
    <svg className={`glass ${up ? "up-side" : "tipping"}`} viewBox="0 0 92 96" aria-hidden="true">
      <defs><clipPath id={id}><path d="M17 8H75L69 78Q68.5 83 63 83H29Q23.5 83 23 78Z" /></clipPath></defs>
      <ellipse className="puddle" cx="20" cy="88" rx="19" ry="4.5" style={{ transform: `scale(${up ? 0 : 0.35 + 0.65 * Math.min(1, lost)})` }} />
      <g className="tip-over" style={{ transform: up ? "none" : `translateX(${46 * Math.min(1, lost)}px) rotate(${-6 - 62 * Math.min(1, lost)}deg)` }}>
        {art ? <><image href="/art/straw.webp" x="47" y="-20" width="25" height="98" transform="rotate(6 60 40)" /><g className="g-ice" style={{ transform: `translateY(${Math.min(58, y - 13)}px)` }}><image href="/art/ice.webp" width="22" height="22" x="27" transform="rotate(-10 38 11)" /></g></> : <path className="g-straw" d="M54 70 64 -2" />}
        <g clipPath={`url(#${id})`}><g className="g-soda" style={{ transform: `translateY(${y}px)` }}><path d="M-60 0Q-45-5-30 0T0 0T30 0T60 0T90 0T120 0T150 0V110H-60Z" /></g></g>
        <path className="g-rim" d="M15 7H77L71 79Q70 86 63 86H29Q22 86 21 79Z" /><path className="g-shine" d="M27 18 31 66" />{art && <image href="/art/slice.webp" x="3" y="-7" width="29" height="29" transform="rotate(-14 17 7)" />}
      </g>
    </svg>
  );
}
/** The payout moment: a straw drops in, the soda is slurped away, and slices rain down. */
export function Burst() {
  const { n, usd } = useStore((s) => s.burst), [on, set] = useState(0);
  useEffect(() => { if (!n) return; set(n); const t = setTimeout(() => set(0), 3600); return () => clearTimeout(t); }, [n]);
  if (!on) return null;
  return <div className="burst" key={on} aria-hidden="true"><div className="sip"><i><svg viewBox="0 0 1200 24" preserveAspectRatio="none"><path d="M0 12Q75-6 150 12T300 12T450 12T600 12T750 12T900 12T1050 12T1200 12V24H0Z" /></svg></i><img src="/art/straw.webp" alt="" /><b className="num">+{money(usd)}</b></div>{Array.from({ length: 22 }, (_, i) => { const r = (k: number) => { const x = Math.sin(i * 91.7 + k * 47.3 + on) * 9999; return x - Math.floor(x); }; return <img className="drop" key={i} src={i % 3 ? "/art/slice.webp" : "/art/ice.webp"} alt="" style={{ left: `${r(1) * 100}%`, width: 26 + r(2) * 44, animationDelay: `${r(3) * 0.7}s`, animationDuration: `${1.9 + r(4) * 1.2}s`, "--r": `${(r(5) - 0.5) * 900}deg`, "--x": `${(r(6) - 0.5) * 240}px` } as React.CSSProperties} />; })}</div>;
}
/** A paper cup with its amount printed on the front. */
export const Cup = ({ children }: { children: ReactNode }) => <span className="cup"><img src="/art/cup.webp" alt="" /><span>{children}</span></span>;
/** Soda standing in a card. Level runs from 0 to 1. */
export const Liquid = ({ level }: { level: number }) => <span className="liquid" aria-hidden="true"><i style={{ height: `${Math.round(Math.min(1, Math.max(0, level)) * 1000) / 10}%` }}><svg viewBox="0 0 1200 24" preserveAspectRatio="none"><path d="M0 12Q75-6 150 12T300 12T450 12T600 12T750 12T900 12T1050 12T1200 12V24H0Z" /></svg></i></span>;
