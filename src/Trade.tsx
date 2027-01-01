import { useEffect, useMemo, useRef, useState } from "react";
import { NAME } from "../shared/brand.ts";
import { MARKETS, MARKET_BY_ID, type Market } from "../shared/markets.ts";
import type { Position, Profile } from "../shared/types.ts";
import { Chart } from "./Chart.tsx";
import { LiveBar } from "./Bar.tsx";
import { openReceipt } from "./Receipt.tsx";
import { play } from "./sound.ts";
import { ago, api, get, go, money, price, set, signed, star, toast, usd, useStore, type State } from "./store.ts";
import { Glass, Glyph, Link, Liquid, Straw, Spark, Ticker, Tx, Who, useLoad, useRound } from "./ui.tsx";

const NONE: Position[] = [];
export const pnl = (p: Position, px: number) => Math.max(-p.margin, p.margin * p.leverage * (px / p.entry - 1) * (p.side === "long" ? 1 : -1));
/** The cap covers all of a wallet's trades together, so each trade only has what the other winners leave. */
const roomFor = (s: State, id?: number) => { const me = s.me; return me ? Math.max(0, me.roomUsd - me.positions.reduce((sum, p) => sum + (p.id === id ? 0 : Math.max(0, pnl(p, s.quotes[p.market]?.price ?? p.entry))), 0)) : 0; };
export const REASON: Record<string, string> = { manual: "Closed", cap: "Hit the cap", liquidated: "Liquidated", round: "Round ended", void: "Voided" };

