/**
 * The 15-minute check of the comments inbox, as a QStash schedule (a Vercel cron would be another daily-only slot, and
 * the project keeps frequent jobs on QStash).
 *
 *   pnpm social:comments-schedule            create or update it (same id, so running it twice changes nothing)
 *   pnpm social:comments-schedule --status   show it
 *   pnpm social:comments-schedule --stop     remove it
 */
import "dotenv/config";
import { Client } from "@upstash/qstash";

const ID = "social-comments";
async function main() {
  const token = process.env.QSTASH_TOKEN?.trim(), base = process.env.QSTASH_TARGET_BASE_URL?.trim().replace(/\/$/, "") || "https://www.isaacplans.com";
  if (!token) throw new Error("QSTASH_TOKEN is not set");
  const client = new Client({ token, ...(process.env.QSTASH_URL ? { baseUrl: process.env.QSTASH_URL.trim().replace(/\/$/, "") } : {}) });
  if (process.argv.includes("--stop")) { await client.schedules.delete(ID); console.log("stopped"); return; }
  if (!process.argv.includes("--status")) await client.schedules.create({ scheduleId: ID, destination: `${base}/api/queue/social-comments`, cron: "*/15 * * * *", body: "{}", headers: { "Content-Type": "application/json" }, retries: 2 });
  const s = (await client.schedules.list()).find((x) => x.scheduleId === ID);
  console.log(s ? `${s.scheduleId}: ${s.cron} → ${s.destination}${s.isPaused ? " (paused)" : ""}` : "no schedule");
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
