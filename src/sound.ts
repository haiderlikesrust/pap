import { saved } from "./store.ts";

/** Every sound is made on the spot from noise and tones, so there is nothing to download. Off until someone turns it on. */
let on = saved.get("pm.sound") === "on", ctx: AudioContext | null = null;
export const soundOn = () => on;
function ready(): AudioContext | null {
  if (!on || typeof AudioContext === "undefined") return null;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}
export function setSound(next: boolean) { on = next; saved.set("pm.sound", next ? "on" : "off"); if (next) play("clink"); }
// Browsers only allow audio after a click or key press.
for (const e of ["pointerdown", "keydown"]) addEventListener(e, () => void ready(), { once: true });

let hiss: AudioBuffer | null = null;
function noise(c: AudioContext, len: number, vol: number, sweep: [number, number], q: number, gurgle = 0) {
  if (!hiss) { hiss = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = hiss.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const t = c.currentTime, src = c.createBufferSource(), band = c.createBiquadFilter(), gain = c.createGain();
  src.buffer = hiss; src.loop = true; band.type = "bandpass"; band.Q.value = q;
  band.frequency.setValueAtTime(sweep[0], t); band.frequency.exponentialRampToValueAtTime(sweep[1], t + len);
  gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(vol, t + 0.06); gain.gain.setValueAtTime(vol, t + len * 0.75); gain.gain.linearRampToValueAtTime(0, t + len);
  src.connect(band).connect(gain).connect(c.destination);
  if (gurgle) { const wob = c.createOscillator(), depth = c.createGain(); wob.frequency.value = gurgle; depth.gain.value = vol * 0.8; wob.connect(depth).connect(gain.gain); wob.start(t); wob.stop(t + len * 0.75); }
  src.start(t); src.stop(t + len);
}
function tone(c: AudioContext, hz: number, at: number, len: number, vol: number) {
  const t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
  o.type = "sine"; o.frequency.value = hz; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + len);
}
export function play(what: "clink" | "slurp" | "pour" | "spill" | "bell") {
  const c = ready();
  if (!c || document.hidden) return;
  if (what === "clink") { tone(c, 2350, 0, 0.35, 0.07); tone(c, 3530, 0.02, 0.28, 0.04); }
  else if (what === "slurp") { noise(c, 1.1, 0.22, [420, 2400], 3, 23); tone(c, 880, 1.05, 0.4, 0.07); tone(c, 1318, 1.15, 0.5, 0.06); }
  else if (what === "pour") noise(c, 1.5, 0.14, [380, 1500], 2, 11);
  else if (what === "spill") noise(c, 0.4, 0.12, [1100, 260], 1.5);
  else { tone(c, 1046, 0, 0.9, 0.07); tone(c, 1046, 0.32, 1.1, 0.07); }
}
