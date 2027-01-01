import "@fontsource/bagel-fat-one/latin.css";
import "@fontsource-variable/figtree";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { NAME, X_HANDLE, X_URL } from "../shared/brand.ts";
import { setMarkets } from "../shared/markets.ts";
import type { AppConfig } from "../shared/types.ts";
import { Landing } from "./Landing.tsx";
import { How, Leaderboard, PoolPage, ProfilePage } from "./Pages.tsx";
import { ReceiptDialog } from "./Receipt.tsx";
import { ShareCard } from "./ShareCard.tsx";
import { play, setSound, soundOn } from "./sound.ts";
import { Trade } from "./Trade.tsx";
import { saved, api, connect, get, hearMoments, set, short, toast, usd, usePath, useStore } from "./store.ts";
import { Avatar, Burst, Link } from "./ui.tsx";
import { listWallets, onWallets, signIn, signInDemo, signOut } from "./wallet.ts";
import "./style.css";

const NAV = [["/trade", "Trade"], ["/leaderboard", "Leaderboard"], ["/pool", "Pool"], ["/how", "How it works"]];

function Connect({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), config = useStore((s) => s.config), [wallets, setWallets] = useState(listWallets), [busy, setBusy] = useState<string | null>(null), [error, setError] = useState("");
  useEffect(() => { ref.current?.showModal(); return onWallets(() => setWallets(listWallets())); }, []);
  const shut = () => ref.current?.close(); // the browser hands focus back to the button that opened it
  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setError(""); try { await fn(); shut(); } catch (e) { setError((e as Error).message || "Sign-in was cancelled."); } finally { setBusy(null); } };
  return (
    <dialog ref={ref} onClose={close} onClick={(e) => { if (e.target === ref.current) shut(); }} aria-labelledby="ct">
      <div className="dlg"><div className="dlg-h"><h2 id="ct">Connect a wallet</h2><button className="btn small" onClick={shut}>Close</button></div>
        {config?.demo && <div className="demo-pick"><p>This is demo mode. Prices are real, SOL is simulated. Pick a cup size to try it with a pretend wallet.</p>{config.tiers.map((t) => <button key={t.minPct} disabled={!!busy} onClick={() => run(t.label, () => signInDemo(t.minPct))}><b>{t.label}</b><span>Holds {t.minPct}%</span><em className="num">{usd(t.paper, 0)}</em></button>)}</div>}
        <div className="wallets">{wallets.map((w) => <button key={w.name} disabled={!!busy} onClick={() => run(w.name, () => signIn(w))}><img src={w.icon} alt="" width="28" height="28" /><b>{w.name}</b><span>{busy === w.name ? "Check your wallet" : ""}</span></button>)}
          {!wallets.length && <p className="fine">No Solana wallet found in this browser. Install Phantom, Solflare or Backpack, or open this page inside your wallet's app.</p>}</div>
        {error && <p className="err" role="alert">{error}</p>}
        <p className="fine">You'll sign a message to prove the wallet is yours. It can't move funds.</p></div>
    </dialog>
  );
}

const XMark = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.9 1.2h3.7l-8 9.2L24 22.8h-7.4l-5.8-7.6-6.6 7.6H.5l8.6-9.8L0 1.2h7.6l5.2 6.9ZM17.6 20.6h2L6.5 3.2H4.3Z" /></svg>;
const Sound = ({ on, size = 17 }: { on: boolean; size?: number }) => <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 7v4h2.7L9 14.3V3.7L5.2 7Z" />{on ? <path d="M11.8 6.6a3.6 3.6 0 0 1 0 4.8M13.9 4.6a6.5 6.5 0 0 1 0 8.8" /> : <path d="m12 7 4 4m0-4-4 4" />}</svg>;
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

