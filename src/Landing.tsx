import { useEffect, useRef, useState } from "react";
import { MARKETS } from "../shared/markets.ts";
import { round$, price, sol, usd, useStore, who } from "./store.ts";
import { Avatar, Glyph, Link, Pleats, Spark, Ticker, useRound } from "./ui.tsx";

function Paper() {
  const ref = useRef<HTMLCanvasElement>(null), [flat, setFlat] = useState(false);
  useEffect(() => {
    let stop: (() => void) | null = null, dead = false;
    Promise.all([import("./paperScene.ts"), document.fonts.load("700 92px 'Schibsted Grotesk Variable'")]).then(([m]) => { if (dead || !ref.current) return; stop = m.startPaperScene(ref.current); if (!stop) setFlat(true); }, () => setFlat(true));
    return () => { dead = true; stop?.(); };
  }, []);
  return flat ? <div className="hero-flat" /> : <canvas ref={ref} className="hero-canvas" aria-hidden="true" />;
}

function Payoff() {
  const cap = useStore((s) => s.pool?.capUsd ?? 0) || 500;
  const [move, setMove] = useState(0.6), [lev, setLev] = useState(50);
  const margin = 1000, paper = Math.max(-margin, (margin * lev * move) / 100), paid = Math.min(cap, Math.max(0, paper));
  const W = 560, H = 300, X = (m: number) => ((m + 2) / 4) * W, top = Math.max(cap * 1.7, 200), Y = (v: number) => H - 46 - (v / top) * (H - 90);
  const capAt = Math.min(2, (cap / (margin * lev)) * 100);
  const peak = Math.min(cap, (margin * lev * capAt) / 100); // low leverage never reaches the cap on this plot
  const capped = paper >= cap;
  return (
    <div className="payoff">
      <div className="payoff-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="What you are paid at each price move: nothing below zero, rising with profit, flat at the cap">
          <rect x="0" y="0" width={W / 2} height={Y(0)} fill="#f1f5f3" />
          <line x1="0" x2={W} y1={Y(cap)} y2={Y(cap)} stroke="#4fc397" strokeDasharray="4 5" /><text x="10" y={Y(cap) - 9} className="plot-t">Profit cap {round$(cap)}</text>
          <path d={`M${X(0)} ${Y(0)}L${X(capAt)} ${Y(peak)}H${W}V${Y(0)}Z`} fill="#86e3be" opacity=".4" />
          <path d={`M0 ${Y(0)}H${X(0)}L${X(capAt)} ${Y(peak)}H${W}`} fill="none" stroke="#0f674b" strokeWidth="3.5" strokeLinejoin="round" />
          <text x="10" y={Y(0) + 26} className="plot-t">Price falls</text><text x={W - 10} y={Y(0) + 26} textAnchor="end" className="plot-t">Price rises</text>
          <line x1={X(move)} x2={X(move)} y1={Y(paid)} y2={Y(0)} stroke="#12241d" strokeDasharray="2 4" /><circle cx={X(move)} cy={Y(paid)} r="9" fill="#12241d" stroke="#fff" strokeWidth="3" />
        </svg>
        <input type="range" min={-2} max={2} step={0.02} value={move} onChange={(e) => setMove(+e.target.value)} aria-label="Price move in percent" />
      </div>
      <div className="payoff-read">
        <p className="fine">A $1,000 paper long, price moves <b className="num">{move >= 0 ? "+" : ""}{move.toFixed(2)}%</b></p>
        <div className="seg">{[10, 25, 50, 100].map((l) => <button key={l} aria-pressed={l === lev} onClick={() => setLev(l)}>{l}x</button>)}</div>
        <dl><div><dt>On paper</dt><dd className={`num ${paper < 0 ? "down" : ""}`}>{usd(paper)}</dd></div><div className="big"><dt>Paid to your wallet</dt><dd className="num">{usd(paid)}</dd></div></dl>
        <p className="fine">{paper < 0 ? "You lost paper. Your wallet didn't notice." : capped ? "You touched the cap, so the trade closed itself and paid you." : "Close any time to be paid, or let it run to the cap."}</p>
      </div>
    </div>
  );
}

