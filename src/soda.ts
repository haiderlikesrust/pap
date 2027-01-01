// The landing hero is a glass of soda. Its level is the time left in the round, so it drains for ten minutes and is then poured full again.
const GAP = 10; // px between surface columns
const SODA = "#ff7a12", BACK = "#ffa24d", SHINE = "#ffb974", BUBBLE = "rgba(255,226,190,.5)";
interface Body { img: HTMLImageElement; w: number; h: number; r: number; x: number; y: number; vx: number; vy: number; a: number; lean: number; sink: number; fixed?: boolean }
interface Drop { x: number; y: number; vx: number; vy: number; r: number }

export function startSoda(canvas: HTMLCanvasElement, hero: HTMLElement, left: () => number): (() => void) | null {
  const g = canvas.getContext("2d");
  if (!g) return null;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const load = (n: string) => { const i = new Image(); i.onload = () => { if (still) paint(); }; i.src = `/art/${n}.webp`; return i; };
  const ice = load("ice"), slice = load("slice"), straw = load("straw");
  let W = 0, H = 0, full = 0, wide = true, shown = still ? left() : 0, pouring = !still, t = 0, frame = 0, last = 0, seen = true, dead = false, label = -1;
  let y = new Float32Array(2), v = new Float32Array(2), bodies: Body[] = [], drops: Drop[] = [];
  const bubbles = Array.from({ length: 26 }, () => ({ x: Math.random(), y: Math.random(), r: 2 + Math.random() * 6, s: 0.03 + Math.random() * 0.05 }));
  const mouse = { x: 0, y: 0, dx: 0, dy: 0, held: null as Body | null };

  // A full glass stops just under the text, however the text wraps.
  const base = () => { const empty = full + (H - full) * 0.72; return empty + (full - empty) * shown; };
  const swell = (x: number) => Math.sin(x / 210 + t * 0.9) * 7 + Math.sin(x / 83 - t * 1.4) * 3;
  const surf = (x: number) => { const i = Math.max(0, Math.min(y.length - 1.001, x / GAP)), k = Math.floor(i); return base() + swell(x) + y[k] + (y[k + 1] - y[k]) * (i - k); };
  const push = (x: number, f: number, spread = 5) => { const c = Math.round(x / GAP); for (let i = -spread; i <= spread; i++) if (v[c + i] !== undefined) v[c + i] += f * (0.5 + 0.5 * Math.cos((i / (spread + 1)) * Math.PI)); };
  const splash = (x: number, power: number) => { push(x, power * 0.8, 7); const at = surf(x); for (let i = 0; i < power; i++) drops.push({ x: x + (Math.random() - 0.5) * 40, y: at - 6, vx: (Math.random() - 0.5) * 7, vy: -4 - Math.random() * power * 0.6, r: 3 + Math.random() * 8 }); if (drops.length > 90) drops.splice(0, drops.length - 90); };

  function size() {
    const b = hero.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1), was = W;
    W = b.width; H = b.height; wide = W > 860;
    const text = (hero.querySelector(wide ? ".hero-copy p" : ".hero-copy")?.getBoundingClientRect().bottom ?? b.top) - b.top; full = Math.min(H * 0.86, Math.max(H * 0.5, text + (wide ? 34 : 160)));
    canvas.width = W * dpr; canvas.height = H * dpr; g!.setTransform(dpr, 0, 0, dpr, 0, 0); g!.imageSmoothingQuality = "high";
    const n = Math.ceil(W / GAP) + 2;
    if (n !== y.length) { y = new Float32Array(n); v = new Float32Array(n); }
    if (!was || was > 860 !== wide) {
      const k = wide ? Math.min(1.15, W / 1440) : 0.62;
      const one = (img: HTMLImageElement, w: number, h: number, x: number, lean: number, sink: number, fixed = false): Body => ({ img, w: w * k, h: h * k, r: (w * k) / 2, x: x * W, y: -h * k - x * 500, vx: 0, vy: 0, a: lean, lean, sink, fixed });
      bodies = [
        one(straw, 193, 760, wide ? 0.76 : 0.72, 0.2, wide ? -0.03 : 0.15, true),
        one(ice, 176, 176, wide ? 0.61 : 0.2, -0.2, -0.06), one(slice, 200, 200, wide ? 0.88 : 0.47, 0.3, 0.06),
        one(ice, 138, 138, wide ? 0.97 : 0.92, 0.5, 0), ...(wide ? [one(slice, 132, 132, 0.53, -0.5, 0.15)] : []),
      ];
    } else for (const b of bodies) b.x *= W / was;
  }

  function step() {
    t += 1 / 60;
    const want = left();
    if (want - shown > 0.25) pouring = true;
    if (pouring) {
      shown += Math.min(0.011, Math.max(0.002, (want - shown) * 0.04)); const x = W * (wide ? 0.68 : 0.5);
      push(x, 1.6 + Math.random() * 2.2, 3); if (Math.random() < 0.35) drops.push({ x, y: surf(x) - 8, vx: (Math.random() - 0.5) * 6, vy: -3 - Math.random() * 5, r: 3 + Math.random() * 7 });
      if (want - shown < 0.004) pouring = false;
    } else shown += (want - shown) * 0.05;
    for (let i = 1, was = v[0]; i < v.length - 1; i++) { const mid = v[i]; v[i] += (was + v[i + 1] - 2 * mid) * 0.12; was = mid; } // thick soda: smooths out small kinks
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < y.length; i++) v[i] = (v[i] + ((y[i - 1] ?? y[i]) + (y[i + 1] ?? y[i]) - 2 * y[i]) * 0.2 - y[i] * 0.008) * 0.988;
      for (let i = 0; i < y.length; i++) y[i] = Math.max(-70, Math.min(70, y[i] + v[i]));
    }
    const lo = wide ? W * 0.47 : 0;
    for (const b of bodies) {
      if (mouse.held === b) { b.vx = (mouse.x - b.x) * 0.3; b.vy = (mouse.y - b.y) * 0.3; b.x += b.vx; b.y += b.vy; b.a += b.vx * 0.002; continue; }
      const at = surf(b.x), slope = (surf(b.x + b.r) - surf(b.x - b.r)) / (2 * b.r), float = at + b.h * b.sink, under = b.y > float - b.h * 0.4;
      const wasAbove = b.vy > 5 && b.y < float;
      if (under) { b.vy += (float - b.y) * 0.022; b.vy *= 0.92; } else b.vy += 0.6;
      b.y += b.vy;
      if (wasAbove && b.y >= float) splash(b.x, Math.min(10, b.vy * 0.7));
      if (!b.fixed) { b.vx = (b.vx + slope * 0.16 + Math.sin(t * 0.4 + b.r) * 0.004) * (under ? 0.985 : 0.999); b.x += b.vx; if (b.x < lo + b.r) { b.x = lo + b.r; b.vx = Math.abs(b.vx) * 0.5 + 0.1; } if (b.x > W - b.r * 0.7) { b.x = W - b.r * 0.7; b.vx = -Math.abs(b.vx) * 0.5 - 0.1; } }
      b.a += (b.lean + Math.atan(slope) * (b.fixed ? 0.35 : 0.9) - b.a) * 0.06;
    }
    for (const a of bodies) for (const b of bodies) { if (a === b || a.fixed || b.fixed || a.x > b.x) continue; const gap = (a.r + b.r) * 0.95 - (b.x - a.x); if (gap > 0 && Math.abs(a.y - b.y) < a.r + b.r) { a.vx -= gap * 0.004; b.vx += gap * 0.004; } }
    drops = drops.filter((d) => { d.vy += 0.38; d.x += d.vx; d.y += d.vy; if (d.vy > 0 && d.y > surf(d.x)) { push(d.x, d.r * 0.16, 1); return false; } return true; });
    for (const b of bubbles) { b.y -= b.s / 60; if (b.y < 0) { b.y = 1; b.x = Math.random(); } }
  }

  function paint() {
    if (!W) return;
    g!.clearRect(0, 0, W, H);
    const wave = (f: (x: number) => number) => { g!.beginPath(); g!.moveTo(0, H); for (let x = 0; x <= W + GAP; x += GAP) g!.lineTo(x, f(x)); g!.lineTo(W, H); g!.closePath(); };
    g!.fillStyle = BACK; wave((x) => base() - 20 + Math.sin(x / 260 - t * 0.7) * 10 + Math.sin(x / 120 + t) * 4 + y[Math.min(y.length - 1, Math.round(x / GAP))] * 0.45); g!.fill();
    if (pouring && shown < left() - 0.01) {
      const x = W * (wide ? 0.68 : 0.5), w = wide ? 30 : 20, end = surf(x) + 30;
      g!.fillStyle = SODA; g!.beginPath(); g!.moveTo(x - w, 0);
      for (let k = 0; k <= end; k += 20) g!.lineTo(x - w * (1 - 0.25 * (k / end)) + Math.sin(k / 46 - t * 12) * 3, k);
      for (let k = end; k >= 0; k -= 20) g!.lineTo(x + w * (1 - 0.25 * (k / end)) + Math.sin(k / 52 - t * 11) * 3, k);
      g!.fill(); g!.fillStyle = SHINE; g!.fillRect(x - w * 0.5, 0, w * 0.22, Math.max(0, end - 50));
    }
    for (const b of bodies) { if (!b.img.complete || !b.img.naturalWidth) continue; g!.save(); g!.translate(b.x, still ? surf(b.x) + b.h * b.sink : b.y); g!.rotate(b.a); g!.drawImage(b.img, -b.w / 2, -b.h / 2, b.w, b.h); g!.restore(); }
    g!.fillStyle = SODA; for (const d of drops) { g!.beginPath(); g!.arc(d.x, d.y, d.r, 0, 7); g!.fill(); }
    wave(surf); g!.fill();
    g!.strokeStyle = SHINE; g!.lineWidth = 5; g!.lineCap = "round"; g!.beginPath(); for (let x = -GAP; x <= W + GAP; x += GAP) g!.lineTo(x, surf(x) + 9); g!.stroke();
    g!.fillStyle = BUBBLE; for (const b of bubbles) { const x = b.x * W, top = surf(x) + 26, at = top + b.y * (H - top); if (at < H - 4) { g!.beginPath(); g!.arc(x + Math.sin(t * 2 + b.r * 9) * 3, at, b.r, 0, 7); g!.fill(); } }
    const now = Math.round(base()); if (now !== label) hero.style.setProperty("--y", `${(label = now)}px`);
  }

  function run(now: number) {
    if (dead || !seen) return;
    let steps = Math.min(3, Math.round((now - last) / (1000 / 60))); if (steps < 1) { frame = requestAnimationFrame(run); return; }
    last = now; while (steps--) step();
    paint(); frame = requestAnimationFrame(run);
  }
  const spot = (e: PointerEvent) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] as const; };
  const over = (x: number, py: number) => bodies.find((b) => !b.fixed && Math.hypot(b.x - x, b.y - py) < b.r * 0.9) ?? null;
  const move = (e: PointerEvent) => {
    const [x, py] = spot(e); mouse.dx = x - mouse.x; mouse.dy = py - mouse.y; mouse.x = x; mouse.y = py;
    if (!mouse.held && Math.abs(py - surf(x)) < 60) push(x, Math.max(-5, Math.min(5, mouse.dy * 0.22 + Math.abs(mouse.dx) * 0.05)), 4);
    if (e.pointerType === "mouse") canvas.style.cursor = mouse.held ? "grabbing" : over(x, py) ? "grab" : "";
  };
  const down = (e: PointerEvent) => { const [x, py] = spot(e); mouse.x = x; mouse.y = py; if (e.pointerType === "mouse") mouse.held = over(x, py); if (!mouse.held && py > surf(x) - 80) splash(x, 12); };
  const up = () => { mouse.held = null; };

  size();
  const ro = new ResizeObserver(() => { size(); paint(); }); ro.observe(hero);
  if (still) { const tick = setInterval(() => { shown = left(); paint(); }, 1000); paint(); return () => { clearInterval(tick); ro.disconnect(); }; }
  const io = new IntersectionObserver(([x]) => { const was = seen; seen = x.isIntersecting; if (seen && !was) { last = performance.now(); frame = requestAnimationFrame(run); } }); io.observe(hero);
  canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerdown", down); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  last = performance.now(); frame = requestAnimationFrame(run);
  return () => { dead = true; cancelAnimationFrame(frame); ro.disconnect(); io.disconnect(); canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerdown", down); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
}
