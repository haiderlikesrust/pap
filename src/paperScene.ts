import * as THREE from "three";

// Printed paper notes drift down and fold into mint leaves. One mesh per sheet, re-posed on the CPU each frame.
const U = 16, V = 3; // creases along the note, strips per half
const LEN = 2.3, HALF = 0.54;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const grid: { u: number; v: number; i: number }[] = [];
const uvs: number[] = [];
for (let i = 0; i < U; i++) for (let j = -V; j < V; j++) {
  const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]];
  for (const [a, b] of q) { grid.push({ u: a / U, v: b / V, i: a }); uvs.push(a / U, (b / V + 1) / 2); }
}

function pose(out: Float32Array, fold: number, phase: number, t: number) {
  const crease = smooth(0, 0.55, fold), shape = smooth(0.25, 1, fold), curl = 1 - shape;
  for (let k = 0; k < grid.length; k++) {
    const { u, v, i } = grid[k], a = Math.abs(v);
    const w = 0.7 * Math.sin(Math.PI * Math.pow(u, 0.82)) ** 0.85 * (1 + (i % 2 ? 0.05 : -0.03));
    const leafX = (u - 0.5) * 2.4 + a * 0.3 * Math.sin(Math.PI * u), leafY = v * w;
    const noteX = (u - 0.5) * LEN, noteY = v * HALF;
    const wave = Math.sin(u * 5.2 + phase + t * 0.9) * 0.13 + Math.sin(u * 2.3 - t * 0.6 + phase) * 0.1;
    const pleat = (i % 2 ? 1 : -1) * 0.075 * crease * Math.min(1, a * 1.6) * Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
    const keel = a * 0.26 * crease * (0.4 + w);
    const bend = Math.sin(Math.PI * u) * 0.16 * shape;
    out[k * 3] = mix(noteX, leafX, shape); out[k * 3 + 1] = mix(noteY, leafY, shape); out[k * 3 + 2] = wave * curl + pleat + keel + bend;
  }
}

function noteTexture() {
  const c = document.createElement("canvas"); c.width = 1024; c.height = 480;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, 1024, 480);
  g.strokeStyle = "rgba(15,103,75,.5)"; g.lineWidth = 5; g.strokeRect(34, 34, 956, 412);
  g.lineWidth = 1.6; g.strokeStyle = "rgba(15,103,75,.42)";
  for (let r = 0; r < 26; r++) { g.beginPath(); for (let a = 0; a <= 360; a += 2) { const th = (a * Math.PI) / 180, R = 118 + 34 * Math.sin(8 * th + r * 0.24) + r * 1.4; g.lineTo(512 + R * Math.cos(th) * 1.25, 240 + R * Math.sin(th)); } g.closePath(); g.stroke(); }
  g.fillStyle = "rgba(15,103,75,.8)"; g.font = "700 92px 'Schibsted Grotesk Variable', sans-serif";
  g.textBaseline = "top"; g.fillText("1000", 66, 62); g.textAlign = "right"; g.textBaseline = "bottom"; g.fillText("1000", 958, 424);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

interface Sheet { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; x: number; z: number; size: number; speed: number; offset: number; phase: number; spin: number; leaf: THREE.Color; push: THREE.Vector2; hero: boolean }

