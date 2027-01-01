import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import { serve, type HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { WebSocketServer, type WebSocket } from "ws";
import { MARKETS, MARKET_BY_ID, setMarkets, type Market } from "../shared/markets.ts";
import type { AppConfig, LeaderRow, PoolActivity, PoolInfo, Profile, Receipt, ServerMessage, Win } from "../shared/types.ts";
import { PFPS } from "../shared/types.ts";
import { Auth, SESSION_MS, isWallet } from "./auth.ts";
import { ChainHolders, Claimer, Payer, chainPayerRpc, every, walletBalance } from "./chain.ts";
import { config, loadDevWallet } from "./config.ts";
import { kvGet, kvSet, openDb } from "./db.ts";
import { DemoHolders, demoPayerRpc, startDemo } from "./demo.ts";
import { badgesFor } from "./badges.ts";
import { Engine, GameError, rowToPosition, type Holders } from "./engine.ts";
import { waitForLock } from "./lock.ts";
import { fetchMarkets } from "./markets.ts";
import { PriceFeed, TIMEFRAMES } from "./prices.ts";
import { Treasury } from "./treasury.ts";

await waitForLock(`${config.dbPath}.lock`); // two servers on one database would both pay the winners
const db = openDb(config.dbPath);
const feed = new PriceFeed();
const auth = new Auth(db);
const treasury = new Treasury(db, config.demo ? 0 : config.reserveLamports);

// ---- live connections ------------------------------------------------------

const sockets = new Map<WebSocket, string | null>();
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
const send = (ws: WebSocket, m: ServerMessage) => { if (ws.readyState === ws.OPEN && ws.bufferedAmount < 1_000_000) ws.send(JSON.stringify(m)); };
const broadcast = (m: ServerMessage) => { const s = JSON.stringify(m); for (const ws of sockets.keys()) if (ws.readyState === ws.OPEN && ws.bufferedAmount < 1_000_000) ws.send(s); };
const dirty = new Set<string>();

const wins: Win[] = (db.prepare(`SELECT p.*, w.name, w.pfp FROM positions p LEFT JOIN wallets w ON w.wallet = p.wallet WHERE p.payout_lamports > 0 ORDER BY p.id DESC LIMIT 30`).all() as any[])
  .map((r) => ({ id: r.id, wallet: r.wallet, name: r.name, pfp: r.pfp, market: r.market, side: r.side, leverage: r.leverage, usd: r.payout_usd, lamports: r.payout_lamports, reason: r.reason, at: r.closed_at }));

// ---- demo or live wiring ---------------------------------------------------

let holders: Holders;
let demoHolders: DemoHolders | null = null;
let devWallet: Keypair | null = null;
let connection: Connection | null = null;
if (config.demo) holders = demoHolders = new DemoHolders();
else {
  if (!config.mint) throw new Error("Live mode needs MINT (your coin's address) in .env");
  devWallet = await loadDevWallet();
  config.excluded.add(devWallet.publicKey.toBase58());
  // Without a timeout one hung request would hold up refills, payouts and claims for minutes.
  const timed = ((url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })) as unknown as typeof fetch;
  connection = new Connection(config.rpcUrl, { commitment: "confirmed", fetch: timed as any });
  holders = new ChainHolders(connection, new PublicKey(config.mint), db, Math.min(...config.tiers.map((t) => t.minPct)));
}

const engine = new Engine({
  db, config, treasury, holders, quote: (m) => feed.price(m),
  onWin: (win) => { wins.unshift(win); wins.length = Math.min(wins.length, 30); broadcast({ t: "win", win }); },
  onAccount: (w) => dirty.add(w),
  onRound: (round) => { broadcast({ t: "round", round, now: Date.now() }); for (const w of sockets.values()) if (w) dirty.add(w); },
  onClosed: (position) => { for (const [ws, w] of sockets) if (w === position.wallet) send(ws, { t: "closed", position }); },
});
const payer = new Payer({
  db, treasury, enabled: config.payoutsEnabled, minLamports: config.demo ? 1 : config.payoutMinLamports,
  rpc: devWallet && connection ? chainPayerRpc(connection, devWallet, config.microLamports) : demoPayerRpc(),
  balance: devWallet && connection ? () => walletBalance(connection!, devWallet!.publicKey) : undefined,
  onPaid: (paid) => { for (const w of paid) dirty.add(w); },
});

