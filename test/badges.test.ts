import assert from "node:assert/strict";
import test from "node:test";
import { badgesFor } from "../server/badges.ts";
import { openDb } from "../server/db.ts";

const kind = (m: string) => (m === "TSLA" ? "stock" as const : "crypto" as const);
function trades(list: { market?: string; side?: string; lev?: number; usd?: number; reason?: string; open?: boolean }[]) {
  const db = openDb(":memory:");
  const add = db.prepare("INSERT INTO positions (wallet, round_id, market, side, margin, leverage, entry, opened_at, closed_at, payout_usd, payout_lamports, reason) VALUES ('ann', 1, ?, ?, 10, ?, 1, ?, ?, ?, ?, ?)");
  list.forEach((t, i) => add.run(t.market ?? "BTC", t.side ?? "long", t.lev ?? 5, i, t.open ? null : i + 100, t.usd ?? 0, Math.round((t.usd ?? 0) * 1e7), t.open ? null : t.reason ?? "manual"));
  return badgesFor(db, "ann", kind);
}

test("no wins means no badges", () => assert.deepEqual(trades([{}, { side: "short" }, { lev: 100 }, { open: true }]), {}));
test("a streak is broken by a loss but not by a voided trade", () => {
  assert.equal(trades([{ usd: 1 }, { usd: 1 }, {}, { usd: 1 }]).streak, undefined);
  assert.equal(trades([{ usd: 1 }, { usd: 1 }, { reason: "void" }, { usd: 1 }]).streak, 103);
});
test("each badge is dated by the trade that earned it", () => {
  assert.deepEqual(trades([{ usd: 5 }, { usd: 150, market: "TSLA", side: "short", lev: 50, reason: "cap" }]), { first: 100, big: 101, bear: 101, both: 101, cap: 101, lever: 101 });
  assert.equal(trades(Array.from({ length: 10 }, () => ({ usd: 1 }))).ten, 109);
});
