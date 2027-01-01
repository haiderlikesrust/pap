# Slurp

Hold the coin, get paper money every 10 minutes, trade crypto and stock perps with it. Losing costs nothing. Closing in profit pays that profit in real SOL from the coin's pump.fun creator fees.

## Try it (demo)

```
npm install
npm run build
npm start
```

Open http://localhost:8787. Prices are real. Holders, fees, payouts and the other traders are pretend, and no SOL moves. You need Node 24 or newer.

## Go live

1. **Use a dedicated wallet as the coin's creator.** Every SOL in it above `WALLET_RESERVE_SOL` is prize money. Never use a wallet that holds anything else of yours.
2. Copy `.env.example` to `.env` and set:
   - `MODE=live`
   - `MINT`: your coin's address
   - `DEV_WALLET_KEYFILE`: path to that wallet's key file. Keep `.env` and the key file private. Neither belongs in git.
   - `RPC_URL`: a paid RPC (Helius, Triton, QuickNode). The free public one will rate-limit you.
   - `PUBLIC_URL`: your https address. Add `TRUST_PROXY=true` if you run behind your own proxy.
   - `EXCLUDED_WALLETS`: team wallets that shouldn't play. The dev wallet is excluded already.
3. Run `npm run check`. It is read-only and tells you whether the key, coin, fees, holder list and balance are ready.
4. Start with `PAYOUTS_ENABLED=false`. Wins are recorded and payments held. When it looks right, set it to `true` and restart; held wins are then paid.
5. Run `npm start` on a server that stays on, with a process manager that restarts it. Back up `data/live.db`: it holds unpaid winnings.

Restart early in a round. Trades still open when the server is down at the end of a round are voided and pay nothing.

A payout that never lands is sent again by itself. One that keeps failing for a wallet stops after 6 tries and shows in the log as "giving up"; a restart tries it again.

Only SOL-quoted coins with a normal creator fee work. Holder-reward and cashback coins never pay a creator wallet, and `npm run check` will say so.

## Rules

| Rule | Default | Setting |
| --- | --- | --- |
| Paper money per round | 2% of supply: $2,500. 1%: $1,000. 0.1%: $100 | `TIERS` |
| Round length (refill, and every trade closes) | 10 minutes | `ROUND_MINUTES` |
| Most one wallet can win per round | 5% of the pool, across all its trades | `PROFIT_CAP_PCT` |
| Leverage limit | 100x on every market | `MAX_LEVERAGE` |
| Fee claims | every 10 seconds, skipping amounts under 0.002 SOL | `CLAIM_EVERY_SEC`, `CLAIM_MIN_SOL` |

The cap is a share of the pool, so it grows and shrinks with it. A $10,000 pool caps a wallet at $500 per round. A trade that touches the cap closes and pays by itself.

What stops people gaming it:

- Paper money goes to whoever holds at the refill. Dropping below your tier before you close pays nothing.
- One wallet can't be long and short on the same market, or on two that track the same thing, like GOLD and PAXG.
- Orders fill at the first price at least 1.5 seconds later, so nobody can trade on a price they already know.
- Nothing opens in the last 10 seconds of a round, or on a stale price.

## Risks to know about

- **Several wallets.** The cap is per wallet. Someone who splits enough coins across wallets can win one cap with each, or go long with one and short with another. Raising the lowest tier or lowering `PROFIT_CAP_PCT` limits it.
- **Thin markets.** Small markets at 100x are easier to push around. The cap limits the damage. Lower `MAX_LEVERAGE` if you see abuse.
- **The law.** Real prizes tied to holding a token can count as gambling or a regulated product in some places. Ask a lawyer before you launch.

## Commands

| | |
| --- | --- |
| `npm run dev` | Development, reloads on change |
| `npm run check` | Is live mode ready? Read-only |
| `npm test` | Game rules and payouts |
| `npm run smoke` | Runs the whole game end to end in demo mode, about a minute |
| `node scripts/simulate-claim.ts <coin> <creator>` | Simulates a fee claim on mainnet, sends nothing |

## Deploy

[docs/DOKPLOY.md](docs/DOKPLOY.md) sets it up on Dokploy. The site lives at [useslurp.lol](https://useslurp.lol).

## Brand

The name and X link are in `shared/brand.ts`. The raw artwork is in `brand/`; `node scripts/brand.mjs` rebuilds every picture in `public/` from it. Ready-to-upload logos and banners are in `brand/social/`.