function poolInfo(): PoolInfo {
  const solPrice = feed.price("SOL")?.price ?? 0;
  const available = treasury.available();
  return {
    availableLamports: available, availableUsd: (available / 1e9) * solPrice, solPrice, capUsd: engine.capUsd(),
    claimedLamports: treasury.claimedLamports, paidLamports: treasury.paidLamports, lastClaimAt: treasury.lastClaimAt, claimStatus: treasury.claimStatus,
  };
}

// ---- http ------------------------------------------------------------------

type Env = { Bindings: HttpBindings };
const app = new Hono<Env>();
const buckets = new Map<string, { n: number; reset: number }>();
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60_000).unref();
function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { n: 1, reset: now + windowMs }); return true; }
  return ++b.n <= max;
}
/** One home or server usually owns a whole IPv6 /64, so limits count the network, not the address. */
function network(address: string): string {
  if (!address.includes(":") || address.includes(".")) return address;
  const [head, tail] = address.split("::"), left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  return [...left, ...(tail === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill("0")), ...right].slice(0, 4).join(":");
}
const addressOf = (req: IncomingMessage) => network((config.trustProxy && String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim()) || req.socket.remoteAddress || "?");
const ip = (c: Context<Env>) => addressOf(c.env.incoming as IncomingMessage);
const secure = config.publicUrl?.startsWith("https://") ?? false;
const COOKIE = "pm_session";
const publicHost = config.publicUrl ? new URL(config.publicUrl).host : null;
function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  try { const h = new URL(origin).host; return h === host || h === publicHost; } catch { return false; }
}

app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
});
app.use("/api/*", async (c, next) => {
  if (!allow(`ip:${ip(c)}`, 240, 60_000)) return c.json({ error: "Slow down a little." }, 429);
  if (c.req.method === "POST") {
    if (!sameOrigin(c.req.header("origin"), c.req.header("host"))) return c.json({ error: "Request blocked." }, 403);
    if (!c.req.header("content-type")?.includes("application/json")) return c.json({ error: "Expected JSON." }, 415);
  }
  await next();
  c.header("Cache-Control", "no-store");
});
app.use("/api/*", bodyLimit({ maxSize: 4_096, onError: (c) => c.json({ error: "Request too large." }, 413) }));
app.onError((e, c) => {
  if (e instanceof GameError) return c.json({ error: e.message }, 400);
  if (e instanceof SyntaxError) return c.json({ error: "Expected JSON." }, 400);
  console.error(e);
  return c.json({ error: "Something went wrong on our side." }, 500);
});
const body = async (c: Context<Env>): Promise<Record<string, unknown>> => { const b = await c.req.json(); return b && typeof b === "object" ? (b as Record<string, unknown>) : {}; };
const me = (c: Context<Env>) => auth.wallet(getCookie(c, COOKIE));
const login = (c: Context<Env>, wallet: string) => {
  setCookie(c, COOKIE, auth.createSession(wallet), { httpOnly: true, sameSite: "Strict", secure, path: "/", maxAge: SESSION_MS / 1000 });
  return c.json(engine.me(wallet));
};

