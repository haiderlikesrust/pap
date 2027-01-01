// Rebuilds every picture in public/ (except market logos) from the raw Codex artwork in brand/.
// The two banners with text come from scripts/banner.html and scripts/banner-3x1.html.
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import sharp from "sharp";
const dir = (d) => mkdirSync(d, { recursive: true });
const pngs = (d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".png")).sort() : []);

/** Cuts an object out of its flat backdrop. alphaOf turns a pixel into 0..1, then the backdrop is subtracted from the edge pixels so no halo is left. */
async function cut(file, alphaOf) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const back = [data[40 * info.width * 4 + 160], data[40 * info.width * 4 + 161], data[40 * info.width * 4 + 162]];
  for (let i = 0; i < data.length; i += 4) {
    let a = alphaOf(data[i], data[i + 1], data[i + 2]); a = a < 0.05 ? 0 : a > 0.96 ? 1 : a;
    for (let k = 0; k < 3; k++) data[i + k] = a ? Math.min(255, Math.max(0, (data[i + k] - (1 - a) * back[k]) / a)) : 0;
    data[i + 3] = Math.round(a * 255);
  }
  // Crop to the object itself. Faint specks in the backdrop don't count.
  const { width: w, height: h } = info; let l = w, t = h, r = 0, d = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 128) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); d = Math.max(d, y); }
  return sharp(data, { raw: info }).extract({ left: l, top: t, width: r - l + 1, height: d - t + 1 }).png().toBuffer();
}
const green = (f) => cut(f, (r, g, b) => 1 - Math.max(0, g - Math.max(r, b) - 6) / 236);

// Loose objects
dir("public/art");
for (const [n, w] of [["cup", 560], ["ice", 360], ["slice", 400], ["straw", 420]]) if (existsSync(`brand/art/obj-${n}.png`)) await sharp(await green(`brand/art/obj-${n}.png`)).resize({ width: w }).webp({ quality: 88, alphaQuality: 95 }).toFile(`public/art/${n}.webp`);
for (const n of [1, 2, 3, 4]) await sharp(`brand/art/step-${n}.png`).resize(640, 640).webp({ quality: 88 }).toFile(`public/art/step-${n}.webp`);
await sharp("brand/art/empty.png").resize(300, 300).webp({ quality: 86 }).toFile("public/art/empty.webp");
{ const { width, height } = await sharp("brand/art/closing.png").metadata(), x = Math.round(width * 0.42); await sharp("brand/art/closing.png").extract({ left: x, top: 0, width: width - x, height }).webp({ quality: 90 }).toFile("public/art/closing.webp"); }

// Logo: the straw S on its own, and on its aubergine tile. The backdrop is darker than any part of the straw.
const mark = await cut("brand/art/logo.png", (r) => (r - 58) / 80);
await sharp(mark).resize({ height: 160 }).webp({ quality: 92, alphaQuality: 100 }).toFile("public/logo.webp");
const tile = await sharp("brand/art/logo.png").resize(1024, 1024).png().toBuffer();
for (const s of [180, 512, 1024]) await sharp(tile).resize(s).png({ compressionLevel: 9 }).toFile(`public/icon-${s}.png`);
const round = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" rx="230"/></svg>');
await sharp(await sharp(await sharp("brand/art/logo.png").resize(1300, 1300).extract({ left: 138, top: 138, width: 1024, height: 1024 }).png().toBuffer()).composite([{ input: round, blend: "dest-in" }]).png().toBuffer()).resize(96).png().toFile("public/favicon.png");
dir("brand/social");
await sharp(tile).png().toFile("brand/social/logo-1x1.png");
await sharp(mark).resize(900, 900, { fit: "contain", background: "#0000" }).extend({ top: 62, bottom: 62, left: 62, right: 62, background: "#0000" }).png().toFile("brand/social/logo-transparent.png");
if (existsSync("brand/art/wide.png")) { const { width, height } = await sharp("brand/art/wide.png").metadata(), h = Math.round(width / 3); await sharp("brand/art/wide.png").extract({ left: 0, top: Math.round((height - h) * 0.46), width, height: h }).resize(3000, 1000).jpeg({ quality: 90, mozjpeg: true }).toFile("brand/social/banner-3x1-no-text.jpg"); }

// Profile pictures, badges and share cards
for (const d of ["pfp", "badges", "cards"]) dir(`public/${d}`);
for (const f of pngs("brand/pfp")) await sharp(`brand/pfp/${f}`).resize(256, 256).webp({ quality: 86 }).toFile(`public/pfp/${f.replace(".png", ".webp")}`);
for (const f of pngs("brand/badges")) await sharp(`brand/badges/${f}`).resize(256, 256).webp({ quality: 86 }).toFile(`public/badges/${f.replace(".png", ".webp")}`);
for (const f of pngs("brand/cards")) await sharp(`brand/cards/${f}`).resize(1600, 900, { fit: "cover", position: "right" }).webp({ quality: 88 }).toFile(`public/cards/${f.replace(".png", ".webp")}`);