export function Landing() {
  const { pool, wins, quotes, config } = useStore((s) => s), round = useRound();
  const tiers = config?.tiers ?? [];
  return (
    <main className="landing">
      <section className="hero">
        <Paper />
        <div className="hero-copy">
          <h1>Trade on paper.<br />Get paid in SOL.</h1>
          <p>Hold the coin and get fresh paper money every {config ? config.roundMs / 60000 : 10} minutes. Trade crypto and stocks with it. Lose, and nothing happens. Close in profit, and you earn it in SOL.</p>
          <div className="row"><Link to="/trade" className="btn primary lg">Start trading</Link><Link to="/how" className="btn quiet lg">See the rules</Link></div>
        </div>
      </section>
        <dl className="hero-stats">
          <div><dt>In the prize pool</dt><dd className="num">{pool ? <Ticker value={pool.availableUsd} format={(n) => round$(n)} /> : "$–"}</dd></div>
          <div><dt>Most one wallet can earn now</dt><dd className="num">{pool ? round$(pool.capUsd) : "$–"}</dd></div>
          <div><dt>Next paper refill</dt><dd className="num">{round.text}</dd></div>
          <div><dt>Paid to traders</dt><dd className="num">{pool ? `${sol(pool.paidLamports, 1)} SOL` : "–"}</dd></div>
        </dl>

      {wins.length > 3 && <section className="tape" aria-label="Recent payouts"><div>{[...wins.slice(0, 14), ...wins.slice(0, 14)].map((w, i) => <span key={i} aria-hidden={i >= 14}><Avatar wallet={w.wallet} pfp={w.pfp} size={22} /><b>{who(w)}</b> {w.side} {w.market} {w.leverage}x <em className="num">+{usd(w.usd)}</em></span>)}</div></section>}

      <section className="band split"><div><h2>Only the upside is real</h2><p>Drag the price and watch both numbers. Paper losses stop at paper. Paper profits turn into SOL until you reach the cap, which moves with the size of the pool.</p></div><Payoff /></section>

      <section className="band round-band">
        <div className="round-head"><h2>Every round is a clean sheet</h2><p className="num round-clock">{round.text}</p></div>
        <Pleats left={round.left} labels />
        <ol className="beats"><li><b>Refill</b><span>We check who holds the coin and reset everyone's paper to full.</span></li><li><b>Trade</b><span>Open and close as often as you like. Every profitable close pays out.</span></li><li><b>Auto-close</b><span>When the strip runs out, open trades close at the live price and profits are paid.</span></li></ol>
      </section>

      <section className="band">
        <h2>Hold more, trade bigger</h2>
        <p className="lead">Everyone's paper is reset to full at each refill. What you hold at that moment sets your note.</p>
        <div className="notes">{tiers.map((t, i) => <div className={`bill b${i}`} key={t.minPct}><span>{t.label}</span><b className="num">{usd(t.paper, 0)}</b><small>Hold {t.minPct}% of supply</small></div>)}</div>
      </section>

      <section className="band">
        <h2>Crypto and stocks, any hour</h2>
        <p className="lead">{MARKETS.length} markets with live prices, from Bitcoin to gold. Long or short, up to {MARKETS[0].maxLeverage}x on all of them.</p>
        <div className="board">{MARKETS.slice(0, 24).map((m) => { const q = quotes[m.id], c = q ? (q.price / q.prevDay - 1) * 100 : 0; return <Link to={`/trade/${m.id}`} key={m.id}><Glyph m={m} /><span><b>{m.symbol}</b><small>{m.name}</small></span><Spark id={m.id} now={q?.price} /><span className="num r"><b>{q ? price(q.price) : "–"}</b><small className={c >= 0 ? "up" : "down"}>{c >= 0 ? "+" : ""}{c.toFixed(2)}%</small></span></Link>; })}</div>
        <Link to="/trade" className="btn lg all-markets">See all {MARKETS.length} markets</Link>
      </section>

      <section className="closing"><div><h2>The pool is meant to be emptied</h2>
        <p>Every trade of the coin on pump.fun pays a creator fee. We collect it every {config ? config.claimEveryMs / 1000 : 10} seconds and put it straight into the pool: {pool ? sol(pool.claimedLamports, 1) : "–"} SOL so far. There's no house to beat, only fees to earn.</p>
        <Link to="/trade" className="btn light lg">Start trading</Link></div></section>
    </main>
  );
}