app.get("/api/config", (c) => c.json({
  demo: config.demo, markets: MARKETS, tiers: config.tiers, roundMs: config.roundMs, capPct: config.capPct, claimEveryMs: config.claimEveryMs,
  mint: config.mint, devWallet: devWallet?.publicKey.toBase58() ?? null, maxPositions: config.maxPositions, payoutMinLamports: config.demo ? 1 : config.payoutMinLamports,
} satisfies AppConfig));
/** For the container: is the process up? A price or RPC outage must not get the server restarted mid-round. */
app.get("/api/live", (c) => c.json({ ok: true }));
app.get("/api/health", (c) => {
  const q = feed.price("SOL");
  const ok = !!q && Date.now() - q.ts < 20_000 && treasury.ready;
  return c.json({ ok, round: engine.round, openTrades: engine.openCount(), claims: treasury.claimStatus }, ok ? 200 : 503);
});

app.post("/api/auth/nonce", async (c) => {
  const { wallet } = await body(c);
  if (!isWallet(wallet)) return c.json({ error: "That isn't a Solana wallet address." }, 400);
  if (!allow(`nonce:${ip(c)}`, 20, 60_000)) return c.json({ error: "Too many sign-in attempts. Wait a minute." }, 429);
  return c.json(auth.challenge(wallet, publicHost ?? c.req.header("host") ?? "slurp"));
});
app.post("/api/auth/verify", async (c) => {
  const { nonce, signature } = await body(c);
  const wallet = typeof nonce === "string" && typeof signature === "string" ? auth.verify(nonce, signature) : null;
  if (!wallet) return c.json({ error: "The signature didn't match. Try signing in again." }, 401);
  if (demoHolders && !demoHolders.livePct(wallet)) giveDemo(wallet, 1.2);
  return login(c, wallet);
});
const giveDemo = (wallet: string, pct: number) => { demoHolders!.set(wallet, pct); kvSet(db, `demo:${wallet}`, String(pct)); };
if (config.demo) app.post("/api/auth/demo", async (c) => {
  const { pct } = await body(c);
  if (typeof pct !== "number" || !(pct >= 0 && pct <= 5)) return c.json({ error: "Pick a tier." }, 400);
  if (!allow(`demo:${ip(c)}`, 30, 60_000)) return c.json({ error: "Slow down a little." }, 429);
  const wallet = Keypair.generate().publicKey.toBase58();
  giveDemo(wallet, pct);
  return login(c, wallet);
});
app.post("/api/auth/logout", (c) => {
  const w = me(c);
  auth.destroy(getCookie(c, COOKIE));
  deleteCookie(c, COOKIE, { path: "/" });
  // Other tabs reconnect and find out they are signed out too.
  if (w) for (const [ws, wallet] of sockets) if (wallet === w) ws.close();
  return c.json({ ok: true });
});
app.get("/api/me", (c) => { const w = me(c); return c.json(w ? engine.me(w) : null); });

app.post("/api/orders", async (c) => {
  const w = me(c);
  if (!w) return c.json({ error: "Connect your wallet first." }, 401);
  if (!allow(`order:${w}`, 40, 60_000)) return c.json({ error: "That's a lot of orders. Wait a minute." }, 429);
  const b = await body(c);
  return c.json(engine.placeOrder(w, { market: b.market, side: b.side, margin: b.margin, leverage: b.leverage }));
});
app.post("/api/positions/:id/close", async (c) => {
  const w = me(c);
  if (!w) return c.json({ error: "Connect your wallet first." }, 401);
  engine.requestClose(w, Number(c.req.param("id")));
  return c.json({ ok: true });
});
app.post("/api/profile", async (c) => {
  const w = me(c);
  if (!w) return c.json({ error: "Connect your wallet first." }, 401);
  const { name, pfp } = await body(c);
  if (pfp !== undefined) {
    if (!Number.isInteger(pfp) || (pfp as number) < 0 || (pfp as number) >= PFPS) return c.json({ error: "Pick one of the pictures." }, 400);
    db.prepare("UPDATE wallets SET pfp = ? WHERE wallet = ?").run(pfp as number, w);
    refreshFace(w, { pfp: pfp as number });
    return c.json({ pfp });
  }
  if (typeof name !== "string" || !/^[A-Za-z0-9_.-]{2,20}$/.test(name)) return c.json({ error: "Use 2 to 20 letters, numbers, dots, dashes or underscores." }, 400);
  try { db.prepare("UPDATE wallets SET name = ? WHERE wallet = ?").run(name, w); }
  catch (e) { if (String(e).includes("UNIQUE")) return c.json({ error: "That name is taken." }, 409); throw e; }
  refreshFace(w, { name });
  return c.json({ name });
});
/** A new name or picture shows up straight away in lists that are kept in memory. */
function refreshFace(wallet: string, change: { name?: string; pfp?: number }) {
  for (const win of wins) if (win.wallet === wallet) Object.assign(win, change);
  boards.clear();
  dirty.add(wallet);
}

