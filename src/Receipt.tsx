import { useEffect, useRef, useState } from "react";
import { NAME } from "../shared/brand.ts";
import type { Position, Receipt } from "../shared/types.ts";
import { image } from "./ShareCard.tsx";
import { api, money, set, short, signed, sol, toast, useStore, who } from "./store.ts";
import { pfpUrl } from "./ui.tsx";

const W = 720, PAD = 56, ROWS = 12, INK = "#23103c", SOFT = "#6d5f83", RED = "#b41f45", SODA = "#e85f00";
const NOTE: Record<string, string> = { cap: "Hit the cap", liquidated: "Liquidated", void: "Voided", round: "Closed by the bell", manual: "Closed by hand" };
const totals = (r: Receipt) => ({ usd: r.positions.reduce((s, p) => s + p.payoutUsd, 0), lamports: r.positions.reduce((s, p) => s + p.payoutLamports, 0), spilled: r.positions.reduce((s, p) => s + Math.min(0, p.pnl ?? 0), 0) });

export async function openReceipt() {
  try { const r = await api<Receipt | null>("/receipt"); if (r) set({ receipt: r }); else toast("No receipt yet. One prints after each round you trade."); }
  catch (e) { toast((e as Error).message, "bad"); }
}

async function draw(r: Receipt, wallet: string, demo: boolean): Promise<HTMLCanvasElement> {
  const [logo, pfp] = await Promise.all([image("/logo.webp"), image(pfpUrl(wallet, r.pfp)), ...["400 60px 'Bagel Fat One'", "700 30px 'Figtree Variable'"].map((f) => document.fonts.load(f).catch(() => null))]);
  const rows: Position[] = r.positions.slice(0, ROWS), more = r.positions.length - rows.length, sum = totals(r), earned = sum.lamports > 0;
  const H = 896 + rows.length * 74 + (more ? 44 : 0), c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d")!, fat = "'Bagel Fat One',sans-serif", body = "'Figtree Variable',sans-serif";
  // Torn paper: a zigzag along the top and bottom.
  g.beginPath(); g.moveTo(0, 14); for (let x = 0; x < W; x += 24) { g.lineTo(x + 12, 0); g.lineTo(x + 24, 14); }
  g.lineTo(W, H - 14); for (let x = W; x > 0; x -= 24) { g.lineTo(x - 12, H); g.lineTo(x - 24, H - 14); }
  g.closePath(); g.fillStyle = "#fffdf8"; g.fill();
  const text = (s: string, x: number, y: number, font: string, color = INK, align: CanvasTextAlign = "left") => { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y); };
  const fit = (s: string, max: number, font: string) => { g.font = font; if (g.measureText(s).width <= max) return s; while (s.length > 1 && g.measureText(`${s}…`).width > max) s = s.slice(0, -1); return `${s}…`; };
  const rule = (y: number) => { g.strokeStyle = "#cbbfdd"; g.lineWidth = 3; g.setLineDash([3, 10]); g.lineCap = "round"; g.beginPath(); g.moveTo(PAD, y); g.lineTo(W - PAD, y); g.stroke(); g.setLineDash([]); };
  const line = (k: string, v: string, y: number, color = INK) => { text(k, PAD, y, `550 28px ${body}`, SOFT); text(v, W - PAD, y, `700 30px ${body}`, color, "right"); };

  g.font = `400 76px ${fat}`; const nw = g.measureText(NAME).width, x0 = (W - nw - 74) / 2;
  g.drawImage(logo, x0, 52, 56, 90); text(NAME, x0 + 74, 122, `400 76px ${fat}`);
  const from = new Date(r.start), to = new Date(r.end), clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  text(`${from.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}, ${clock(from)} to ${clock(to)}`, W / 2, 184, `550 26px ${body}`, SOFT, "center");
  g.save(); g.beginPath(); g.arc(PAD + 38, 258, 38, 0, 7); g.clip(); g.drawImage(pfp, PAD, 220, 76, 76); g.restore();
  text("Served to", PAD + 96, 248, `550 25px ${body}`, SOFT); text(who({ name: r.name, wallet }), PAD + 96, 284, `750 33px ${body}`);
  rule(332);
  let y = 384;
  for (const p of rows) {
    const paid = p.payoutUsd > 0, v = p.pnl ?? 0;
    text(fit(`${p.market} ${p.side} ${p.leverage}x`, 380, `700 31px ${body}`), PAD, y, `700 31px ${body}`); text(paid ? `+${money(p.payoutUsd)}` : "$0.00", W - PAD, y, `750 31px ${body}`, paid ? INK : SOFT, "right");
    text(NOTE[p.reason ?? ""] ?? "Closed", PAD, y + 31, `500 24px ${body}`, SOFT); if (!paid && p.reason !== "void") text(`${signed(v)} paper`, W - PAD, y + 31, `500 24px ${body}`, v < 0 ? RED : SOFT, "right");
    y += 74;
  }
  if (more) { text(`and ${more} more`, PAD, y, `550 26px ${body}`, SOFT); y += 44; }
  rule(y - 14); y += 40;
  line("Paper spilled", sum.spilled ? signed(sum.spilled) : "$0.00", y); y += 46;
  line("You owe", "$0.00", y); y += 84;
  text("Earned", PAD, y, `400 50px ${fat}`); let size = 78; do { size -= 4; g.font = `400 ${size}px ${fat}`; } while (g.measureText(money(sum.usd)).width > 380); text(money(sum.usd), W - PAD, y + 6, `400 ${size}px ${fat}`, earned ? SODA : INK, "right"); y += 46;
  text(`${sol(sum.lamports, sum.lamports && sum.lamports < 1e6 ? 6 : 3)} SOL${demo ? ", simulated" : ""}`, W - PAD, y, `600 27px ${body}`, SOFT, "right"); y += 44;
  rule(y); y += 118;
  g.save(); g.translate(W / 2, y - 14); g.rotate(-0.07); const stamp = earned ? (demo ? "Demo sips" : "Paid in SOL") : "Better luck next sip"; g.font = `400 44px ${fat}`; const sw = g.measureText(stamp).width + 56;
  g.strokeStyle = earned ? SODA : "#8d79b5"; g.lineWidth = 5; g.beginPath(); g.roundRect(-sw / 2, -42, sw, 80, 40); g.stroke(); text(stamp, 0, 14, `400 44px ${fat}`, earned ? SODA : "#8d79b5", "center"); g.restore();
  text("Free refills every round", W / 2, H - 46, `550 25px ${body}`, SOFT, "center");
  return c;
}

