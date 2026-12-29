// Downloads every live market's logo from Hyperliquid and saves it as a small round-safe WebP in public/markets.
// Run again when new markets are listed: node scripts/logos.mjs
import { existsSync, mkdirSync } from "node:fs";
import sharp from "sharp";
import { fetchMarkets } from "../server/markets.ts";
const BROKEN = new Set(["2Z"]); // the source file is a missing-image placeholder
const force = process.argv.includes("--force"), S = 128;
mkdirSync("public/markets", { recursive: true });
const todo = (await fetchMarkets(100, new Map())).filter((m) => !BROKEN.has(m.id) && (force || !existsSync(`public/markets/${m.id}.webp`))), missing = [];
async function one(m) {
  try {
    const alt = m.kind === "crypto" ? [m.feed, m.feed.replace(/^k/, "")] : ["xyz", "para", "vntl", "km", "io", "flx", "cash"].map((d) => `${d}:${m.symbol}`);
    let res;
    for (const name of alt) { res = await fetch(`https://app.hyperliquid.xyz/coins/${name}.svg`, { signal: AbortSignal.timeout(15000) }); if (res.ok && res.headers.get("content-type")?.includes("svg")) break; res = null; }
    if (!res) throw new Error("no logo");
    const svg = Buffer.from(await res.arrayBuffer()), opt = { limitInputPixels: false }, meta = await sharp(svg, opt).metadata();
    const density = Math.min(2400, Math.max(1, (72 * S * 2) / Math.max(meta.width, meta.height)));
    const art = await sharp(svg, { ...opt, density }).resize(S, S, { fit: "contain", background: "#0000" }).ensureAlpha().raw().toBuffer();
    let inside = 0, solid = 0, light = 0, n = 0;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4, a = art[i + 3];
      if (Math.hypot(x - S / 2, y - S / 2) < S / 2 - 3) { inside++; if (a > 200) solid++; }
      if (a > 128) { n++; light += 0.3 * art[i] + 0.59 * art[i + 1] + 0.11 * art[i + 2]; }
    }
    if (!n) throw new Error("blank");
    let out = sharp(art, { raw: { width: S, height: S, channels: 4 } });
    if (solid / inside < 0.93) { // artwork without its own badge: shrink it onto one that contrasts
      const k = Math.round(S * (solid / inside < 0.35 ? 0.66 : 0.72)), small = await out.png().toBuffer().then((b) => sharp(b).trim().resize(k, k, { fit: "contain", background: "#0000" }).png().toBuffer());
      out = sharp({ create: { width: S, height: S, channels: 4, background: light / n > 165 ? "#0d2b23" : "#ffffff" } }).composite([{ input: small, gravity: "centre" }]);
    }
    await out.webp({ quality: 88 }).toFile(`public/markets/${m.id}.webp`);
  } catch (e) { missing.push(`${m.id} (${e.message.slice(0, 40)})`); }
}
await Promise.all(Array.from({ length: 10 }, async () => { while (todo.length) await one(todo.shift()); }));
console.log("done; without a logo:", missing.length ? missing.join(", ") : "none");
