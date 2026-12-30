import { useEffect, useMemo, useRef, useState } from "react";
import { MARKETS, MARKET_BY_ID, type Market } from "../shared/markets.ts";
import type { Position, Profile } from "../shared/types.ts";
import { Chart } from "./Chart.tsx";
import { ago, api, get, go, money, price, set, signed, toast, usd, useStore, type State } from "./store.ts";
import { Glyph, Link, Pleats, Spark, Ticker, Tx, Who, useLoad, useRound } from "./ui.tsx";

const NONE: Position[] = [];
export const pnl = (p: Position, px: number) => Math.max(-p.margin, p.margin * p.leverage * (px / p.entry - 1) * (p.side === "long" ? 1 : -1));
/** The cap covers all of a wallet's trades together, so each trade only has what the other winners leave. */
const roomFor = (s: State, id?: number) => { const me = s.me; return me ? Math.max(0, me.roomUsd - me.positions.reduce((sum, p) => sum + (p.id === id ? 0 : Math.max(0, pnl(p, s.quotes[p.market]?.price ?? p.entry))), 0)) : 0; };
export const REASON: Record<string, string> = { manual: "Closed", cap: "Hit the cap", liquidated: "Liquidated", round: "Round ended", void: "Voided" };

function Picker({ market }: { market: Market }) {
  const quotes = useStore((s) => s.quotes), [open, setOpen] = useState(false), [q, setQ] = useState(""), [kind, setKind] = useState("all"), box = useRef<HTMLDivElement>(null);
  const shut = () => { setOpen(false); box.current?.querySelector<HTMLElement>(".pick")?.focus(); };
  useEffect(() => {
    const f = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }, k = (e: KeyboardEvent) => { if (e.key === "Escape" && box.current?.contains(document.activeElement)) shut(); };
    addEventListener("pointerdown", f); addEventListener("keydown", k); return () => { removeEventListener("pointerdown", f); removeEventListener("keydown", k); };
  }, []);
  const x = quotes[market.id], ch = x ? (x.price / x.prevDay - 1) * 100 : 0;
  const prev = useRef<number | undefined>(undefined), way = useRef("");
  if (x && prev.current !== x.price) { way.current = prev.current === undefined ? "" : x.price > prev.current ? "t-up" : "t-down"; prev.current = x.price; }
  const dir = way.current, hasSpark = useStore((s) => !!s.sparks[market.id]);
  useEffect(() => { if (!hasSpark) void api<Record<string, number[]>>(`/sparks?market=${market.id}`).then((r) => set({ sparks: { ...get().sparks, ...r } }), () => {}); }, [market.id]);
  const list = MARKETS.filter((m) => (kind === "all" || (kind === "other" ? !["crypto", "stock"].includes(m.kind) : m.kind === kind)) && `${m.symbol} ${m.name}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="picker" ref={box}>
      <button className="pick" aria-expanded={open} aria-haspopup="listbox" onClick={() => { setOpen(!open); setQ(""); }}><Glyph m={market} size={36} /><span><b>{market.symbol}</b><small>{market.name}</small></span><svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5 6 6.5l5-5" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg></button>
      <div className="last"><b key={x?.price} className={`num tick ${dir}`}>{x ? price(x.price) : "–"}</b><small className={`num ${ch >= 0 ? "up" : "down"}`}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}% today</small></div>
      {hasSpark && <div className="day"><Spark id={market.id} now={x?.price} w={150} h={42} /><small>Last 24 hours</small></div>}
      {open && <div className="pop markets">
        <input autoFocus placeholder={`Search ${MARKETS.length} markets`} aria-label="Search markets" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) { go(`/trade/${list[0].id}`); shut(); } }} />
        <div className="seg">{[["all", "All"], ["crypto", "Crypto"], ["stock", "Stocks"], ["other", "Indices & more"]].map(([k, n]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{n}</button>)}</div>
        <div className="scroll" role="listbox">{list.map((m) => { const y = quotes[m.id], c = y ? (y.price / y.prevDay - 1) * 100 : 0; return <button role="option" aria-selected={m.id === market.id} key={m.id} onClick={() => { go(`/trade/${m.id}`); shut(); }}><Glyph m={m} /><span><b>{m.symbol}</b><small>{m.name}</small></span><Spark id={m.id} now={y?.price} w={60} h={24} /><span className="num r"><b>{y ? price(y.price) : "–"}</b><small className={c >= 0 ? "up" : "down"}>{c >= 0 ? "+" : ""}{c.toFixed(2)}%</small></span></button>; })}{!list.length && <p className="empty">No market matches "{q}".</p>}</div>
      </div>}
    </div>
  );
}

function Note({ connect }: { connect: () => void }) {
  const me = useStore((s) => s.me), config = useStore((s) => s.config), round = useRound();
  const min = config?.tiers[config.tiers.length - 1]?.minPct ?? 0.1;
  return (
    <section className="note" aria-label="Your paper money">
      <div className="note-top"><span>{me?.tier ? `${me.tier.label} note` : "Paper money"}</span><span className="num">{round.refilling ? "Refilling" : `Refills in ${round.text}`}</span></div>
      <div className="note-amt num"><Ticker value={me?.balance ?? 0} format={(n) => usd(n)} /></div>
      <div className="note-sub">{!me ? <button className="linkish" onClick={connect}>Connect a wallet to get yours</button> : me.tier ? `of ${usd(me.allotment, 0)} for this round, holding ${me.pct.toFixed(2)}%` : me.nextTier ? `${usd(me.nextTier.paper, 0)} arrives at the next refill` : `Hold at least ${min}% of supply to get paper money`}</div>
      <Pleats left={round.left} />
    </section>
  );
}

function Ticket({ market, connect }: { market: Market; connect: () => void }) {
  const me = useStore((s) => s.me), pool = useStore((s) => s.pool), px = useStore((s) => s.quotes[market.id]?.price), round = useRound();
  const [side, setSide] = useState<"long" | "short">("long"), [amount, setAmount] = useState("50"), [lev, setLev] = useState(Math.min(25, market.maxLeverage)), [busy, setBusy] = useState(false);
  const L = Math.min(lev, market.maxLeverage), margin = Number(amount) || 0, size = margin * L, d = side === "long" ? 1 : -1;
  const spare = useStore((s) => roomFor(s)), room = me?.tier ? spare : pool?.capUsd ?? 0, move = size ? (room / size) * 100 : 0;
  const submit = async () => {
    if (!me) return connect();
    setBusy(true);
    try { await api("/orders", { market: market.id, side, margin, leverage: L }); } catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
  };
  const why = !me ? null : !me.tier ? (me.nextTier ? "Your paper arrives at the next refill" : "You need more of the coin to play") : me.maxed ? "You hit your cap. Back at the refill" : round.refilling ? "Refilling" : round.closing ? "Round is closing" : margin > me.balance ? "Not enough paper money" : margin < 1 ? "Enter an amount" : null;
  return (
    <section className="card ticket" aria-label="Place a trade">
      <div className="sides"><button className="long" aria-pressed={side === "long"} onClick={() => setSide("long")}>Long</button><button className="short" aria-pressed={side === "short"} onClick={() => setSide("short")}>Short</button></div>
      <label className="field"><span>Paper amount</span><div className="input"><i>$</i><input className="num" inputMode="decimal" value={amount} onChange={(e) => /^\d*\.?\d{0,2}$/.test(e.target.value) && setAmount(e.target.value)} /></div></label>
      <div className="quick">{[10, 25, 50, 100].map((p) => <button key={p} disabled={!me?.balance} onClick={() => setAmount(String(Math.floor((me?.balance ?? 0) * p) / 100))}>{p === 100 ? "All" : `${p}%`}</button>)}</div>
      <label className="field"><span>Leverage <b className="num">{L}x</b></span><input type="range" min={1} max={market.maxLeverage} value={L} onChange={(e) => setLev(+e.target.value)} /></label>
      <dl className="facts num">
        <div><dt>Position size</dt><dd>{usd(size, 0)}</dd></div>
        <div><dt>Most you can earn</dt><dd className="up">{usd(side === "short" ? Math.min(room, size) : room)}</dd></div>
        <div><dt>Hits the cap at</dt><dd>{px && size && move < 100 ? `${price(px * (1 + (d * move) / 100))} (${d > 0 ? "+" : "-"}${move.toFixed(2)}%)` : "–"}</dd></div>
        <div><dt>Liquidated at</dt><dd>{px ? price(px * (1 - d / L)) : "–"}</dd></div>
      </dl>
      <button className={`btn lg wide ${side}`} disabled={busy || !!why} onClick={submit}>{!me ? "Connect wallet" : why ?? `${side === "long" ? "Long" : "Short"} ${market.symbol}`}</button>
      <p className="fine">Fills at the next price after about 1.5 seconds.</p>
    </section>
  );
}

function OpenRow({ p }: { p: Position }) {
  const room = useStore((s) => roomFor(s, p.id));
  const px = useStore((s) => s.quotes[p.market]?.price) ?? p.entry, v = pnl(p, px), fill = Math.min(1, Math.abs(v) / (v >= 0 ? Math.max(room, 0.01) : p.margin));
  const close = () => api(`/positions/${p.id}/close`, {}).catch((e: Error) => toast(e.message, "bad"));
  return (
    <tr>
      <td><button className="linkish" onClick={() => go(`/trade/${p.market}`)}>{p.market}</button> <span className={p.side === "long" ? "up" : "down"}>{p.side} {p.leverage}x</span></td>
      <td className="num r" data-l="Paper in">{usd(p.margin)}</td><td className="num r" data-l="Entry">{price(p.entry)}</td><td className="num r" data-l="Now">{price(px)}</td>
      <td className="meter-cell" data-l="Profit to cap"><div className="meter-top num"><b className={v >= 0 ? "up" : "down"}>{signed(v)}</b><span>{v >= 0 ? `cap ${usd(room)}` : `out at ${usd(-p.margin, 0)}`}</span></div><div className={`meter ${v >= 0 ? "" : "neg"}`}><i style={{ transform: `scaleX(${fill})` }} /></div></td>
      <td className="r"><button className="btn small" disabled={p.closing} onClick={close}>{p.closing ? "Closing" : v > 0 ? "Take profit" : "Close"}</button></td>
    </tr>
  );
}

export function History({ rows, name, pfp }: { rows: Position[]; name: string | null; pfp: number | null }) {
  if (!rows.length) return <p className="empty">No closed trades yet.</p>;
  return <table className="tbl"><thead><tr><th>Trade</th><th className="r">Paper in</th><th className="r">Entry</th><th className="r">Exit</th><th className="r">On paper</th><th className="r">Paid</th><th>Result</th><th className="r">When</th><th /></tr></thead><tbody>{rows.map((p) => <tr key={p.id}>
    <td>{p.market} <span className={p.side === "long" ? "up" : "down"}>{p.side} {p.leverage}x</span></td><td className="num r" data-l="Paper in">{usd(p.margin)}</td><td className="num r" data-l="Entry">{price(p.entry)}</td><td className="num r" data-l="Exit">{p.exit ? price(p.exit) : "–"}</td>
    <td className={`num r ${(p.pnl ?? 0) >= 0 ? "up" : "down"}`} data-l="On paper">{signed(p.pnl ?? 0)}</td><td className="num r" data-l="Paid">{p.payoutUsd > 0 ? <Tx sig={p.signature}><b>{money(p.payoutUsd)}</b></Tx> : "–"}</td>
    <td data-l="Result" title={p.reason === "void" ? "Voided trades have no result. It happens when prices stop, the server restarts at the end of a round, or you drop below your tier before closing." : undefined}>{REASON[p.reason ?? ""] ?? "Closed"}{p.payoutStatus && p.payoutStatus !== "paid" ? ", sending" : ""}</td><td className="r" data-l="When">{ago(p.closedAt ?? 0)}</td><td className="r">{p.reason !== "void" && <button className="btn small" onClick={() => set({ card: { position: p, name, pfp } })}>Share</button>}</td></tr>)}</tbody></table>;
}

function Desk() {
  const me = useStore((s) => s.me), [tab, setTab] = useState<"open" | "past">("open"), n = me?.positions.length ?? 0;
  const past = useLoad(() => (me && tab === "past" ? api<Profile>(`/profile/${me.wallet}`) : Promise.resolve(null)), [me?.wallet, tab, n], 6000);
  return (
    <section className="card desk">
      <div className="tabs"><button aria-pressed={tab === "open"} onClick={() => setTab("open")}>Open trades{n ? ` (${n})` : ""}</button><button aria-pressed={tab === "past"} onClick={() => setTab("past")}>History</button></div>
      {tab === "past" ? me && !past.data ? <p className="empty">{past.error ?? "Loading"}</p> : <History rows={past.data?.history ?? []} name={me?.name ?? null} pfp={me?.pfp ?? null} /> : n || me?.orders.length ? <table className="tbl"><thead><tr><th>Trade</th><th className="r">Paper in</th><th className="r">Entry</th><th className="r">Now</th><th>Profit to cap</th><th /></tr></thead><tbody>
        {me!.orders.map((o) => <tr key={`o${o.id}`}><td>{o.market} <span className={o.side === "long" ? "up" : "down"}>{o.side} {o.leverage}x</span></td><td className="num r" data-l="Paper in">{usd(o.margin)}</td><td colSpan={4} className="muted">Filling at the next price</td></tr>)}
        {me!.positions.map((p) => <OpenRow key={p.id} p={p} />)}</tbody></table>
        : <p className="empty">Nothing open. Every trade closes on its own when the round ends.</p>}
    </section>
  );
}

function Wins() {
  const wins = useStore((s) => s.wins);
  return <section className="card wins"><h2>Latest payouts</h2>{wins.length ? <ul>{wins.slice(0, 8).map((w) => <li key={w.id}><Who wallet={w.wallet} name={w.name} pfp={w.pfp} /><span className="muted">{w.market} {w.leverage}x</span><b className="num up">{money(w.usd)}</b></li>)}</ul> : <p className="empty">The first payout of the day will show up here.</p>}<Link to="/pool" className="more">See the pool</Link></section>;
}

export function Trade({ id, connect }: { id: string; connect: () => void }) {
  const known = MARKET_BY_ID.get(id) ?? MARKETS.find((m) => m.id.toLowerCase() === id.toLowerCase());
  const market = known ?? MARKETS[0], me = useStore((s) => s.me), px = useStore((s) => s.quotes[market.id]?.price);
  const mine = useMemo(() => me?.positions.filter((p) => p.market === market.id) ?? NONE, [me?.positions, market.id]);
  const rooms = useStore((s) => mine.map((p) => Math.round(roomFor(s, p.id))).join());
  useEffect(() => { document.title = known && px ? `${price(px)} ${market.symbol} · Papermint` : "Papermint"; return () => { document.title = "Papermint"; }; }, [px, market.symbol, !known]);
  if (!known) return <main className="page"><h1>Market not found</h1><p>There's no market called "{id}". It may have been delisted.</p><p><Link to="/trade" className="btn primary">See all markets</Link></p></main>;
  return (
    <main className="trade">
      <div className="t-main"><section className="card t-chart"><Picker market={market} /><Chart market={market} positions={mine} rooms={rooms ? rooms.split(",").map(Number) : []} /></section><Desk /></div>
      <aside className="t-side"><Note connect={connect} /><Ticket key={market.id} market={market} connect={connect} /><Wins /></aside>
    </main>
  );
}
