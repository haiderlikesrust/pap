# Deploy on Dokploy

One Docker image (the [`Dockerfile`](../Dockerfile)) runs everything. The record is a SQLite file on a Docker volume, so there is no database service.

## Set up

1. **Application.** Create Service → Application. Provider **Git**, this repository's HTTPS URL, branch `main`. Build type **Dockerfile**, path `Dockerfile`, context `.`.
2. **Volume.** Advanced → Volumes: a **Volume Mount** named `papermint-data` at `/app/data`. Add it before the first deploy. Without it every update erases all wins, and any payouts still owed. It must be a local volume, not network storage. The name is from before the rebrand to Slurp: keep it, because renaming it would start with an empty record.
3. **Environment.** Paste [`deploy/dokploy.env.example`](../deploy/dokploy.env.example). These are runtime values: never put them in Build-time Arguments.
4. **Domain.** `useslurp.lol`, path `/`, container port **3000**, HTTPS with Let's Encrypt. First point the domain's DNS A record at the server.
5. **Updates.** Advanced → Cluster Settings: **1** replica. Update order **stop-first**, failure action **rollback**.
6. **Deploy**, then open `https://useslurp.lol/api/health`. It should show `"ok":true`.

## Updating

The old server must stop before the new one starts, because the running round lives in its memory. A lock in the data volume enforces this: with start-first, the new server waits for the old one, never becomes healthy, and the update is rolled back.

The site is away for a few seconds and open pages reconnect by themselves. Trades survive, **unless the round ends while the server is down**: those are voided. Deploy in the first half of a round.

## Before the coin is out

`MODE=live` with `MINT` empty runs one page that says the coin isn't out yet. No game, prices or wallet are loaded, and `/api/health` says `"waiting":true`.

## Go live

1. Fill in `RPC_URL`, `MINT` and `DEV_WALLET_KEY`, set `MODE=live`, keep `PAYOUTS_ENABLED=false`, redeploy. Anyone with the waiting page open gets the game within half a minute.
2. In the application's terminal run `npm run check`. It only reads. Fix anything marked `FAIL`.
3. Watch a claim arrive and a round finish.
4. Set `PAYOUTS_ENABLED=true` and redeploy. Wins that were held are paid then.

Demo and live keep separate databases, so demo wins never turn into real payouts.

## Switching to another coin

A record belongs to one coin and one wallet, and the server won't start on someone else's. With the server stopped or waiting, move `data/live.db` and its `-wal`, `-shm` and `.lock` files out of `data/` first.
