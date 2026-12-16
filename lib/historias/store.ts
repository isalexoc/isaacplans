/**
 * Historias IUL in the database: what the engine on Isaac's PC reports (episodes, spend, last run) and the
 * pause switch it reads before every run. Shared by scripts/historias and /admin/historias. No server-only:
 * the engine (a tsx script) imports it.
 */
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import { aiCreditLedger, historiasControl, historiasEpisodes, historiasSpend } from "@/lib/db/schema";

export type EpisodeRow = typeof historiasEpisodes.$inferSelect;
export type SpendProvider = "gemini" | "anthropic" | "elevenlabs" | "other";
export type LastRun = { cmd: string; startedAt: string; endedAt?: string; ok?: boolean; message?: string };
export type PlatformResult = { status: "published" | "failed"; permalink?: string; error?: string; at: string };

export const toMicros = (usd: number) => Math.round(usd * 1e6);
export const fromMicros = (m: number | null | undefined) => (m ?? 0) / 1e6;
const KEY = "main";

export async function upsertEpisodeRow(e: {
  id: string; number: number; title: string; format?: string; pillar?: string; hook?: string; status: string;
  airDate?: string | null; durationMs?: number | null; costUsd?: number; videoUrl?: string | null; coverUrl?: string | null;
  results?: Record<string, PlatformResult> | null; note?: string | null;
}): Promise<void> {
  const row = {
    id: e.id, number: e.number, title: e.title, format: e.format ?? null, pillar: e.pillar ?? null, hook: e.hook ?? null,
    status: e.status, airDate: e.airDate ?? null, durationMs: e.durationMs ?? null, costMicros: toMicros(e.costUsd ?? 0),
    videoUrl: e.videoUrl ?? null, coverUrl: e.coverUrl ?? null, results: e.results ?? null, note: e.note ?? null, updatedAt: new Date(),
  };
  const { id, ...set } = row;
  // Keep what an earlier report knew (links, duration) when this one doesn't carry it.
  const keep = Object.fromEntries(Object.entries(set).filter(([, v]) => v !== null && v !== undefined));
  await db.insert(historiasEpisodes).values(row).onConflictDoUpdate({ target: historiasEpisodes.id, set: keep });
  void id;
}

/** What happens around the Telegram card (lib/historias/share-card.ts). */
export async function setEpisodeShare(id: string, set: Partial<Pick<EpisodeRow, "whatsappText" | "whatsappAt" | "stoppedAt" | "telegramVideoId" | "sharedCardAt" | "reminders" | "lastReminderAt">>): Promise<void> {
  await db.update(historiasEpisodes).set({ ...set, updatedAt: new Date() }).where(eq(historiasEpisodes.id, id));
}
export async function episodeByNumber(n: number): Promise<EpisodeRow | null> {
  return (await db.select().from(historiasEpisodes).where(eq(historiasEpisodes.number, n)).orderBy(desc(historiasEpisodes.createdAt)).limit(1))[0] ?? null;
}

export async function addSpendRows(rows: { episodeId: string | null; provider: SpendProvider; what: string; usd: number }[]): Promise<void> {
  const values = rows.filter((r) => r.usd > 0).map((r) => ({ id: nanoid(), episodeId: r.episodeId, provider: r.provider, what: r.what.slice(0, 200), amountMicros: toMicros(r.usd) }));
  if (values.length) await db.insert(historiasSpend).values(values);
}

export async function getControl(): Promise<{ paused: boolean; pausedAt: Date | null; pausedBy: string | null; lastRun: LastRun | null }> {
  const [r] = await db.select().from(historiasControl).where(eq(historiasControl.key, KEY)).limit(1);
  return { paused: r?.paused ?? false, pausedAt: r?.pausedAt ?? null, pausedBy: r?.pausedBy ?? null, lastRun: (r?.lastRun as LastRun | null) ?? null };
}

export async function setPaused(paused: boolean, by: string): Promise<void> {
  const now = new Date();
  await db.insert(historiasControl).values({ key: KEY, paused, pausedAt: paused ? now : null, pausedBy: paused ? by : null, updatedAt: now })
    .onConflictDoUpdate({ target: historiasControl.key, set: { paused, pausedAt: paused ? now : null, pausedBy: paused ? by : null, updatedAt: now } });
}

export async function setLastRun(run: LastRun): Promise<void> {
  const now = new Date();
  await db.insert(historiasControl).values({ key: KEY, lastRun: run, updatedAt: now })
    .onConflictDoUpdate({ target: historiasControl.key, set: { lastRun: run, updatedAt: now } });
}

export async function listEpisodes(limit = 60): Promise<EpisodeRow[]> {
  return db.select().from(historiasEpisodes).orderBy(desc(historiasEpisodes.number)).limit(limit);
}

export async function spendByEpisode(ids: string[]): Promise<Map<string, Record<SpendProvider, number>>> {
  const out = new Map<string, Record<SpendProvider, number>>();
  if (!ids.length) return out;
  const rows = await db.select({ episodeId: historiasSpend.episodeId, provider: historiasSpend.provider, micros: sql<number>`sum(${historiasSpend.amountMicros})::bigint` })
    .from(historiasSpend).where(inArray(historiasSpend.episodeId, ids)).groupBy(historiasSpend.episodeId, historiasSpend.provider);
  for (const r of rows) {
    if (!r.episodeId) continue;
    const m = out.get(r.episodeId) ?? { gemini: 0, anthropic: 0, elevenlabs: 0, other: 0 };
    m[r.provider as SpendProvider] = fromMicros(Number(r.micros));
    out.set(r.episodeId, m);
  }
  return out;
}

/** Spend in USD per provider since a date (all providers when omitted). */
export async function spendSince(since: Date): Promise<Record<SpendProvider, number>> {
  const rows = await db.select({ provider: historiasSpend.provider, micros: sql<number>`sum(${historiasSpend.amountMicros})::bigint` })
    .from(historiasSpend).where(gt(historiasSpend.createdAt, since)).groupBy(historiasSpend.provider);
  const out: Record<SpendProvider, number> = { gemini: 0, anthropic: 0, elevenlabs: 0, other: 0 };
  for (const r of rows) out[r.provider as SpendProvider] = fromMicros(Number(r.micros));
  return out;
}

export type LedgerEntry = typeof aiCreditLedger.$inferSelect;
export async function ledgerFor(provider: string): Promise<LedgerEntry[]> {
  return db.select().from(aiCreditLedger).where(eq(aiCreditLedger.provider, provider)).orderBy(asc(aiCreditLedger.createdAt));
}
export async function recentLedger(limit = 12): Promise<LedgerEntry[]> {
  return db.select().from(aiCreditLedger).orderBy(desc(aiCreditLedger.createdAt)).limit(limit);
}
export async function addLedgerEntry(e: { provider: string; kind: "balance" | "topup"; usd: number; note?: string; by: string }): Promise<void> {
  await db.insert(aiCreditLedger).values({ id: nanoid(), provider: e.provider, kind: e.kind, amountMicros: toMicros(e.usd), note: e.note ?? null, createdBy: e.by });
}

/** Spend rows after a moment, for one provider (balance estimates). */
export async function providerSpendAfter(provider: string, after: Date): Promise<number> {
  const [r] = await db.select({ micros: sql<number>`coalesce(sum(${historiasSpend.amountMicros}), 0)::bigint` })
    .from(historiasSpend).where(and(eq(historiasSpend.provider, provider), gt(historiasSpend.createdAt, after)));
  return fromMicros(Number(r?.micros ?? 0));
}