export function ReceiptDialog({ receipt: r }: { receipt: Receipt }) {
  const dlg = useRef<HTMLDialogElement>(null), canvas = useRef<HTMLCanvasElement>(null), demo = useStore((s) => !!s.config?.demo), wallet = r.positions[0].wallet;
  const [ready, setReady] = useState(false), [note, setNote] = useState(""), sum = totals(r), close = () => dlg.current?.close();
  useEffect(() => { dlg.current?.showModal(); }, []);
  useEffect(() => {
    let dead = false;
    draw(r, wallet, demo).then((c) => { const el = canvas.current; if (dead || !el) return; el.width = c.width; el.height = c.height; el.getContext("2d")!.drawImage(c, 0, 0); setReady(true); }, () => { if (!dead) setNote("The receipt couldn't be printed. Close it and try again."); });
    return () => { dead = true; };
  }, [r, demo]);
  const blob = () => new Promise<Blob>((ok, no) => canvas.current!.toBlob((b) => (b ? ok(b) : no(new Error("no image"))), "image/png"));
  const download = async () => { const url = URL.createObjectURL(await blob()), a = document.createElement("a"); a.href = url; a.download = `slurp-receipt-${r.roundId}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); };
  const copy = async () => { try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob() })]); setNote("Receipt copied. Paste it anywhere."); } catch { setNote("This browser can't copy images. Download it instead."); } };
  const n = r.positions.length, post = `${n} ${n === 1 ? "trade" : "trades"} on ${NAME}. Earned ${money(sum.usd)}${demo ? " (simulated, demo mode)" : sum.usd > 0 ? " in SOL" : ""}. Owe $0.`;
  return (
    <dialog ref={dlg} className="receipt" onClose={() => set({ receipt: null })} onClick={(e) => { if (e.target === dlg.current) close(); }} aria-labelledby="rc">
      <div className="dlg"><div className="dlg-h"><h2 id="rc">Your receipt</h2><button className="btn small" onClick={close}>Close</button></div>
        <div className="printer"><canvas ref={canvas} className={ready ? "out" : ""} role="img" aria-label={`Receipt for ${short(wallet)}. ${post}`} /></div>
        <div className="row"><button className="btn primary" disabled={!ready} onClick={download}>Download</button><button className="btn" disabled={!ready} onClick={copy}>Copy image</button><a className="btn" target="_blank" rel="noreferrer" href={`https://x.com/intent/post?text=${encodeURIComponent(post)}`}>Post on X</a></div>
        {note && <p className="fine" role="status">{note}</p>}</div>
    </dialog>
  );
}