const StarMark = () => <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.8Z" strokeWidth="2" strokeLinejoin="round" stroke="currentColor" /></svg>;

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
  const stars = useStore((s) => s.stars), quick = MARKETS.filter((m) => stars.includes(m.id));
  const list = MARKETS.filter((m) => (kind === "all" || (kind === "star" && stars.includes(m.id)) || (kind === "other" ? !["crypto", "stock"].includes(m.kind) : m.kind === kind)) && `${m.symbol} ${m.name}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <><div className="picker" ref={box}>
      <button className="pick" aria-expanded={open} aria-haspopup="dialog" onClick={() => { setOpen(!open); setQ(""); }}><Glyph m={market} size={36} /><span><b>{market.symbol}</b><small>{market.name}</small></span><svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5 6 6.5l5-5" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg></button>
      <div className="last"><b key={x?.price} className={`num tick ${dir}`}>{x ? price(x.price) : "–"}</b><small className={`num ${ch >= 0 ? "up" : "down"}`}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}% today</small></div>
      {hasSpark && <div className="day"><Spark id={market.id} now={x?.price} w={150} h={42} /><small>Last 24 hours</small></div>}
      {open && <div className="pop markets">
        <input autoFocus placeholder={`Search ${MARKETS.length} markets`} aria-label="Search markets" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) { go(`/trade/${list[0].id}`); shut(); } }} />
        <div className="seg">{[["all", "All"], ["star", "Starred"], ["crypto", "Crypto"], ["stock", "Stocks"], ["other", "More"]].map(([k, n]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{n}</button>)}</div>
        <div className="scroll">{list.map((m) => { const y = quotes[m.id], c = y ? (y.price / y.prevDay - 1) * 100 : 0; return <div className={`mk ${m.id === market.id ? "on" : ""}`} key={m.id}><button aria-current={m.id === market.id || undefined} onClick={() => { go(`/trade/${m.id}`); shut(); }}><Glyph m={m} /><span><b>{m.symbol}</b><small>{m.name}</small></span><Spark id={m.id} now={y?.price} w={60} h={24} /><span className="num r"><b>{y ? price(y.price) : "–"}</b><small className={c >= 0 ? "up" : "down"}>{c >= 0 ? "+" : ""}{c.toFixed(2)}%</small></span></button><button className="star" aria-pressed={stars.includes(m.id)} aria-label={`Star ${m.symbol}`} onClick={() => star(m.id)}><StarMark /></button></div>; })}{!list.length && <p className="empty">{kind === "star" && !q ? "Tap a star to keep a market here." : `No market matches "${q}".`}</p>}</div>
      </div>}
    </div>
    {quick.length > 0 && <div className="quick-mk" role="group" aria-label="Starred markets">{quick.map((m) => { const y = quotes[m.id], c = y ? (y.price / y.prevDay - 1) * 100 : 0; return <button key={m.id} aria-pressed={m.id === market.id} onClick={() => go(`/trade/${m.id}`)}><Glyph m={m} size={22} /><b>{m.symbol}</b><span className={`num ${c >= 0 ? "up" : "down"}`}>{c >= 0 ? "+" : ""}{c.toFixed(1)}%</span></button>; })}</div>}</>
  );
}

function Note({ connect }: { connect: () => void }) {
  const me = useStore((s) => s.me), config = useStore((s) => s.config), round = useRound();
  const min = config?.tiers[config.tiers.length - 1]?.minPct ?? 0.1;
  // A stream of soda from above when a new round pours, but not on the first look at the page.
  const id = useStore((s) => (s.round?.phase === "open" ? s.round.id : 0)), seen = useRef(0), [pour, setPour] = useState(0);
  useEffect(() => { if (!id) return; const fresh = seen.current && seen.current !== id; seen.current = id; if (!fresh) return; setPour(id); const t = setTimeout(() => setPour(0), 1700); return () => clearTimeout(t); }, [id]);
  return (
    <section className={`note ${round.last ? "last-call" : ""}`} aria-label="Your paper money">
      <Liquid level={me?.allotment ? 0.05 + 0.62 * Math.min(1, me.balance / me.allotment) : 0.3} />
      {!!pour && <i className="stream" key={pour} aria-hidden="true" />}
      <div className="note-top"><span>{me?.tier ? `${me.tier.label} cup` : "Paper money"}</span><span className="num">{round.refilling ? "Refilling" : round.last ? `Last call, ${round.text}` : `Refills in ${round.text}`}</span></div>
      <div className="note-amt num"><Ticker value={me?.balance ?? 0} format={(n) => usd(n)} /></div>
      <div className="note-sub">{!me ? <button className="linkish" onClick={connect}>Connect a wallet to get yours</button> : me.tier ? `of ${usd(me.allotment, 0)} for this round, holding ${me.pct.toFixed(2)}%` : me.nextTier ? `${usd(me.nextTier.paper, 0)} arrives at the next refill` : `Hold at least ${min}% of supply to get paper money`}</div>
      <Straw left={round.left} />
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
  // One set of listeners that always sees the latest form.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]") || (e.target as HTMLElement).closest?.("input:not([type=range]):not([type=checkbox]),textarea,select")) return;
    const k = e.key.toLowerCase(), pct = { "1": 10, "2": 25, "3": 50, "4": 100 }[k];
    if (k === "l") setSide("long"); else if (k === "s") setSide("short");
    else if (pct && me?.balance) setAmount(String(Math.floor(me.balance * pct) / 100));
    else if (k === "[" || k === "]") setLev(Math.max(1, Math.min(market.maxLeverage, L + (k === "]" ? 5 : -5))));
    else if (k === "/") document.querySelector<HTMLElement>(".pick[aria-expanded=false]")?.click();
    else if (k === "enter" && e.shiftKey) { if (!busy && !why && me && !e.repeat) void submit(); }
    else return;
    e.preventDefault();
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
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
      <details className="keys"><summary>Keyboard shortcuts</summary><dl>{[["L", "Long"], ["S", "Short"], ["1 to 4", "10%, 25%, 50%, all"], ["[ and ]", "Less or more leverage"], ["/", "Find a market"], ["Shift Enter", "Place the trade"]].map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}</dl></details>
    </section>
  );
}

const Side = ({ x }: { x: { side: string; leverage: number } }) => <span className={x.side === "long" ? "up" : "down"}>{x.side} {x.leverage}x</span>;
const closeTrade = (p: Position) => api(`/positions/${p.id}/close`, {}).catch((e: Error) => toast(e.message, "bad"));
function OpenGlass({ p }: { p: Position }) {
  const room = useStore((s) => roomFor(s, p.id)), px = useStore((s) => s.quotes[p.market]?.price) ?? p.entry, v = pnl(p, px), fill = v > 0 ? Math.min(1, v / Math.max(room, 0.01)) : 0;
  return (
    <li>
      <Glass fill={fill} lost={v < 0 ? -v / p.margin : 0} />
      <div className="g-body">
        <div className="g-top"><button className="linkish" onClick={() => go(`/trade/${p.market}`)}>{p.market}</button> <Side x={p} /></div>
        <b className={`num g-pnl ${v >= 0 ? "up" : "down"}`}>{signed(v)}</b>
        <p className="num">{v >= 0 ? `${fill < 0.01 ? "Under 1" : Math.floor(fill * 100)}% full, cap ${usd(room)}` : `Spilling, out at ${usd(-p.margin, 0)}`}</p>
        <dl className="num"><div><dt>Paper in</dt><dd>{usd(p.margin)}</dd></div><div><dt>Entry</dt><dd>{price(p.entry)}</dd></div><div><dt>Now</dt><dd>{price(px)}</dd></div></dl>
        <button className={`btn small ${v > 0 ? "sip-btn" : ""}`} disabled={p.closing} onClick={() => closeTrade(p)}>{p.closing ? "Closing" : v > 0 ? "Take profit" : "Close"}</button>
      </div>
    </li>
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
      <div className="tabs"><button aria-pressed={tab === "open"} onClick={() => setTab("open")}>Open trades{n ? ` (${n})` : ""}</button><button aria-pressed={tab === "past"} onClick={() => setTab("past")}>History</button>{tab === "open" ? n > 1 && <button className="btn small end" onClick={() => me!.positions.forEach((p) => { if (!p.closing) void closeTrade(p); })}>Close all</button> : me && <button className="btn small end" onClick={() => void openReceipt()}>Last receipt</button>}</div>
      {tab === "past" ? me && !past.data ? <p className="empty">{past.error ?? "Loading"}</p> : <History rows={past.data?.history ?? []} name={me?.name ?? null} pfp={me?.pfp ?? null} /> : n || me?.orders.length ? <ul className="glasses">
        {me!.orders.map((o) => <li key={`o${o.id}`} className="pending"><Glass fill={0} lost={0} /><div className="g-body"><div className="g-top"><b>{o.market}</b> <Side x={o} /></div><b className="num g-pnl">{usd(o.margin)}</b><p>Pouring at the next price</p></div></li>)}
        {me!.positions.map((p) => <OpenGlass key={p.id} p={p} />)}</ul>
        : <p className="empty">Nothing open. Every trade closes on its own when the round ends.</p>}
    </section>
  );
}

function Wins() {
  const wins = useStore((s) => s.wins);
  return <section className="card wins"><h2>Latest payouts</h2>{wins.length ? <ul>{wins.slice(0, 8).map((w) => <li key={w.id}><Who wallet={w.wallet} name={w.name} pfp={w.pfp} /><span className="muted">{w.market} {w.leverage}x</span><b className="num up">{money(w.usd)}</b></li>)}</ul> : <p className="empty">The first payout of the day will show up here.</p>}<Link to="/pool" className="more">See the pool</Link></section>;
}

/** The last 30 seconds, for anyone with something still open. */
function LastCall() {
  const round = useRound(), n = useStore((s) => s.me?.positions.length ?? 0), total = useStore((s) => s.me?.positions.reduce((sum, p) => sum + Math.max(0, pnl(p, s.quotes[p.market]?.price ?? p.entry)), 0) ?? 0), room = useStore((s) => s.me?.roomUsd ?? 0), on = round.last && n > 0;
  useEffect(() => { if (on) play("bell"); }, [on]);
  return on ? <div className="lastcall" role="status"><b>Last call</b><span>{n === 1 ? "Your trade closes" : `Your ${n} trades close`} at the live price{total > 0 && <span aria-hidden="true">, worth <em className="num">{usd(Math.min(total, room))}</em> now</span>}</span><strong className="num" aria-hidden="true">{round.text.slice(1)}</strong></div> : null;
}

export function Trade({ id, connect }: { id: string; connect: () => void }) {
  const known = MARKET_BY_ID.get(id) ?? MARKETS.find((m) => m.id.toLowerCase() === id.toLowerCase());
  const market = known ?? MARKETS[0], me = useStore((s) => s.me), px = useStore((s) => s.quotes[market.id]?.price);
  const mine = useMemo(() => me?.positions.filter((p) => p.market === market.id) ?? NONE, [me?.positions, market.id]);
  const rooms = useStore((s) => mine.map((p) => Math.round(roomFor(s, p.id))).join());
  useEffect(() => { document.title = known && px ? `${price(px)} ${market.symbol} · ${NAME}` : NAME; return () => { document.title = NAME; }; }, [px, market.symbol, !known]);
  if (!known) return <main className="page"><h1>Market not found</h1><p>There's no market called "{id}". It may have been delisted.</p><p><Link to="/trade" className="btn primary">See all markets</Link></p></main>;
  return (
    <main className="trade">
      <div className="t-main"><section className="card t-chart"><Picker market={market} /><Chart market={market} positions={mine} rooms={rooms ? rooms.split(",").map(Number) : []} /></section><Desk /><LiveBar title="At the bar" /></div>
      <aside className="t-side"><Note connect={connect} /><Ticket key={market.id} market={market} connect={connect} /><Wins /></aside>
      <LastCall />
    </main>
  );
}