/** The signed-in player's trades from the last finished round they played, to print as a receipt. */
app.get("/api/receipt", (c) => {
  const w = me(c);
  if (!w) return c.json({ error: "Connect your wallet first." }, 401);
  const { id } = db.prepare("SELECT MAX(round_id) AS id FROM positions WHERE wallet = ? AND round_id < ? AND closed_at IS NOT NULL").get(w, engine.round.id) as { id: number | null };
  if (id === null) return c.json(null);
  const face = db.prepare("SELECT name, pfp FROM wallets WHERE wallet = ?").get(w) as { name: string | null; pfp: number | null } | undefined;
  const positions = (db.prepare("SELECT * FROM positions WHERE wallet = ? AND round_id = ? AND closed_at IS NOT NULL ORDER BY id").all(w, id) as any[]).map(rowToPosition);
  return c.json({ roundId: id, start: id * config.roundMs, end: (id + 1) * config.roundMs, name: face?.name ?? null, pfp: face?.pfp ?? null, positions } satisfies Receipt);
});

/** The exchange limits history requests for the whole server, so one visitor can't use them all. */
const mayLoad = (c: Context<Env>, m: Market, tf: string) => feed.isCached(m, tf) || allow(`history:${ip(c)}`, 24, 60_000);
app.get("/api/candles", async (c) => {
  const market = MARKET_BY_ID.get(c.req.query("market") ?? "");
  const tf = c.req.query("tf") ?? "";
  if (!market || !Object.hasOwn(TIMEFRAMES, tf)) return c.json({ error: "Unknown market or timeframe." }, 400);
  if (!mayLoad(c, market, tf)) return c.json({ error: "Slow down a little." }, 429);
  try { return c.json(await feed.candles(market, tf)); }
  catch { return c.json({ error: "Price history isn't loading right now." }, 502); }
});

/** Recent trades by everyone on one market, for the chart overlay. */
app.get("/api/trades", (c) => {
  const market = MARKET_BY_ID.get(c.req.query("market") ?? "");
  if (!market) return c.json({ error: "Unknown market." }, 400);
  return c.json(db.prepare(`SELECT p.id, p.wallet, w.name, w.pfp, p.side, p.leverage, p.margin, p.entry, p.opened_at AS at, p.closed_at IS NULL AS open, p.payout_usd AS paid
    FROM positions p LEFT JOIN wallets w ON w.wallet = p.wallet WHERE p.market = ? AND p.opened_at > ? AND COALESCE(p.reason, '') <> 'void' ORDER BY p.id DESC LIMIT 80`).all(market.id, Date.now() - 86_400_000).map((r: any) => ({ ...r, open: !!r.open })));
});

