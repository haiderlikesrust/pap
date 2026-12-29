import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Exactly one server may run the game and pay people. It holds an exclusive lock on a tiny SQLite file for as long as it
 * lives, and the kernel drops that lock when the process ends for any reason. Works across containers that share a local
 * volume, not on network storage.
 */
export function tryLock(path: string): { release(): void } | null {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 0 });
  try { db.exec("BEGIN EXCLUSIVE"); return { release: () => db.close() }; }
  catch (e) {
    db.close();
    const code = ((e as { errcode?: number }).errcode ?? 0) & 0xff;
    if (code !== 5 && code !== 6) throw e; // anything but "busy" or "locked" is a real fault
    return null;
  }
}

/** Keeps the lock until the process ends. */
let held: { release(): void } | null = null;
export async function waitForLock(path: string) {
  for (let i = 0; !(held = tryLock(path)); i++) {
    if (i % 40 === 0) console.log("Another Papermint server is using this database. Waiting for it to stop.");
    await new Promise((r) => setTimeout(r, 250));
  }
}
