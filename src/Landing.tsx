import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import { NAME } from "../shared/brand.ts";
import { MARKETS } from "../shared/markets.ts";
import { LiveBar } from "./Bar.tsx";
import { get, round$, price, serverNow, signed, sol, usd, useStore, who } from "./store.ts";
import { startSoda } from "./soda.ts";
import { Avatar, Cup, Glass, Glyph, Link, Straw, Ticker, useRound } from "./ui.tsx";

/** The hero drains with the round and is poured full again at each refill. */
function Soda() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => startSoda(ref.current!, ref.current!.parentElement!, () => { const r = get().round; return r ? Math.max(0, Math.min(1, (r.end - serverNow()) / (r.end - r.start))) : 1; }) ?? undefined, []);
  return <canvas ref={ref} className="hero-canvas" aria-hidden="true" />;
}

/** The whole deal in one toy: drag the price and the glass fills with real money or spills paper. */
function Upside() {
  const cap = useStore((s) => s.pool?.capUsd ?? 0) || 500;
  const [move, setMove] = useState(0.6), [lev, setLev] = useState(50);
  const margin = 1000, paper = Math.max(-margin, (margin * lev * move) / 100), paid = Math.min(cap, Math.max(0, paper)), full = paper >= cap, out = paper <= -margin;
  const say = out ? "Liquidated. The paper is gone and that's all of it." : paper < 0 ? "You spilled some paper. Your wallet didn't notice." : full ? "Full to the brim, so it closed itself and paid you." : paper > 0 ? "Close any time to be paid, or let it fill to the cap." : "Nothing poured yet. Drag the price.";
  return (
    <section className="band upside">
      <div className="up-copy">
        <h2>Only the upside is real</h2>
        <p className="lead">Here's a $1,000 paper long. Drag the price: up fills the glass with SOL, down only spills paper.</p>
        <label className="up-drag"><span>Price moves <b className="num">{move >= 0 ? "+" : ""}{move.toFixed(2)}%</b></span><input type="range" min={-2} max={2} step={0.02} value={move} onChange={(e) => setMove(+e.target.value)} aria-label="Price move in percent" /></label>
        <div className="seg" role="group" aria-label="Leverage">{[10, 25, 50, 100].map((l) => <button key={l} aria-pressed={l === lev} onClick={() => setLev(l)}>{l}x</button>)}</div>
      </div>
      <div className="up-glass"><Glass art fill={paid / cap} lost={paper < 0 ? -paper / margin : 0} /><span className="num">{paper < 0 ? `${Math.round((-paper / margin) * 100)}% spilled` : `${Math.floor((paid / cap) * 100)}% full`}</span></div>
      <div className="slip"><div>
        <b className="slip-h">{NAME}</b>
        <dl className="num">
          <div><dt>Paper in</dt><dd>{usd(margin, 0)}</dd></div><div><dt>Leverage</dt><dd>{lev}x</dd></div>
          <div><dt>On paper</dt><dd className={paper < 0 ? "down" : ""}>{signed(paper)}</dd></div><div><dt>Profit cap now</dt><dd>{round$(cap)}</dd></div>
          <div className="cut"><dt>You owe</dt><dd>$0.00</dd></div>
          <div className="total"><dt>Paid to you</dt><dd>{usd(paid)}</dd></div>
        </dl>
        <p aria-live="polite">{say}</p>
      </div></div>
    </section>
  );
}

/** Markets as bubbles in the soda. The bigger today's move, the bigger the bubble. */
function Fizz() {
  const quotes = useStore((s) => s.quotes), sizes = useRef(new Map<string, number>());
  const change = (id: string) => { const q = quotes[id]; return q ? (q.price / q.prevDay - 1) * 100 : 0; };
  // Sized once, so bubbles don't jostle on every tick.
  const size = (id: string) => { const hit = sizes.current.get(id); if (hit) return hit; const n = Math.round(92 + 62 * Math.min(1, Math.abs(change(id)) / 9)); if (quotes[id]) sizes.current.set(id, n); return n; };
  return <div className="bubbles">{MARKETS.slice(0, 30).map((m, i) => { const c = change(m.id), d = size(m.id); return (
    <Link to={`/trade/${m.id}`} key={m.id} title={quotes[m.id] ? `${m.name}, ${price(quotes[m.id].price)}` : m.name} style={{ "--d": d, "--t": `${-((i * 37) % 50) / 10}s`, "--y": `${((i * 53) % 34) - 17}px` } as React.CSSProperties}><Glyph m={m} size={Math.round(d * 0.34)} /><b>{m.symbol}</b><small className={`num ${c >= 0 ? "up" : "down"}`}>{c >= 0 ? "+" : ""}{c.toFixed(1)}%</small></Link>); })}</div>;
}