const RANGES: Record<string, number> = { "24h": 86_400_000, "7d": 604_800_000, all: Infinity };
const boards = new Map<string, { at: number; rows: LeaderRow[] }>();
function leaderboard(range: string): LeaderRow[] {
  const hit = boards.get(range);
  if (hit && Date.now() - hit.at < 5_000) return hit.rows;
  const since = Number.isFinite(RANGES[range]) ? Date.now() - RANGES[range] : 0;
  const rows = db.prepare(`SELECT p.wallet, w.name, w.pfp, SUM(p.payout_usd) AS usd, SUM(p.payout_lamports) AS lamports, SUM(p.payout_lamports > 0) AS wins, COUNT(*) AS trades, MAX(p.payout_usd) AS best
    FROM positions p LEFT JOIN wallets w ON w.wallet = p.wallet WHERE p.closed_at >= ? AND p.reason <> 'void' GROUP BY p.wallet HAVING lamports > 0 ORDER BY lamports DESC LIMIT 100`).all(since) as unknown as LeaderRow[];
  boards.set(range, { at: Date.now(), rows });
  return rows;
}
app.get("/api/leaderboard", (c) => { const r = c.req.query("range") ?? "24h"; return Object.hasOwn(RANGES, r) ? c.json(leaderboard(r)) : c.json({ error: "Unknown range." }, 400); });
app.get("/api/profile/:wallet", (c) => {
  const wallet = c.req.param("wallet");
  if (!isWallet(wallet)) return c.json({ error: "That isn't a Solana wallet address." }, 400);
  const w = db.prepare("SELECT name, pfp, joined_at FROM wallets WHERE wallet = ?").get(wallet) as { name: string | null; pfp: number | null; joined_at: number } | undefined;
  const s = db.prepare(`SELECT COALESCE(SUM(payout_usd), 0) AS usd, COALESCE(SUM(payout_lamports), 0) AS lamports, COUNT(*) AS trades, COALESCE(SUM(payout_lamports > 0), 0) AS wins,
    COALESCE(MAX(payout_usd), 0) AS best, COALESCE(SUM(margin * leverage), 0) AS volume FROM positions WHERE wallet = ? AND closed_at IS NOT NULL AND reason <> 'void'`).get(wallet) as any;
  const rank = leaderboard("all").findIndex((r) => r.wallet === wallet);
  let sum = 0;
  const curve = (db.prepare("SELECT closed_at AS t, payout_usd AS usd FROM positions WHERE wallet = ? AND payout_lamports > 0 ORDER BY closed_at").all(wallet) as { t: number; usd: number }[]).map((r) => ({ t: r.t, usd: (sum += r.usd) }));
  const history = (db.prepare(`SELECT p.*, y.signature, y.status AS payout_status FROM positions p LEFT JOIN payouts y ON y.position_id = p.id WHERE p.wallet = ? AND p.closed_at IS NOT NULL ORDER BY p.closed_at DESC, p.id DESC LIMIT 60`).all(wallet) as any[]).map(rowToPosition);
  const pct = holders.livePct(wallet);
  return c.json({ wallet, name: w?.name ?? null, pfp: w?.pfp ?? null, joinedAt: w?.joined_at ?? null, pct, tier: engine.tierFor(pct), rank: rank < 0 ? null : rank + 1, ...s, curve, history, badges: badgesFor(db, wallet, (m) => MARKET_BY_ID.get(m)?.kind) } satisfies Profile);
});
// A day of hourly closes per market, loaded one at a time so it never crowds out chart requests.
const sparks: Record<string, number[]> = {};
async function loadSparks() {
  for (const m of MARKETS.slice(0, 40)) { await loadSpark(m); await new Promise((r) => setTimeout(r, 2_500)); }
}
async function loadSpark(m: Market) {
  const bars = await feed.candles(m, "1h").catch(() => []);
  if (bars.length) sparks[m.id] = bars.slice(-25).map((b) => b.close);
}
app.get("/api/sparks", async (c) => {
  const one = MARKET_BY_ID.get(c.req.query("market") ?? "");
  if (!one) return c.json(sparks);
  if (!sparks[one.id] && mayLoad(c, one, "1h")) await loadSpark(one);
  return c.json(sparks[one.id] ? { [one.id]: sparks[one.id] } : {});
});

