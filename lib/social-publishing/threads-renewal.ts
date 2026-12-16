/**
 * Keeps the Threads connection alive. Its access lasts 60 days, has no separate refresh token, and can only be
 * renewed while it still works (after that Isaac has to reconnect by hand). So it is renewed every week, not at the
 * last minute: one bad run, or a month of them, loses nothing.
 *
 * A connection Threads reports as dead (password changed, access revoked) is retired: with two logins connected, the
 * publisher could otherwise pick the dead one. Isaac gets a Telegram line only when no working connection is left, or
 * when renewals keep failing and the end is near.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { socialPlatformConnections } from "@/lib/db/schema";
import { decryptToken, encryptToken } from "./token-crypto";
import { refreshThreadsToken, ThreadsTokenDeadError } from "./oauth/threads";

const DAY = 864e5;
export const THREADS_LIFE_DAYS = 60;
const RENEW_WHEN_OLDER_THAN_DAYS = 6; // the job is weekly (and runs more often when the PC asks before posting)
const WARN_DAYS_LEFT = 21;

type Row = { tokenExpiresAt: Date | null; updatedAt: Date };

/** When this access stops working. Connections saved before 2026-12-16 have no date: 60 days from when they were saved. */
export const threadsExpiry = (r: Row) => r.tokenExpiresAt ?? new Date(r.updatedAt.getTime() + THREADS_LIFE_DAYS * DAY);

/** Threads refuses to renew an access less than a day old. One without a date is renewed as soon as it can be. */
export function threadsRenewalDue(r: Row, now = new Date()): boolean {
  const age = now.getTime() - r.updatedAt.getTime();
  return r.tokenExpiresAt ? age >= RENEW_WHEN_OLDER_THAN_DAYS * DAY : age >= 1.05 * DAY;
}

export type RenewalResult = { id: string; platform: "threads"; success: boolean; retired?: boolean; error?: string };
export type RenewalReport = { results: RenewalResult[]; alert: string | null };

type Ports = {
  list: () => Promise<{ id: string; accessToken: string; tokenExpiresAt: Date | null; updatedAt: Date }[]>;
  refresh: (token: string) => Promise<{ accessToken: string; expiresAt: Date }>;
  save: (id: string, accessToken: string, expiresAt: Date) => Promise<void>;
  retire: (id: string) => Promise<void>;
};

const live: Ports = {
  list: async () => (await db.select().from(socialPlatformConnections).where(and(eq(socialPlatformConnections.platform, "threads"), eq(socialPlatformConnections.status, "active"))))
    .map((r) => ({ id: r.id, accessToken: decryptToken(r.accessToken), tokenExpiresAt: r.tokenExpiresAt, updatedAt: r.updatedAt })),
  refresh: refreshThreadsToken,
  save: async (id, accessToken, expiresAt) => {
    await db.update(socialPlatformConnections).set({ accessToken: encryptToken(accessToken), tokenExpiresAt: expiresAt, updatedAt: new Date() }).where(eq(socialPlatformConnections.id, id));
  },
  retire: async (id) => {
    await db.update(socialPlatformConnections).set({ status: "revoked", updatedAt: new Date() }).where(eq(socialPlatformConnections.id, id));
  },
};

export async function renewThreads(ports: Ports = live, now = new Date()): Promise<RenewalReport> {
  const rows = await ports.list();
  const results: RenewalResult[] = [];
  let dead = 0;
  const failing: number[] = []; // days left of each connection that couldn't be renewed
  for (const r of rows) {
    if (!threadsRenewalDue(r, now)) continue;
    try {
      const fresh = await ports.refresh(r.accessToken);
      await ports.save(r.id, fresh.accessToken, fresh.expiresAt);
      results.push({ id: r.id, platform: "threads", success: true });
    } catch (e) {
      const error = (e as Error).message.slice(0, 200);
      if (e instanceof ThreadsTokenDeadError) {
        await ports.retire(r.id);
        dead++;
        results.push({ id: r.id, platform: "threads", success: false, retired: true, error });
      } else {
        failing.push(Math.floor((threadsExpiry(r).getTime() - now.getTime()) / DAY));
        results.push({ id: r.id, platform: "threads", success: false, error });
      }
    }
  }
  // With another healthy connection there is nothing for Isaac to do.
  const left = rows.length - dead;
  const daysLeft = left > 0 && failing.length === left ? Math.max(...failing) : Infinity;
  const alert = rows.length && !left
    ? "⚠️ Threads se desconectó (Meta cerró la sesión) y los episodios no van a salir ahí hasta que lo conectes otra vez."
    : daysLeft <= WARN_DAYS_LEFT ? `⚠️ No pude renovar la conexión de Threads y vence en ${Math.max(0, daysLeft)} días. Conéctala otra vez para que no se corte.` : null;
  return { results, alert };
}
