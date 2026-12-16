/** Offline checks of the automatic Threads renewal: `pnpm test:threads-renewal`. */
import assert from "node:assert/strict";
import { ThreadsTokenDeadError } from "@/lib/social-publishing/oauth/threads";
import { renewThreads, threadsExpiry, threadsRenewalDue } from "@/lib/social-publishing/threads-renewal";

const NOW = new Date("2026-12-28T08:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 864e5);
const ahead = (days: number) => new Date(NOW.getTime() + days * 864e5);

// Weekly, never before Threads accepts it (24 hours), and an undated connection as soon as possible.
assert.equal(threadsRenewalDue({ tokenExpiresAt: ahead(53), updatedAt: ago(7) }, NOW), true);
assert.equal(threadsRenewalDue({ tokenExpiresAt: ahead(58), updatedAt: ago(2) }, NOW), false);
assert.equal(threadsRenewalDue({ tokenExpiresAt: null, updatedAt: ago(0.5) }, NOW), false);
assert.equal(threadsRenewalDue({ tokenExpiresAt: null, updatedAt: ago(2) }, NOW), true);
assert.equal(threadsExpiry({ tokenExpiresAt: null, updatedAt: ago(10) }).getTime(), ahead(50).getTime());

type R = { id: string; accessToken: string; tokenExpiresAt: Date | null; updatedAt: Date };
async function run(rows: R[], answer: (token: string) => "ok" | "dead" | "down") {
  const saved: string[] = [], retired: string[] = [];
  const report = await renewThreads({
    list: async () => rows,
    refresh: async (t) => { const a = answer(t); if (a === "dead") throw new ThreadsTokenDeadError("session invalidated"); if (a === "down") throw new Error("HTTP 500"); return { accessToken: t + "+", expiresAt: ahead(60) }; },
    save: async (id, token, exp) => { assert.equal(exp.getTime(), ahead(60).getTime()); saved.push(`${id}:${token}`); },
    retire: async (id) => { retired.push(id); },
  }, NOW);
  return { ...report, saved, retired };
}
const row = (id: string, left: number | null, age: number): R => ({ id, accessToken: id, tokenExpiresAt: left === null ? null : ahead(left), updatedAt: ago(age) });

async function main() {
  const fine = await run([row("a", 53, 7)], () => "ok");
  assert.deepEqual([fine.saved, fine.alert], [["a:a+"], null]);

  // Two logins, one dead: it is retired in silence, because the other one publishes.
  const two = await run([row("good", 58, 2), row("old", null, 96)], () => "dead");
  assert.deepEqual([two.retired, two.saved, two.alert], [["old"], [], null]);

  // The only connection died: Isaac has to know.
  assert.match((await run([row("a", 30, 30)], () => "dead")).alert ?? "", /se desconectó/);

  // A passing failure never retires anything, and warns only when the end is near.
  const down = await run([row("a", 40, 20)], () => "down");
  assert.deepEqual([down.retired, down.alert], [[], null]);
  assert.match((await run([row("a", 12, 48)], () => "down")).alert ?? "", /vence en 12 días/);

  assert.deepEqual((await run([], () => "ok")).alert, null);
  console.log("threads renewal: ok");
  process.exit(0);
}
void main();
