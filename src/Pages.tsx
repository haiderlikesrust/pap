import { useState } from "react";
import { BADGES } from "../shared/badges.ts";
import { PFPS, type LeaderRow, type PoolActivity, type Profile } from "../shared/types.ts";
import { round$, ago, api, serverNow, short, sol, toast, usd, useStore } from "./store.ts";
import { History } from "./Trade.tsx";
import { Avatar, Link, Liquid, Straw, Ticker, Tx, Who, pfpUrl, useLoad, useRound } from "./ui.tsx";

export function Leaderboard() {
  const [range, setRange] = useState("24h"), me = useStore((s) => s.me);
  const { data, error } = useLoad(() => api<LeaderRow[]>(`/leaderboard?range=${range}`), [range], 10_000);
  return (
    <main className="page">
      <header className="page-head"><div><h1>Leaderboard</h1><p>Ranked by SOL actually earned.</p></div><div className="seg">{[["24h", "Today"], ["7d", "7 days"], ["all", "All time"]].map(([k, n]) => <button key={k} aria-pressed={range === k} onClick={() => setRange(k)}>{n}</button>)}</div></header>
      {data && data.length > 0 && <div className="podium">{data.slice(0, 3).map((r, i) => <Link to={`/u/${r.wallet}`} key={r.wallet} className={`pod p${i + 1}`}><Liquid level={[0.62, 0.46, 0.34][i]} /><span className="num">{i + 1}</span><Avatar wallet={r.wallet} pfp={r.pfp} size={i ? 76 : 104} /><b>{r.name ?? short(r.wallet)}</b><em className="num">{usd(r.usd)}</em><small className="num">{sol(r.lamports)} SOL</small></Link>)}</div>}
      <section className="card">{error && !data ? <p className="empty">{error}</p> : !data ? <p className="empty">Loading</p> : !data.length ? <p className="empty"><img src="/art/empty.webp" alt="" width="150" height="150" />Nobody has earned in this period yet. <Link to="/trade">Be the first</Link></p> :
        <table className="tbl"><thead><tr><th>#</th><th>Trader</th><th className="r">Earned</th><th className="r">SOL</th><th className="r">Paid trades</th><th className="r">Best trade</th></tr></thead><tbody>{data.map((r, i) => <tr key={r.wallet} className={me?.wallet === r.wallet ? "mine" : ""}><td className="num">{i + 1}</td><td><Who wallet={r.wallet} name={r.name} pfp={r.pfp} /></td><td className="num r" data-l="Earned"><b>{usd(r.usd)}</b></td><td className="num r" data-l="SOL">{sol(r.lamports)}</td><td className="num r" data-l="Paid trades">{r.wins} of {r.trades}</td><td className="num r" data-l="Best trade">{usd(r.best)}</td></tr>)}</tbody></table>}</section>
    </main>
  );
}

function Curve({ points }: { points: { t: number; usd: number }[] }) {
  if (points.length < 2) return <p className="empty">The earnings curve appears after two paid trades.</p>;
  const W = 720, H = 200, t0 = points[0].t, t1 = Math.max(serverNow(), points[points.length - 1].t), max = points[points.length - 1].usd;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W, y = (v: number) => H - 8 - (v / max) * (H - 30);
  let d = `M0 ${y(points[0].usd)}`; for (const p of points.slice(1)) d += `H${x(p.t).toFixed(1)}V${y(p.usd).toFixed(1)}`; d += `H${W}`;
  return <svg className="curve" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Total earnings, now ${usd(max)}`}><path d={`${d}V${H}H0Z`} fill="#ff7a12" opacity=".9" /><path d={d} fill="none" stroke="var(--ink)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" /></svg>;
}

export function ProfilePage({ wallet }: { wallet: string }) {
  const me = useStore((s) => s.me), mine = me?.wallet === wallet, [n, bump] = useState(0), [edit, setEdit] = useState<string | null>(null), [pick, setPick] = useState(false);
  const { data: p, error } = useLoad(() => api<Profile>(`/profile/${wallet}`), [wallet, n], 8000);
  if (error && !p) return <main className="page"><p className="empty">{error}</p></main>;
  if (!p) return <main className="page"><p className="empty">Loading</p></main>;
  const save = async () => { try { await api("/profile", { name: edit }); setEdit(null); bump(n + 1); toast("Name saved."); } catch (e) { toast((e as Error).message, "bad"); } };
  const choose = async (pfp: number) => { try { await api("/profile", { pfp }); setPick(false); bump(n + 1); toast("Picture saved."); } catch (e) { toast((e as Error).message, "bad"); } };
  const face = mine ? me.pfp : p.pfp;
  return (
    <main className="page">
      <header className="profile-head">{mine ? <button className="face" aria-expanded={pick} aria-label="Change picture" onClick={() => setPick(!pick)}><Avatar wallet={wallet} pfp={face} size={112} /><span>Change</span></button> : <Avatar wallet={wallet} pfp={face} size={112} />}<div>
        {edit !== null ? <form className="name-form" onSubmit={(e) => { e.preventDefault(); void save(); }}><input autoFocus aria-label="Display name" maxLength={20} value={edit} onChange={(e) => setEdit(e.target.value)} /><button className="btn small primary">Save name</button><button type="button" className="btn small" onClick={() => setEdit(null)}>Cancel</button></form>
          : <h1>{p.name ?? short(wallet)} {mine && <button className="btn small" onClick={() => setEdit(p.name ?? "")}>{p.name ? "Change name" : "Add a name"}</button>}</h1>}
        <p className="muted"><button className="linkish" onClick={() => navigator.clipboard.writeText(wallet).then(() => toast("Address copied."))}>{short(wallet)}</button> · {p.joinedAt ? `Playing since ${new Date(p.joinedAt).toLocaleDateString("en-US", { month: "long", day: "numeric" })}` : "Hasn't played yet"}</p></div>
        <div className={`mini-cup ${p.tier ? "" : "none"}`}><Liquid level={p.tier ? 0.55 : 0} /><span>{p.tier ? `${p.tier.label} cup` : "No cup yet"}</span><b className="num">{usd(p.tier?.paper ?? 0, 0)}</b><small className="num">Holds {p.pct.toFixed(2)}% of supply</small></div></header>
      {mine && pick && <section className="card pad faces"><h2>Pick a picture</h2><div>{Array.from({ length: PFPS }, (_, i) => <button key={i} aria-label={`Picture ${i + 1}`} aria-pressed={pfpUrl(wallet, face) === pfpUrl(wallet, i)} onClick={() => void choose(i)}><img src={pfpUrl(wallet, i)} alt="" width="96" height="96" /></button>)}</div></section>}
      <dl className="stats"><div><dt>Earned</dt><dd className="num">{usd(p.usd)}</dd><small className="num">{sol(p.lamports)} SOL</small></div><div><dt>All-time rank</dt><dd className="num">{p.rank ? `#${p.rank}` : "–"}</dd></div><div><dt>Paid trades</dt><dd className="num">{p.trades ? `${Math.round((p.wins / p.trades) * 100)}%` : "–"}</dd><small className="num">{p.wins} of {p.trades}</small></div><div><dt>Best trade</dt><dd className="num">{usd(p.best)}</dd></div><div><dt>Paper volume</dt><dd className="num">{usd(p.volume, 0)}</dd></div></dl>
      <section className="card pad badges"><h2>Badges <small className="num">{Object.keys(p.badges).length} of {BADGES.length}</small></h2><ul>{BADGES.map((b) => { const at = p.badges[b.id]; return <li key={b.id} className={at ? "" : "locked"}><img src={`/badges/${b.id}.webp`} alt="" width="84" height="84" loading="lazy" /><b>{b.name}</b><small>{at ? `Earned ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : b.how}</small></li>; })}</ul></section>
      <section className="card pad"><h2>Earnings over time</h2><Curve points={p.curve} /></section>
      <section className="card"><h2 className="card-h">Trades</h2><History rows={p.history} name={p.name} pfp={p.pfp} /></section>
    </main>
  );
}

function Flow({ rows }: { rows: PoolActivity["flow"] }) {
  const [at, setAt] = useState<number | null>(null), W = 960, H = 230, mid = H / 2, bw = W / rows.length, max = Math.max(1, ...rows.map((r) => Math.max(r.in, r.out)));
  const h = (v: number) => (v / max) * (mid - 14), r = at === null ? null : rows[at];
  const time = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return (
    <section className="card pad flow-card"><div className="flow-h"><h2>Money in, money out</h2><p className="num">{r ? <>{time(r.t)}: <b className="up">+{sol(r.in, 2)}</b> in, <b className="out">{sol(r.out, 2)}</b> out</> : <><i className="k in" />Fees claimed <i className="k ot" />Paid to traders, SOL per round</>}</p></div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Fees claimed and earnings paid in each of the last 24 rounds" onPointerLeave={() => setAt(null)}>
        <line x1="0" x2={W} y1={mid} y2={mid} stroke="var(--field)" />
        {rows.map((x, i) => <g key={x.t} onPointerEnter={() => setAt(i)} opacity={at === null || at === i ? 1 : 0.45}><rect x={i * bw} width={bw} height={H} fill="transparent" /><rect x={i * bw + 4} width={bw - 8} y={mid - 2 - h(x.in)} height={h(x.in)} rx="3" fill="#ff7a12" /><rect x={i * bw + 4} width={bw - 8} y={mid + 2} height={h(x.out)} rx="3" fill="var(--flow-out)" /></g>)}
      </svg><div className="flow-x num"><span>{time(rows[0].t)}</span><span>Now</span></div></section>
  );
}

export function PoolPage() {
  const pool = useStore((s) => s.pool), config = useStore((s) => s.config);
  const { data, error } = useLoad(() => api<PoolActivity>("/pool"), [], 5000);
  return (
    <main className="page">
      <header className="page-head"><div><h1>Prize pool</h1><p>Creator fees in, earnings out. {config?.demo ? "This is demo mode, so both sides are simulated." : "Every line links to its transaction."}</p></div></header>
      <dl className="stats lead-stat"><div><Liquid level={0.5} /><dt>Available now</dt><dd className="num"><Ticker value={pool?.availableUsd ?? 0} format={(n) => round$(n)} /></dd><small className="num">{sol(pool?.availableLamports ?? 0, 2)} SOL</small></div><div><dt>Cap per wallet, per round</dt><dd className="num">{round$(pool?.capUsd ?? 0)}</dd><small>{config?.capPct}% of the pool</small></div><div><dt>Fees claimed</dt><dd className="num">{sol(pool?.claimedLamports ?? 0, 2)}</dd><small>SOL, {pool?.lastClaimAt ? `last ${ago(pool.lastClaimAt)}` : "none yet"}</small></div><div><dt>Paid to traders</dt><dd className="num">{sol(pool?.paidLamports ?? 0, 2)}</dd><small>SOL</small></div></dl>
      {config?.devWallet && <p className="muted addr">Pool wallet: <a href={`https://solscan.io/account/${config.devWallet}`} target="_blank" rel="noreferrer">{config.devWallet}</a></p>}
      {data && <Flow rows={data.flow} />}
      <div className="cols"><section className="card"><h2 className="card-h">Payouts</h2>{data?.payouts.length ? <table className="tbl"><tbody>{data.payouts.map((x) => <tr key={x.id}><td><Who wallet={x.wallet} name={x.name} pfp={x.pfp} /></td><td className="num r" data-l="Earned"><b>{usd(x.usd)}</b></td><td className="r" data-l="Status">{x.status === "paid" ? <Tx sig={x.signature}>Paid</Tx> : "Sending"}</td><td className="r muted" data-l="When">{ago(x.at)}</td></tr>)}</tbody></table> : <p className="empty">{data ? "No payouts yet." : error ?? "Loading"}</p>}</section>
        <section className="card"><h2 className="card-h">Fee claims</h2>{data?.claims.length ? <table className="tbl"><tbody>{data.claims.map((x) => <tr key={x.id}><td className="num up">+{sol(x.lamports, 4)} SOL</td><td className="r"><Tx sig={x.signature}>{x.signature.startsWith("demo-") ? "Simulated" : "View"}</Tx></td><td className="r muted" data-l="When">{ago(x.at)}</td></tr>)}</tbody></table> : <p className="empty">{data ? "No claims yet." : error ?? "Loading"}</p>}</section></div>
    </main>
  );
}

export function How() {
  const c = useStore((s) => s.config), pool = useStore((s) => s.pool), round = useRound();
  if (!c) return <main className="page" />;
  const mins = c.roundMs / 60000, low = c.tiers[c.tiers.length - 1];
  const steps: [string, string][] = [
    ["Hold the coin", `At least ${low.minPct}% of supply gets you in. More gets you a bigger cup.`],
    ["Get paper money", `Every ${mins} minutes we look at who holds what and fill everyone's paper back up. If you buy mid-round, yours arrives at the next refill.`],
    ["Go long or short", `${c.markets.length} markets across crypto, stocks, indices and commodities, up to ${c.markets[0].maxLeverage}x, with up to ${c.maxPositions} trades open at once.`],
    ["Earn SOL", "Close in profit and the same dollar amount is sent to your wallet in SOL. Close at a loss and only paper is gone."],
  ];
  const faq: [string, string][] = [
    ["Can I lose real money by trading?", "No. Trades only use paper money, and signing in can't move your funds. The coin you hold is a real asset, though, and its price can go down."],
    ["What is the profit cap?", `One wallet can earn up to ${c.capPct}% of the prize pool per round, across all its trades. With $10,000 in the pool that's ${usd(100 * c.capPct, 0)}. The cap moves as fees come in and earnings go out.`],
    ["What happens when I touch the cap?", "Your trades close by themselves and you're paid. You can trade again after the next refill."],
    ["What if I'm still in a trade when the round ends?", "It closes at the latest price. If it's in profit, you're paid."],
    ["Why didn't I get the exact price I saw?", "Orders fill at the next price after about 1.5 seconds. That stops bots from trading on prices they saw somewhere else first."],
    ["Can I sell the coin during a round?", "If you drop below your tier before a trade closes, that trade pays nothing."],
    ["Can I go long and short on the same market?", "Not at the same time. Since losing is free, that would be a guaranteed profit."],
    ["What if everyone earns at once?", "If profits that close together add up to more than the pool holds, they're shared in proportion. We never promise SOL that isn't there."],
    ["Where do prices come from?", "Hyperliquid mark prices, including its stock perps, which trade around the clock. If a price feed stops, affected trades are voided instead of guessed."],
  ];
  return (
    <main className="page how">
      <header className="page-head"><div><h1>How it works</h1><p>Paper goes in. If you're right, SOL comes out.</p></div></header>
      <ol className="steps">{steps.map(([t, d], i) => <li key={t}><img src={`/art/step-${i + 1}.webp`} alt="" width="400" height="400" /><h2>{t}</h2><p>{d}</p></li>)}</ol>
      <section className="how-round"><div className="round-head"><h2>This round</h2><p className="num round-clock">{round.text}</p></div><Straw left={round.left} big /><p className="muted">The stripes are the time left. When the straw is empty, trades close and paper refills.</p></section>
      <section className="how-tiers"><h2>What you hold, what you get</h2><table className="tbl"><thead><tr><th>Cup</th><th>Hold at least</th><th className="r">Paper every {mins} minutes</th></tr></thead><tbody>{c.tiers.map((t) => <tr key={t.minPct}><td><b>{t.label}</b></td><td className="num" data-l="Hold at least">{t.minPct}% of supply</td><td className="num r" data-l="Paper"><b>{usd(t.paper, 0)}</b></td></tr>)}</tbody></table></section>
      <section className="flow"><h2>Where the SOL comes from</h2><p>Trading the coin on pump.fun creates creator fees. We claim them every {c.claimEveryMs / 1000} seconds into the pool wallet, and traders are paid from it. Right now it holds <b className="num">{round$(pool?.availableUsd ?? 0)}</b>, so the most one wallet can earn this round is <b className="num">{round$(pool?.capUsd ?? 0)}</b>. <Link to="/pool">Follow the money</Link></p></section>
      <section className="faq"><h2>Questions</h2>{faq.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</section>
    </main>
  );
}