function poolFlow(): PoolActivity["flow"] {
  const step = config.roundMs, first = Math.floor(Date.now() / step) - 23;
  const per = (sql: string) => new Map((db.prepare(sql).all(step, first * step) as { b: number; s: number }[]).map((r) => [r.b, r.s]));
  const into = per("SELECT CAST(at / ? AS INTEGER) AS b, SUM(lamports) AS s FROM claims WHERE at >= ? GROUP BY b");
  const out = per("SELECT CAST(created_at / ? AS INTEGER) AS b, SUM(lamports) AS s FROM payouts WHERE created_at >= ? GROUP BY b");
  return Array.from({ length: 24 }, (_, i) => ({ t: (first + i) * step, in: into.get(first + i) ?? 0, out: out.get(first + i) ?? 0 }));
}
app.get("/api/pool", (c) => c.json({
  flow: poolFlow(),
  claims: db.prepare("SELECT id, lamports, signature, at FROM claims ORDER BY id DESC LIMIT 25").all() as any,
  payouts: db.prepare("SELECT y.id, y.wallet, w.name, w.pfp, y.lamports, y.usd, y.status, y.signature, y.created_at AS at FROM payouts y LEFT JOIN wallets w ON w.wallet = y.wallet ORDER BY y.id DESC LIMIT 25").all() as any,
} satisfies PoolActivity));
app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));