/** Returns a cleanup function, or null when WebGL isn't available. */
export function startPaperScene(canvas: HTMLCanvasElement): (() => void) | null {
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" }); } catch { return null; }
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);
  camera.position.z = 14;
  scene.add(new THREE.HemisphereLight("#ffffff", "#c6ddd2", 1.7));
  const sun = new THREE.DirectionalLight("#fff8ec", 1.85);
  sun.position.set(-5, 8, 9); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 9; sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 8, bottom: -8, near: 1, far: 30 });
  scene.add(sun);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(50, 30), new THREE.ShadowMaterial({ color: "#0f3d2d", opacity: 0.17 }));
  wall.position.z = -2.2; wall.receiveShadow = true; scene.add(wall);

  const map = noteTexture(), paper = new THREE.Color("#dcefe6"), leaves = ["#7cd3b0", "#48b58b", "#a3dcc4", "#14704f"].map((c) => new THREE.Color(c));
  const uv = new THREE.Float32BufferAttribute(uvs, 2), sheets: Sheet[] = [];
  const COUNT = 15;
  for (let n = 0; n < COUNT; n++) {
    const geo = new THREE.BufferGeometry(), hero = n === 0;
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(grid.length * 3), 3)); geo.setAttribute("uv", uv);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, flatShading: true, roughness: 0.92 }));
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; scene.add(mesh);
    const r = (k: number) => { const s = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
    sheets.push({ mesh, hero, x: hero ? 0.5 : (n % 7) / 6, z: hero ? 1.4 : -1 + r(1) * 1.7, size: hero ? 1.75 : 0.5 + r(2) * 0.42, speed: 0.021 + r(3) * 0.014, offset: (n * 0.381) % 1, phase: r(4) * 6.28, spin: r(5) < 0.5 ? -1 : 1, leaf: leaves[hero ? 0 : n % leaves.length], push: new THREE.Vector2() });
  }

  const pointer = new THREE.Vector2(99, 99), look = new THREE.Vector2(), vel = new THREE.Vector2();
  let w = 1, h = 1, wide = true, halfW = 6, halfH = 4;
  const resize = () => {
    w = canvas.clientWidth || 1; h = canvas.clientHeight || 1; wide = w > 860;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    halfH = Math.tan((17 * Math.PI) / 180) * 14; halfW = halfH * camera.aspect;
    if (still) draw(9);
  };
  const move = (e: PointerEvent) => {
    const b = canvas.getBoundingClientRect(), x = ((e.clientX - b.left) / w) * 2 - 1, y = 1 - ((e.clientY - b.top) / h) * 2;
    if (pointer.x < 50) vel.set((x - pointer.x) * halfW, (y - pointer.y) * halfH);
    pointer.set(x, y);
  };
  function draw(t: number) {
    look.lerp(pointer.x < 50 ? pointer : new THREE.Vector2(), 0.04);
    camera.position.x = look.x * 0.5; camera.position.y = look.y * 0.3; camera.lookAt(look.x * 0.15, look.y * 0.1, 0);
    for (const s of sheets) {
      const m = s.mesh; let fold: number;
      if (s.hero) {
        const c = (t * 0.085 + 0.1) % 1; // note -> leaf -> note, resting at each end
        fold = smooth(0.12, 0.42, c) - smooth(0.76, 0.98, c);
        m.position.set(wide ? halfW * 0.47 : halfW * 0.08, (wide ? 0.25 : halfH * 0.46) + Math.sin(t * 0.7) * 0.14, s.z);
        m.rotation.set(-0.25 + Math.sin(t * 0.5) * 0.1, 0.32 * Math.sin(t * 0.35) - 0.1, 0.42 + Math.sin(t * 0.4) * 0.07);
        m.scale.setScalar(wide ? Math.min(1.75, halfW * 0.29) : Math.min(1.15, halfW * 0.5));
      } else {
        const p = (t * s.speed + s.offset) % 1;
        fold = smooth(0.24, 0.5, p);
        const range = wide ? mix(-0.02, 1.02, s.x) : mix(-1, 1, s.x), y = mix(halfH + 1.6, -halfH - 1.6, p);
        m.position.set(range * halfW + Math.sin(p * 13 + s.phase) * 0.45 + s.push.x, y + s.push.y, s.z);
        m.rotation.set(Math.sin(p * 9 + s.phase) * 0.7, Math.cos(p * 7 + s.phase) * 0.6, s.phase + s.spin * p * 4);
        m.scale.setScalar(s.size * (wide ? 1 : 0.7));
        const dx = m.position.x - pointer.x * halfW, dy = m.position.y - pointer.y * halfH, near = Math.exp(-(dx * dx + dy * dy) / 2.2);
        s.push.x += vel.x * near * 0.35; s.push.y += vel.y * near * 0.35; s.push.multiplyScalar(0.985);
      }
      pose(m.geometry.attributes.position.array as Float32Array, fold, s.phase, t); m.geometry.attributes.position.needsUpdate = true;
      m.material.color.copy(paper).lerp(s.leaf, smooth(0.2, 0.9, fold));
    }
    vel.multiplyScalar(0.8);
    renderer.render(scene, camera);
  }
  let frame = 0, visible = true, start = performance.now() - 6000;
  const loop = () => { frame = 0; if (!visible || document.hidden) return; draw((performance.now() - start) / 1000); frame = requestAnimationFrame(loop); };
  const wake = () => { if (!still && !frame && visible && !document.hidden) frame = requestAnimationFrame(loop); };
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }); io.observe(canvas);
  const ro = new ResizeObserver(resize); ro.observe(canvas);
  if (!still) addEventListener("pointermove", move, { passive: true });
  document.addEventListener("visibilitychange", wake);
  resize(); wake();
  return () => {
    cancelAnimationFrame(frame); io.disconnect(); ro.disconnect(); removeEventListener("pointermove", move); document.removeEventListener("visibilitychange", wake);
    for (const s of sheets) { s.mesh.geometry.dispose(); s.mesh.material.dispose(); }
    map.dispose(); wall.geometry.dispose(); renderer.dispose();
  };
}
