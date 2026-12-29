import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { tryLock } from "../server/lock.ts";

test("only one server can hold the game, and a killed one lets go", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pm-lock-")), path = join(dir, "x.lock"), mod = new URL("../server/lock.ts", import.meta.url).href;
  const other = spawn(process.execPath, ["--input-type=module", "-e", `import { waitForLock } from ${JSON.stringify(mod)}; await waitForLock(${JSON.stringify(path)}); console.log("held"); setInterval(() => {}, 1000);`]);
  await new Promise((r) => other.stdout.once("data", r));
  assert.equal(tryLock(path), null);
  other.kill("SIGKILL");
  await new Promise((r) => other.once("exit", r));
  const mine = tryLock(path);
  assert.ok(mine);
  mine.release();
  rmSync(dir, { recursive: true, force: true });
});