export function Landing() {
  const { pool, wins, quotes, config } = useStore((s) => s), round = useRound();
  const tiers = config?.tiers ?? [], mins = config ? config.roundMs / 60000 : 10;
  return (
    <main className="landing">
      <section className="hero">
        <Soda />
        <p className="hero-mark num" aria-hidden="true">{round.refilling ? "Pouring" : <>Refill in <b>{round.text}</b></>}</p>
        <div className="hero-copy">
          <h1>Trade paper.<br />Slurp SOL.</h1>
          <p>Hold the coin and your cup fills with paper money every {mins} minutes. Trade crypto and stocks with it. Lose, and only paper is gone. Close in profit, and you earn it in SOL.</p>
          <div className="row"><Link to="/trade" className="btn primary lg">Start trading</Link><Link to="/how" className="btn quiet lg">See the rules</Link></div>
        </div>
      </section>
      <dl className="hero-stats">
        <div><dt>In the prize pool</dt><dd className="num">{pool ? <Ticker value={pool.availableUsd} format={(n) => round$(n)} /> : "$–"}</dd></div>
        <div><dt>Most one wallet can earn now</dt><dd className="num">{pool ? round$(pool.capUsd) : "$–"}</dd></div>
        <div><dt>Next paper refill</dt><dd className="num">{round.text}</dd></div>
        <div><dt>Paid to traders</dt><dd className="num">{pool ? `${sol(pool.paidLamports, 1)} SOL` : "–"}</dd></div>
      </dl>

      {wins.length > 3 && <section className="tape" aria-label="Recent payouts"><div>{[...wins.slice(0, 14), ...wins.slice(0, 14)].map((w, i) => <span key={i} aria-hidden={i >= 14}><Avatar wallet={w.wallet} pfp={w.pfp} size={24} /><b>{who(w)}</b> {w.side} {w.market} {w.leverage}x <em className="num">+{usd(w.usd)}</em></span>)}</div></section>}

      <Upside />

      <section className="cups-band"><div>
        <div><h2>Pick your cup size</h2>
        <p className="lead">Every refill tops your cup right up. The size depends on how much of the coin you hold at that moment.</p>{config?.mint && <a className="btn primary lg get-coin" href={`https://pump.fun/coin/${config.mint}`} target="_blank" rel="noreferrer">Get the coin</a>}</div>
        <div className="cups">{[...tiers].reverse().map((t, i) => <div key={t.minPct} className={`c${i}`}><Cup>{usd(t.paper, 0)}</Cup><b>{t.label}</b><small>Hold {t.minPct}% <span>of supply</span></small></div>)}</div>
      </div></section>

      <section className="band round-band">
        <div className="round-head"><h2>Free refills, every {mins} minutes</h2><p className="num round-clock">{round.text}</p></div>
        <Straw left={round.left} big />
        <ol className="beats"><li><b>Refill</b><span>We check who holds the coin and fill everyone's paper back up.</span></li><li><b>Trade</b><span>Open and close as often as you like. Every profitable close pays out.</span></li><li><b>Auto-close</b><span>When the straw runs dry, open trades close at the live price and profits are paid.</span></li></ol>
      </section>

      <div className="band"><LiveBar title="Who's sipping right now" /></div>

      <section className="fizz">
        <svg className="fizz-top" viewBox="0 0 1200 24" preserveAspectRatio="none" aria-hidden="true"><path d="M0 12Q75-6 150 12T300 12T450 12T600 12T750 12T900 12T1050 12T1200 12V24H0Z" /></svg>
        <div className="fizz-head"><h2>{MARKETS.length} flavors, open all night</h2><p>Crypto, stocks, gold and oil at live prices, up to {MARKETS[0].maxLeverage}x. The bigger the bubble, the bigger today's move.</p></div>
        <Fizz />
        <Link to="/trade" className="btn primary lg">See all {MARKETS.length} markets</Link>
      </section>

      <section className="closing"><div><h2>The coin keeps the glass full</h2>
        <p>When someone trades the coin on pump.fun, it pays a creator fee. We collect it every {config ? config.claimEveryMs / 1000 : 10} seconds and pour it into the prize pool: {pool ? sol(pool.claimedLamports, 1) : "–"} SOL so far. Close a trade in profit and that's what pays you.</p>
        <Link to="/trade" className="btn light lg">Grab a straw</Link></div></section>
    </main>
  );
}
