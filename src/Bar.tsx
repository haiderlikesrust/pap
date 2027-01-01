import type * as React from "react";
import { usd, useStore, who } from "./store.ts";
import { Avatar, Link, Liquid, useRound } from "./ui.tsx";

/** Everyone trading this round, drinking from the same soda. The longer the straw, the more they have earned. */
export function LiveBar({ title }: { title: string }) {
  const bar = useStore((s) => s.bar), mine = useStore((s) => s.me), me = mine?.wallet, round = useRound();
  const room = matchMedia("(max-width: 860px)").matches ? 5 : 10, seats = bar?.seats.slice(0, room) ?? [];
  // You always get a seat, even when others are ahead.
  if (mine && (mine.positions.length || mine.paidUsd > 0) && !seats.some((s) => s.wallet === me)) {
    if (seats.length === room) seats.pop();
    seats.push(bar?.seats.find((s) => s.wallet === me) ?? { wallet: mine.wallet, name: mine.name, pfp: mine.pfp, usd: mine.paidUsd, open: mine.positions.length, sipping: false });
  }
  const best = Math.max(1, seats[0]?.usd ?? 0);
  // Drawn in a fixed order and moved with CSS, so overtaking someone slides instead of jumping.
  const drawn = seats.map((s, rank) => ({ ...s, rank })).sort((a, b) => (a.wallet < b.wallet ? -1 : 1));
  return (
    <section className="bar" aria-label={title}>
      <Liquid level={0.13 + 0.12 * round.left} />
      <header><h2>{title}</h2><p>{bar?.playing ? <><b className="num">{bar.playing}</b> {bar.playing === 1 ? "trader" : "traders"} this round, <b className="num">{usd(bar.paidUsd)}</b> paid out</> : "Fresh round, clean straws"}</p></header>
      {drawn.length ? <ol className="seats">{drawn.map((s) => (
        <li key={s.wallet} className={`${s.sipping ? "sipping" : ""} ${s.wallet === me ? "you" : ""}`} style={{ "--i": s.rank, "--h": Math.sqrt(Math.max(0, s.usd) / best) } as React.CSSProperties}>
          <Link to={`/u/${s.wallet}`} title={who(s)}><b className="num">{s.usd > 0 ? usd(s.usd, s.usd < 100 ? 2 : 0) : "$0"}</b><Avatar wallet={s.wallet} pfp={s.pfp} size={52} /><span>{s.wallet === me ? "You" : who(s)}</span></Link><i aria-hidden="true" />
        </li>))}</ol> : <p className="bar-empty">Nobody has opened a trade yet. The first straw is yours.</p>}
    </section>
  );
}
