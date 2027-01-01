import { useEffect, useRef, useState } from "react";
import { NAME } from "../shared/brand.ts";
import { MARKET_BY_ID } from "../shared/markets.ts";
import type { Position } from "../shared/types.ts";
import { money, saved, price, set, short, signed, sol, toast, usd, useStore } from "./store.ts";
import { pfpUrl } from "./ui.tsx";

const W = 1600, H = 900;
interface Theme { id: string; name: string; ink: string; soft: string; hero: string; loss: string; chip: string }
const THEMES: Theme[] = [
  { id: "pour", name: "Fresh pour", ink: "#23103c", soft: "#57427c", hero: "#23103c", loss: "#a3103a", chip: "rgba(255,255,255,.45)" },
  { id: "night", name: "Nightcap", ink: "#fff8f0", soft: "#bba6dc", hero: "#ff9a45", loss: "#ff8fa6", chip: "rgba(255,255,255,.12)" },
  { id: "bull", name: "Bull run", ink: "#23103c", soft: "#6b5230", hero: "#23103c", loss: "#a3103a", chip: "rgba(255,255,255,.5)" },
  { id: "freeze", name: "Brain freeze", ink: "#23103c", soft: "#42597c", hero: "#23103c", loss: "#a3103a", chip: "rgba(255,255,255,.5)" },
];
const FONT = "'Figtree Variable',sans-serif", FAT = "'Bagel Fat One','Figtree Variable',sans-serif";
const cache = new Map<string, Promise<HTMLImageElement>>();
export function image(src: string) {
  let p = cache.get(src);
  if (!p) cache.set(src, (p = new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { cache.delete(src); no(new Error(`Could not load ${src}`)); }; i.src = src; })));
  return p;
}
const held = (p: Position) => { const s = Math.max(1, Math.round(((p.closedAt ?? p.openedAt) - p.openedAt) / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`; };

async function draw(canvas: HTMLCanvasElement, p: Position, name: string | null, face: number | null, t: Theme, demo: boolean) {
  const market = MARKET_BY_ID.get(p.market);
  const [bg, logo, coin, pfp] = await Promise.all([image(`/cards/${t.id}.webp`), image("/logo.webp"), market?.logo ? image(`/markets/${p.market}.webp`) : null, image(pfpUrl(p.wallet, face)), ...[document.fonts.load("700 100px 'Figtree Variable'"), document.fonts.load("400 100px 'Bagel Fat One'")].map((f) => f.catch(() => null))]);
  const g = canvas.getContext("2d")!, won = p.payoutUsd > 0, pnl = p.pnl ?? 0, flat = !won && Math.abs(pnl) < 0.005;
  const text = (s: string, x: number, y: number, size: number, weight: number, color: string, track = 0, face = FONT) => { g.font = `${weight} ${size}px ${face}`; g.letterSpacing = `${track * size}px`; g.fillStyle = color; g.fillText(s, x, y); return g.measureText(s).width; };
  g.clearRect(0, 0, W, H); g.textBaseline = "alphabetic"; g.imageSmoothingQuality = "high"; g.drawImage(bg, 0, 0, W, H);

  g.drawImage(logo, 82, 58, 50, 80); text(NAME, 146, 116, 50, 400, t.ink, 0, FAT);

  g.save(); g.beginPath(); g.arc(120, 262, 36, 0, 7); g.fillStyle = "#23103c"; g.fill(); g.clip();
  if (coin) g.drawImage(coin, 84, 226, 72, 72); else { g.textAlign = "center"; text(p.market.slice(0, 1), 120, 275, 38, 700, "#fff"); g.textAlign = "left"; } g.restore();
  const mw = text(market?.symbol ?? p.market, 176, 279, 50, 700, t.ink, -0.03), label = `${p.side === "long" ? "Long" : "Short"} ${p.leverage}x`;
  g.font = `650 30px ${FONT}`; g.letterSpacing = "0px"; const lw = g.measureText(label).width;
  g.fillStyle = t.chip; g.beginPath(); g.roundRect(196 + mw, 236, lw + 40, 52, 14); g.fill(); text(label, 216 + mw, 273, 30, 650, t.ink);

  const big = won ? `+${money(p.payoutUsd)}` : flat ? "$0.00" : signed(pnl); let size = 176; g.letterSpacing = "0px";
  do { size -= 4; g.font = `400 ${size}px ${FAT}`; g.letterSpacing = `${-0.01 * size}px`; } while (g.measureText(big).width > 850 && size > 80);
  text(big, 80, 488, size, 400, won ? t.hero : pnl < 0 && !flat ? t.loss : t.ink, -0.01, FAT);
  const amount = `${sol(p.payoutLamports, p.payoutLamports < 1e6 ? 6 : 3)} SOL`;
  text(won ? (demo ? `${amount}, simulated in demo mode` : p.payoutStatus === "paid" ? `${amount}, paid to my wallet` : `${amount} on its way to my wallet`) : flat ? "Broke even. Cost me $0." : pnl > 0 ? "Up on paper. My cap was already used." : "Lost on paper. Cost me $0.", 84, 552, 36, 550, t.ink, -0.01);

  let x = 84;
  for (const [k, v] of [["Entry", price(p.entry)], ["Exit", p.exit ? price(p.exit) : "–"], ["Paper in", usd(p.margin, 0)], ["Held", held(p)]] as const) { const a = text(k, x, 646, 25, 500, t.soft), b = text(v, x, 688, 34, 650, t.ink, -0.02); x += Math.max(a, b) + 52; }

  g.save(); g.beginPath(); g.roundRect(84, 760, 68, 68, 19); g.clip(); g.drawImage(pfp, 84, 760, 68, 68); g.restore();
  text(name ?? short(p.wallet), 172, 789, 31, 650, t.ink, -0.02);
  text(location.hostname === "localhost" ? "Trade paper. Slurp SOL." : location.host, 172, 823, 25, 500, t.soft);
}

export function ShareCard({ position: p, name, pfp }: { position: Position; name: string | null; pfp: number | null }) {
  const dlg = useRef<HTMLDialogElement>(null), canvas = useRef<HTMLCanvasElement>(null), demo = useStore((s) => !!s.config?.demo);
  const [theme, setTheme] = useState(() => THEMES.find((t) => t.id === saved.get("pm.card")) ?? THEMES[0]), [ready, setReady] = useState(false), [error, setError] = useState(""), [note, setNote] = useState("");
  const close = () => dlg.current?.close(); // the browser hands focus back to whatever opened it
  useEffect(() => { dlg.current?.showModal(); }, []);
  useEffect(() => {
    let dead = false; setReady(false); setError(""); saved.set("pm.card", theme.id);
    // Draw off screen first, so switching designs quickly can't leave a half-drawn mix.
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    draw(c, p, name, pfp, theme, demo).then(() => { if (dead || !canvas.current) return; canvas.current.getContext("2d")!.drawImage(c, 0, 0); setReady(true); }, () => { if (!dead) setError("The card couldn't be drawn. Close it and try again."); });
    return () => { dead = true; };
  }, [theme, p, name, pfp, demo]);
  const blob = () => new Promise<Blob>((ok, no) => canvas.current!.toBlob((b) => (b ? ok(b) : no(new Error("The image couldn't be made."))), "image/png"));
  const download = async () => { const url = URL.createObjectURL(await blob()), a = document.createElement("a"); a.href = url; a.download = `slurp-${p.market.toLowerCase()}-${p.id}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); };
  const copy = async () => { try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob() })]); setNote("Card copied. Paste it anywhere."); } catch { setNote("This browser can't copy images. Download it instead."); } };
  const gain = p.pnl ?? 0, post = `${p.payoutUsd > 0 ? `Earned ${money(p.payoutUsd)} ${demo ? "(simulated, demo mode)" : "in SOL"}` : Math.abs(gain) < 0.005 ? "Broke even" : gain > 0 ? `Up ${usd(gain)} on paper` : `Lost ${usd(-gain)} of paper money and $0 of real money`} on a ${p.leverage}x ${p.market} ${p.side} on ${NAME}`;
  return (
    <dialog ref={dlg} className="share" onClose={() => set({ card: null })} onClick={(e) => { if (e.target === dlg.current) close(); }} aria-labelledby="sh">
      <div className="dlg"><div className="dlg-h"><h2 id="sh">Share this trade</h2><button className="btn small" onClick={close}>Close</button></div>
        <canvas ref={canvas} width={W} height={H} className={ready ? "" : "wait"} role="img" aria-label={post} />
        {error && <p className="err" role="alert">{error}</p>}
        <div className="themes" role="group" aria-label="Card design">{THEMES.map((t) => <button key={t.id} aria-pressed={t.id === theme.id} onClick={() => setTheme(t)}><img src={`/cards/${t.id}.webp`} alt="" /><span>{t.name}</span></button>)}</div>
        <div className="row"><button className="btn primary" disabled={!ready} onClick={download}>Download PNG</button><button className="btn" disabled={!ready} onClick={copy}>Copy image</button><a className="btn" target="_blank" rel="noreferrer" href={`https://x.com/intent/post?text=${encodeURIComponent(post)}`}>Post on X</a></div>
        <p className="fine">{note ? <span role="status">{note}</span> : demo ? "Demo mode: trades are simulated, so no SOL moved." : "Copy the image first, then paste it into your post."}</p></div>
    </dialog>
  );
}
