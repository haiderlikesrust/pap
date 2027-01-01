import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("live mode without a coin shows one page and opens nothing else", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "slurp-soon-")), port = 20_000 + Math.floor(Math.random() * 20_000);
  mkdirSync(join(dir, "dist/assets"), { recursive: true });
  copyFileSync("soon.html", join(dir, "dist/soon.html"));
  for (const f of ["index.html", "assets/index.js", "assets/soon.css"]) writeFileSync(join(dir, "dist", f), `contents of ${f}`);
  const env = { ...process.env, MODE: "live", MINT: " ", DEV_WALLET_KEY: "", PORT: String(port), PUBLIC_URL: "https://slurp.test" };
  const server = spawn(process.execPath, [resolve("server/index.ts")], { cwd: dir, env, stdio: "ignore" });
  t.after(async () => { const gone = once(server, "exit"); server.kill(); await gone; rmSync(dir, { recursive: true, force: true }); });
  const get = async (path: string) => { const r = await fetch(`http://127.0.0.1:${port}${path}`); return { status: r.status, body: await r.text() }; };
  for (let i = 0; ; i++) {
    try { await get("/api/live"); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)); }
  }

  for (const path of ["/", "/trade", "/pool", "/index.html"]) {
    const { status, body } = await get(path);
    assert.equal(status, 200, path);
    assert.match(body, /<h1>The coin isn't out yet<\/h1>/, path);
    assert.match(body, /content="https:\/\/slurp\.test\/banner\.png"/, path);
    assert.doesNotMatch(body, /__[A-Z]+__/, path);
  }
  assert.equal((await get("/assets/soon.css")).body, "contents of assets/soon.css");
  assert.equal((await get("/assets/index.js")).status, 404);
  assert.deepEqual(JSON.parse((await get("/api/health")).body), { ok: true, waiting: true });
  for (const path of ["/api/config", "/api/pool"]) assert.equal((await get(path)).status, 404, path);
  assert.equal(existsSync(join(dir, "data")), false, "no database is created");
});