if (existsSync("dist/index.html")) {
  // Read again whenever it changes: a rebuild renames the scripts, and an old page would point at files that are gone.
  let html = "", built = 0;
  const page = (c: Context) => {
    try {
      const { mtimeMs } = statSync("dist/index.html");
      if (mtimeMs !== built) { html = readFileSync("dist/index.html", "utf8").replaceAll("__ORIGIN__", config.publicUrl ?? ""); built = mtimeMs; }
    } catch { /* mid-build: keep serving the last good page */ }
    c.header("Cache-Control", "no-cache");
    return c.html(html);
  };
  app.get("/", page);
  app.use("/assets/*", async (c, next) => { await next(); if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable"); });
  app.use("*", serveStatic({ root: "./dist" }));
  app.get("/assets/*", (c) => c.text("Not found", 404));
  app.get("*", page);
}

// ---- start -----------------------------------------------------------------

const server = serve({ fetch: app.fetch, port: config.port }) as Server;
server.on("error", (e) => { console.error(`Could not listen on port ${config.port}:`, e.message); process.exit(1); });
const perAddress = new Map<string, number>();
server.on("upgrade", (req: IncomingMessage, socket, head) => {
  if (req.url !== "/ws" || !sameOrigin(req.headers.origin, req.headers.host)) return socket.destroy();
  const token = req.headers.cookie?.split(/;\s*/).find((x) => x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const from = addressOf(req);
  if ((perAddress.get(from) ?? 0) >= 20) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    perAddress.set(from, (perAddress.get(from) ?? 0) + 1);
    const wallet = auth.wallet(token);
    sockets.set(ws, wallet);
    ws.on("close", () => {
      sockets.delete(ws);
      const n = (perAddress.get(from) ?? 1) - 1;
      if (n > 0) perAddress.set(from, n); else perAddress.delete(from);
    });
    ws.on("error", () => ws.terminate());
    send(ws, { t: "hello", round: engine.round, pool: poolInfo(), quotes: Object.fromEntries(feed.quotes), wins, now: Date.now() });
    send(ws, { t: "me", me: wallet ? engine.me(wallet) : null });
    send(ws, { t: "bar", bar: engine.bar() });
  });
});

const fresh = new Set<string>();
let lastPool = "";
const sentPrice = new Map<string, number>();
feed.onTick((market, price, ts) => {
  if (sentPrice.get(market) !== price) fresh.add(market);
  // A locked database must not take the server down. Nothing was booked, so the next price tries again.
  try { engine.tick(market, price, ts); } catch (e) { console.error("[tick]", e); }
});
const marketIds = new Map<string, string>(JSON.parse(kvGet(db, "marketIds") ?? "[]"));
async function refreshMarkets() {
  const list = await fetchMarkets(config.maxLeverage, marketIds);
  kvSet(db, "marketIds", JSON.stringify([...marketIds]));
  setMarkets(list);
  feed.setMarkets(MARKETS);
}
for (let i = 1; ; i++) {
  try { await refreshMarkets(); console.log(`${MARKETS.length} markets live`); break; }
  catch (e) { console.error("Market list:", (e as Error).message); if (i === 4) { feed.setMarkets(MARKETS); break; } await new Promise((r) => setTimeout(r, 1500 * i)); }
}
feed.start();
setInterval(() => void refreshMarkets().catch((e) => console.error("Market list:", e.message)), 600_000);

setInterval(() => {
  if (fresh.size) {
    const quotes: Record<string, number> = {};
    for (const m of fresh) { const q = feed.price(m); if (q) { quotes[m] = q.price; sentPrice.set(m, q.price); } }
    fresh.clear();
    broadcast({ t: "quotes", quotes, ts: Date.now() });
  }
  const pool = poolInfo();
  const key = `${pool.availableLamports}:${pool.lastClaimAt}:${pool.claimStatus}`;
  const changed = key !== lastPool;
  if (changed) { lastPool = key; broadcast({ t: "pool", pool }); }
  try {
    for (const [ws, w] of sockets) if (w && (changed || dirty.has(w))) send(ws, { t: "me", me: engine.me(w) });
    dirty.clear();
  } catch (e) { console.error("[push]", e); }
}, 500);

let lastBar = "";
setInterval(() => {
  try {
    const bar = engine.bar(), key = JSON.stringify(bar);
    if (key !== lastBar) { lastBar = key; broadcast({ t: "bar", bar }); }
  } catch (e) { console.error("[bar]", e); }
}, 1_500);

let beats = 0;
setInterval(() => broadcast(beats++ % 12 ? { t: "beat" } : { t: "beat", prevDay: Object.fromEntries([...feed.quotes].map(([m, q]) => [m, q.prevDay])) }), 5_000);

if (config.demo) {
  startDemo({ db, engine: () => engine, holders: demoHolders!, treasury, tiers: config.tiers, claimEveryMs: config.claimEveryMs, bots: process.env.DEMO_BOTS !== "false" });
  console.log("DEMO MODE: prices are real; holders, fees and payouts are pretend. Set MODE=live to go live.");
} else {
  const c = connection!, w = devWallet!, live = holders as ChainHolders;
  const mint = new PublicKey(config.mint!), balance = () => walletBalance(c, w.publicKey);
  const claimer = new Claimer({ connection: c, mint, wallet: w, db, treasury, config, balance });
  const bound = `${config.mint}:${w.publicKey.toBase58()}`;
  const previous = kvGet(db, "bound");
  if (previous && previous !== bound) throw new Error(`${config.dbPath} belongs to a different coin or dev wallet (${previous}). Set DB_PATH to a new file.`);
  kvSet(db, "bound", bound);
  await treasury.refresh(balance).catch((e) => console.error("Wallet balance, will retry:", (e as Error).message));
  every(config.claimEveryMs, "claim", () => claimer.run());
  every(5_000, "balance", () => treasury.refresh(balance));
  every(config.holdersEveryMs, "holders", () => live.refresh());
  console.log(`LIVE MODE: coin ${config.mint}, dev wallet ${w.publicKey.toBase58()}, payouts ${config.payoutsEnabled ? "on" : "OFF"}`);
}
await engine.start();
setInterval(() => void engine.clock().catch((e) => console.error("[round]", e)), 250);
every(2_000, "payout", () => payer.run());
every(600_000, "sparks", loadSparks);
console.log(`Slurp server on http://localhost:${config.port}`);

const stop = () => { feed.stop(); server.close(); db.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
