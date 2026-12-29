// Rebuilds the icon and banner files in public/ from the logo and the raw artwork in brand/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
mkdirSync("public", { recursive: true });
const paths = readFileSync("public/logo.svg", "utf8").match(/<path.*(?=<\/svg>)/s)[0];
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#0c3a2b"/><g transform="translate(-48 -40) scale(.845)">${paths}</g></svg>`;
writeFileSync("public/favicon.svg", icon);
for (const size of [180, 512, 1024]) await sharp(Buffer.from(icon), { density: 200 }).resize(size).png().toFile(`public/icon-${size}.png`);
await sharp("brand/banner-raw.png").resize(1800).jpeg({ quality: 84, mozjpeg: true }).toFile("public/banner-art.jpg");

// Profile pictures and PnL card backgrounds.
import { existsSync, readdirSync } from "node:fs";
mkdirSync("public/pfp", { recursive: true });
for (const [i, f] of readdirSync("brand/pfp").filter((f) => f.endsWith(".png")).sort().entries()) await sharp(`brand/pfp/${f}`).resize(256, 256).webp({ quality: 84 }).toFile(`public/pfp/${i}.webp`);
mkdirSync("public/badges", { recursive: true });
if (existsSync("brand/badges")) for (const f of readdirSync("brand/badges").filter((f) => f.endsWith(".png"))) await sharp(`brand/badges/${f}`).resize(256, 256).webp({ quality: 86 }).toFile(`public/badges/${f.replace(".png", ".webp")}`);
mkdirSync("public/cards", { recursive: true });
if (existsSync("brand/cards")) for (const f of readdirSync("brand/cards").filter((f) => f.endsWith(".png"))) await sharp(`brand/cards/${f}`).resize(1600, 900, { fit: "cover", position: "right" }).webp({ quality: 86 }).toFile(`public/cards/${f.replace(".png", ".webp")}`);