function App() {
  const path = usePath(), me = useStore((s) => s.me), config = useStore((s) => s.config), pool = useStore((s) => s.pool), online = useStore((s) => s.online), toasts = useStore((s) => s.toasts), card = useStore((s) => s.card), receipt = useStore((s) => s.receipt), dark = useStore((s) => s.dark);
  const [sound, setS] = useState(soundOn), flip = () => { setSound(!sound); setS(!sound); };
  const [dialog, setDialog] = useState(false), open = () => setDialog(true);
  const [, section, arg = ""] = path.split("/"), [scrolled, setScrolled] = useState(false);
  // The landing page is one bright scene, so it always stays light.
  useLayoutEffect(() => { const on = dark && section !== ""; document.documentElement.dataset.theme = on ? "dark" : "light"; document.querySelector('meta[name="theme-color"]')?.setAttribute("content", on ? "#160a26" : section === "" ? "#cbb8fd" : "#f6f2fe"); }, [dark, section]);
  useEffect(() => { const f = () => setScrolled(scrollY > 24); f(); addEventListener("scroll", f, { passive: true }); return () => removeEventListener("scroll", f); }, [path]);
  return (
    <>
      <header className={`top ${section === "" ? "over" : ""} ${scrolled ? "solid" : ""}`}>
        <Link to="/" className="brand"><img src="/logo.webp" alt="" width="24" height="38" />{NAME}</Link>
        <nav>{NAV.map(([to, n]) => <Link key={to} to={to} aria-current={path.startsWith(to) ? "page" : undefined}>{n}</Link>)}</nav>
        <div className="top-r">{config?.demo && <span className="tag">Demo</span>}{section !== "" && pool && <Link to="/pool" className="pool-pill num"><small>Pool</small>{usd(pool.availableUsd, 0)}</Link>}
          <a className="btn icon x-top" href={X_URL} target="_blank" rel="noreferrer" aria-label={`${NAME} on X`} title={`${NAME} on X`}><XMark /></a>
          <button className="btn icon snd" aria-pressed={sound} aria-label="Sounds" title={sound ? "Turn sounds off" : "Turn sounds on"} onClick={flip}><Sound on={sound} /></button>
          {section !== "" && <button className="btn icon" aria-label={dark ? "Use light mode" : "Use dark mode"} title={dark ? "Light mode" : "Dark mode"} onClick={() => { saved.set("pm.theme", dark ? "light" : "dark"); set({ dark: !dark }); }}><svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">{dark ? <><circle cx="9" cy="9" r="3.4" /><path d="M9 1.5v1.6M9 14.9v1.6M1.5 9h1.6M14.9 9h1.6M3.7 3.7l1.1 1.1M13.2 13.2l1.1 1.1M14.3 3.7l-1.1 1.1M4.8 13.2l-1.1 1.1" /></> : <path d="M15.2 10.8A6.6 6.6 0 0 1 7.2 2.8a6.6 6.6 0 1 0 8 8Z" strokeLinejoin="round" />}</svg></button>}
          {me ? <div className="acct"><Link to={`/u/${me.wallet}`} className="btn" aria-label="Your profile"><Avatar wallet={me.wallet} pfp={me.pfp} size={22} /><span className="acct-name">{me.name ?? short(me.wallet)}</span></Link><button className="btn icon" aria-label="Sign out" title="Sign out" onClick={() => signOut().catch((e: Error) => toast(e.message, "bad"))}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M6 2H3v12h3M7 8h7m-3-3 3 3-3 3" /></svg></button></div> : <button className="btn primary" onClick={open}>Connect</button>}</div>
      </header>
      {!online && pool && <div className={`offline ${section === "" ? "low" : ""}`} role="status">Reconnecting to live prices</div>}
      {!config ? <main className="page" aria-busy="true" /> : section === "" ? <Landing /> : section === "trade" ? <Trade id={safeDecode(arg) || "SOL"} connect={open} /> : section === "leaderboard" ? <Leaderboard /> : section === "pool" ? <PoolPage /> : section === "how" ? <How /> : section === "u" && arg ? <ProfilePage key={arg} wallet={arg} /> : <main className="page"><h1>Nothing on this page</h1><p><Link to="/trade">Go to trading</Link></p></main>}
      <footer><span>{NAME}</span><span>Paper money has no value. Payouts depend on the prize pool.</span>{config?.mint && <a href={`https://pump.fun/coin/${config.mint}`} target="_blank" rel="noreferrer">View the coin</a>}<button className="snd-foot" aria-pressed={sound} onClick={flip}><Sound on={sound} size={15} />{sound ? "Sounds on" : "Sounds off"}</button><a className="x-foot" href={X_URL} target="_blank" rel="noreferrer"><XMark />@{X_HANDLE}</a></footer>
      <Burst />
      {card && <ShareCard position={card.position} name={card.name} pfp={card.pfp} />}
      {receipt && <ReceiptDialog receipt={receipt} />}
      {dialog && <Connect close={() => setDialog(false)} />}
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.tone} ${t.big ? "big" : ""}`}>{t.big && <b className="num">{t.big}</b>}<span>{t.text}</span>{t.share && <button className="btn small" onClick={() => set({ card: { position: t.share!, name: me?.name ?? null, pfp: me?.pfp ?? null } })}>Share card</button>}{t.receipt && <button className="btn small" onClick={() => set({ receipt: t.receipt! })}>See receipt</button>}</div>)}</div>
    </>
  );
}
const loadConfig = (): Promise<void> => api<AppConfig>("/config").then((config) => { setMarkets(config.markets); set({ config }); }, (e: Error) => { toast(e.message, "bad"); setTimeout(loadConfig, 4000); });
void loadConfig();
hearMoments(play);
connect();
const loadSparks = () => api<Record<string, number[]>>("/sparks").then((sparks) => { set({ sparks: { ...get().sparks, ...sparks } }); setTimeout(loadSparks, Object.keys(sparks).length < 40 ? 8000 : 600_000); }, () => setTimeout(loadSparks, 15_000));
void loadSparks();
createRoot(document.getElementById("root")!).render(<App />);
