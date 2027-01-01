/** Live mode without a coin: every address shows one page that says so. No game, no prices, no wallet, no database. */
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { X_HANDLE } from "../shared/brand.ts";
import { config } from "./config.ts";

const html = readFileSync("dist/soon.html", "utf8").replaceAll("__ORIGIN__", config.publicUrl ?? "").replaceAll("__X__", X_HANDLE);
/** What this page uses. Everything else in dist belongs to the full site and stays shut. */
const files = /^\/(assets\/[\w.-]+\.(css|woff2?)|art\/(straw|ice|slice)\.webp|(logo|favicon|icon-180|banner)\.(webp|png))$/;
const file = serveStatic({ root: "./dist" });

const app = new Hono();
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
});
app.get("/api/live", (c) => c.json({ ok: true }));
app.get("/api/health", (c) => c.json({ ok: true, waiting: true }));
app.all("/api/*", (c) => c.json({ error: "The coin isn't out yet." }, 404));
app.get("*", (c, next) => (files.test(c.req.path) ? file(c, next) : next()));
app.get("/assets/*", (c) => c.text("Not found", 404));
app.get("*", (c) => { c.header("Cache-Control", "no-cache"); return c.html(html); });

const server = serve({ fetch: app.fetch, port: config.port }) as Server;
server.on("error", (e) => { console.error(`Could not listen on port ${config.port}:`, e.message); process.exit(1); });
console.log(`No coin yet: every page on http://localhost:${config.port} says so. Fill in MINT and DEV_WALLET_KEY and restart to open the game.`);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { server.close(); process.exit(0); });
