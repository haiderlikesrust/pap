// End-to-end check on live prices. Two temporary demo servers run side by side: one for sign-in, the cap and payouts,
// one with 1-minute rounds for the auto-close and refill.
import { spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bs58 from "bs58";
import WebSocket from "ws";

const dir = mkdtempSync(join(tmpdir(), "slurp-")), PORT = 8899, ROUND_PORT = 8898;
let output = "";
const start = (port: number, minutes: string) => {
  const c = spawn(process.execPath, ["server/index.ts"], { env: { ...process.env, MODE: "demo", PORT: String(port), DB_PATH: join(dir, `${port}.db`), ROUND_MINUTES: minutes, PROFIT_CAP_PCT: "0.002", DEMO_BOTS: "false", CLAIM_EVERY_SEC: "10" }, stdio: ["ignore", "pipe", "pipe"] });
  c.stdout.on("data", (d) => (output += d)); c.stderr.on("data", (d) => (output += d));
  return c;
};
const children = [start(PORT, "60"), start(ROUND_PORT, "1")];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: unknown, extra = "") => { console.log(`${ok ? "pass" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`); if (!ok) failed++; };
async function until<T>(fn: () => Promise<T | null | undefined | false>, ms: number): Promise<T | null> { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn().catch(() => null); if (v) return v; await wait(400); } return null; }
class Player {
  cookie = "";
  port: number;
  constructor(port = PORT) { this.port = port; }
  async call(path: string, body?: unknown, headers: Record<string, string> = {}) {
    const r = await fetch(`http://localhost:${this.port}/api${path}`, { method: body === undefined ? "GET" : "POST", headers: { cookie: this.cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const c = r.headers.get("set-cookie"); if (c) this.cookie = c.split(";")[0];
    return { status: r.status, data: (await r.json()) as any };
  }
}
async function capPart() {
  const p = new Player();
  check("server is healthy with live prices", await until(async () => (await p.call("/health")).data.ok, 15_000));
  const [candles, five, bad] = await Promise.all([p.call("/candles?market=NVDA&tf=5m"), p.call("/candles?market=BTC&tf=5s"), p.call("/candles?market=BTC&tf=constructor")]);
  check("stock candles load", candles.data.length > 50, `${candles.data.length} bars`);
  check("5-second candles build from ticks", Array.isArray(five.data)); check("odd timeframe refused", bad.status === 400);
  check("orders need sign-in", (await p.call("/orders", { market: "BTC", side: "long", margin: 10, leverage: 10 })).status === 401);
  check("cross-site request refused", (await p.call("/auth/demo", { pct: 2 }, { origin: "https://evil.example" })).status === 403);

  const { publicKey, privateKey } = generateKeyPairSync("ed25519"), wallet = bs58.encode(publicKey.export({ type: "spki", format: "der" }).subarray(-32)), w = new Player();
  const ch = (await w.call("/auth/nonce", { wallet })).data;
  check("wrong signature refused", (await w.call("/auth/verify", { nonce: ch.nonce, signature: bs58.encode(new Uint8Array(64)) })).status === 401);
  const ch2 = (await w.call("/auth/nonce", { wallet })).data;
  const signedIn = await w.call("/auth/verify", { nonce: ch2.nonce, signature: bs58.encode(sign(null, Buffer.from(ch2.message), privateKey)) });
  check("real wallet signature signs in", signedIn.data.wallet === wallet && signedIn.data.tier?.label === "Medium");

  const long = new Player(), short = new Player();
  await long.call("/auth/demo", { pct: 2 }); await short.call("/auth/demo", { pct: 2 });
  const seen: any[] = [], ws = new WebSocket(`ws://localhost:${PORT}/ws`, { headers: { cookie: long.cookie } }); ws.on("message", (m) => seen.push(JSON.parse(m.toString()))); ws.on("error", () => {});
  const evil = await new Promise((r) => { const x = new WebSocket(`ws://localhost:${PORT}/ws`, { origin: "https://evil.example" }); x.on("open", () => r(false)); x.on("error", () => r(true)); });
  check("cross-site socket refused", evil);
  for (const [who, side] of [[long, "long"], [short, "short"]] as const) for (const market of ["BTC", "SOL"]) await who.call("/orders", { market, side, margin: 1000, leverage: 100 });
  check("opposite side refused", /other side/.test((await long.call("/orders", { market: "BTC", side: "short", margin: 10, leverage: 10 })).data.error));

  const hit = await until(async () => { for (const x of [long, short]) { const m = (await x.call("/me")).data; if (m.maxed) return { x, m }; } return null; }, 35_000);
  check("live price move hit the cap and auto-closed", hit && hit.m.positions.length === 0, hit ? `paid $${hit.m.paidUsd.toFixed(3)} of $${hit.m.capUsd.toFixed(3)} cap` : "no move big enough");
  if (hit) {
    check("cap respected", hit.m.paidUsd <= hit.m.capUsd * 1.01);
    check("payout sent", await until(async () => (await p.call(`/profile/${hit.m.wallet}`)).data.history.some((h: any) => h.reason === "cap" && h.payoutStatus === "paid"), 8_000));
    check("maxed wallet waits for the refill", /profit cap/.test((await hit.x.call("/orders", { market: "ETH", side: "long", margin: 10, leverage: 10 })).data.error ?? ""));
    check("winner is on the leaderboard", await until(async () => (await p.call("/leaderboard?range=24h")).data.some((r: any) => r.wallet === hit.m.wallet), 8_000));
  }
  check("socket streamed prices, pool and account", ["hello", "quotes", "pool", "me", "bar"].every((t) => seen.some((m) => m.t === t)));
  check("every market is listed", (await p.call("/config")).data.markets.length > 250);
  ws.close();
}
async function roundPart() {
  const w = new Player(ROUND_PORT);
  await until(async () => (await w.call("/health")).data.ok, 15_000);
  const { wallet } = (await w.call("/auth/demo", { pct: 1 })).data;
  const placed = await until(async () => (await w.call("/orders", { market: "AAPL", side: "long", margin: 5, leverage: 1 })).status === 200, 20_000);
  check("stock trade opens", placed);
  const ended = await until(async () => (await w.call(`/profile/${wallet}`)).data.history.find((h: any) => h.market === "AAPL"), 70_000);
  check("round end auto-closed the open stock trade", ended?.reason === "round", ended?.reason);
  check("receipt prints the finished round", await until(async () => { const r = (await w.call("/receipt")).data; return r?.positions?.some((x: any) => x.reason === "round"); }, 5_000));
  check("receipts need sign-in", (await new Player(ROUND_PORT).call("/receipt")).status === 401);
  check("paper refilled to full", await until(async () => { const m = (await w.call("/me")).data; return m.balance === 1000 && m.allotment === 1000; }, 5_000));
  const claims = (await w.call("/pool")).data.claims; check("fee claims arrive every 10s", claims.length >= 2 && claims[0].at - claims[1].at < 12_000, `${claims.length} claims`);
}
try { await Promise.all([capPart(), roundPart()]); }
finally {
  for (const c of children) c.kill(); await wait(500); rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
if (failed) { console.log(output.slice(-1500)); process.exit(1); }
console.log("All checks passed");
