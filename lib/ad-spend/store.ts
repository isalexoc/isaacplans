/**
 * Ad-spend data in Neon: the billable campaigns, Meta's daily spend, the payments and
 * adjustments, and the sync state. See lib/ad-spend/core.ts for what the numbers mean.
 *
 * Status changes are conditional updates (`WHERE status = 'pending'`), so a double click or two
 * people at once can never confirm a payment twice. Nothing is ever deleted except a billable
 * campaign Isaac removes on purpose.
 *
 * Server-only.
 */

import "server-only";
import { and, asc, eq, gte, lte, notInArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import { adSpendCampaigns, adSpendDays, adSpendEntries, adSpendSync } from "@/lib/db/schema";
import type { EntryKind, EntryStatus, LedgerEntry, PaymentMethod, SpendDay, TrackedCampaign } from "./core";

/* ─── campaigns ─────────────────────────────────────────────────────────────── */

type CampaignRow = typeof adSpendCampaigns.$inferSelect;

const toCampaign = (r: CampaignRow): TrackedCampaign => ({
  id: r.id,
  metaCampaignId: r.metaCampaignId,
  name: r.name,
  billableFrom: r.billableFrom,
  billableUntil: r.billableUntil,
  syncedThrough: r.syncedThrough,
});

export async function listTrackedCampaigns(account: string): Promise<TrackedCampaign[]> {
  const rows = await db
    .select()
    .from(adSpendCampaigns)
    .where(eq(adSpendCampaigns.account, account))
    .orderBy(asc(adSpendCampaigns.billableFrom));
  return rows.map(toCampaign);
}

export async function addTrackedCampaign(
  account: string,
  input: { metaCampaignId: string; name: string; billableFrom: string; billableUntil: string | null; createdBy: string }
): Promise<TrackedCampaign | null> {
  const rows = await db
    .insert(adSpendCampaigns)
    .values({ id: nanoid(), account, ...input })
    .onConflictDoNothing()
    .returning();
  return rows[0] ? toCampaign(rows[0]) : null;
}

/**
 * New billable days. Moving the first day back means older days were never read, so the next
 * sync starts over from it.
 */
export async function updateTrackedCampaign(
  account: string,
  id: string,
  patch: { billableFrom?: string; billableUntil?: string | null }
): Promise<TrackedCampaign | null> {
  const rows = await db
    .update(adSpendCampaigns)
    .set({
      ...(patch.billableFrom !== undefined ? { billableFrom: patch.billableFrom, syncedThrough: null } : {}),
      ...(patch.billableUntil !== undefined ? { billableUntil: patch.billableUntil } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(adSpendCampaigns.account, account), eq(adSpendCampaigns.id, id)))
    .returning();
  return rows[0] ? toCampaign(rows[0]) : null;
}

export async function removeTrackedCampaign(account: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(adSpendCampaigns)
    .where(and(eq(adSpendCampaigns.account, account), eq(adSpendCampaigns.id, id)))
    .returning({ id: adSpendCampaigns.id });
  return rows.length > 0;
}

/**
 * Record how far a campaign was read, only if its first day is still the one the sync read from:
 * if Isaac moved it meanwhile (which resets the progress), this sync must not undo that reset.
 */
export async function setSyncedThrough(id: string, day: string, billableFrom: string): Promise<void> {
  await db
    .update(adSpendCampaigns)
    .set({ syncedThrough: day, updatedAt: new Date() })
    .where(and(eq(adSpendCampaigns.id, id), eq(adSpendCampaigns.billableFrom, billableFrom)));
}

/* ─── daily spend ───────────────────────────────────────────────────────────── */

export async function listSpendDays(account: string): Promise<SpendDay[]> {
  const rows = await db
    .select({ metaCampaignId: adSpendDays.metaCampaignId, day: adSpendDays.day, spendCents: adSpendDays.spendCents })
    .from(adSpendDays)
    .where(eq(adSpendDays.account, account));
  return rows;
}

/**
 * What Meta says for a window of days, replacing what was stored for it: days Meta returned are
 * upserted, days it no longer reports (spend corrected to nothing) are removed.
 */
export async function replaceSpendWindow(
  account: string,
  metaCampaignId: string,
  since: string,
  until: string,
  rows: { day: string; spendCents: number }[],
  currency: string
): Promise<void> {
  // One row per day (an upsert may not touch the same row twice), written in one statement.
  const byDay = new Map(rows.map((r) => [r.day, r.spendCents]));
  if (byDay.size) {
    await db
      .insert(adSpendDays)
      .values([...byDay].map(([day, spendCents]) => ({ account, metaCampaignId, day, spendCents, currency })))
      .onConflictDoUpdate({
        target: [adSpendDays.account, adSpendDays.metaCampaignId, adSpendDays.day],
        set: { spendCents: sql`excluded.spend_cents`, currency: sql`excluded.currency`, syncedAt: sql`now()` },
      });
  }
  const kept = [...byDay.keys()];
  await db
    .delete(adSpendDays)
    .where(
      and(
        eq(adSpendDays.account, account),
        eq(adSpendDays.metaCampaignId, metaCampaignId),
        gte(adSpendDays.day, since),
        lte(adSpendDays.day, until),
        ...(kept.length ? [notInArray(adSpendDays.day, kept)] : [])
      )
    );
}

/* ─── payments and adjustments ──────────────────────────────────────────────── */

type EntryRow = typeof adSpendEntries.$inferSelect;

const toEntry = (r: EntryRow): LedgerEntry => ({
  id: r.id,
  kind: r.kind as EntryKind,
  amountCents: r.amountCents,
  reportedCents: r.reportedCents,
  occurredOn: r.occurredOn,
  method: (r.method as PaymentMethod | null) ?? null,
  reference: r.reference,
  note: r.note,
  status: r.status as EntryStatus,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
  reviewedAt: r.reviewedAt?.toISOString() ?? null,
  reviewNote: r.reviewNote,
  voidNote: r.voidNote,
});

export async function listEntries(account: string): Promise<LedgerEntry[]> {
  const rows = await db
    .select()
    .from(adSpendEntries)
    .where(eq(adSpendEntries.account, account))
    .orderBy(asc(adSpendEntries.occurredOn), asc(adSpendEntries.createdAt));
  return rows.map(toEntry);
}

export async function getEntry(account: string, id: string): Promise<LedgerEntry | null> {
  const [row] = await db
    .select()
    .from(adSpendEntries)
    .where(and(eq(adSpendEntries.account, account), eq(adSpendEntries.id, id)))
    .limit(1);
  return row ? toEntry(row) : null;
}

export async function insertEntry(
  account: string,
  input: {
    kind: EntryKind;
    amountCents: number;
    occurredOn: string;
    method: PaymentMethod | null;
    reference: string | null;
    note: string | null;
    status: EntryStatus;
    createdBy: string;
    /** Isaac adding it himself: it is reviewed the moment it's written. */
    reviewedBy?: string | null;
  }
): Promise<LedgerEntry> {
  const [row] = await db
    .insert(adSpendEntries)
    .values({
      id: nanoid(),
      account,
      ...input,
      reviewedBy: input.reviewedBy ?? null,
      reviewedAt: input.reviewedBy ? new Date() : null,
    })
    .returning();
  return toEntry(row);
}

/**
 * Move an entry from one status to the next, only if it is still in `from`. Null when someone got
 * there first (already confirmed, cancelled meanwhile…).
 */
export async function transitionEntry(
  account: string,
  id: string,
  from: EntryStatus,
  to: EntryStatus,
  review: { by: string; note: string | null; amountCents?: number }
): Promise<LedgerEntry | null> {
  const rows = await db
    .update(adSpendEntries)
    .set({
      status: to,
      updatedAt: new Date(),
      // A void adds its own record; the confirmation's (who, when, note) stays as it was.
      ...(to === "void"
        ? { voidedBy: review.by, voidedAt: new Date(), voidNote: review.note }
        : { reviewedBy: review.by, reviewedAt: new Date(), reviewNote: review.note }),
      ...(review.amountCents !== undefined
        ? {
            // Keep what was reported the first time the amount changes.
            reportedCents: sql`coalesce(${adSpendEntries.reportedCents}, ${adSpendEntries.amountCents})`,
            amountCents: review.amountCents,
          }
        : {}),
    })
    .where(and(eq(adSpendEntries.account, account), eq(adSpendEntries.id, id), eq(adSpendEntries.status, from)))
    .returning();
  return rows[0] ? toEntry(rows[0]) : null;
}

/* ─── sync state ────────────────────────────────────────────────────────────── */

export type SyncState = {
  adAccountId: string | null;
  adAccountName: string | null;
  timezone: string | null;
  currency: string | null;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
};

const EMPTY_SYNC: SyncState = {
  adAccountId: null,
  adAccountName: null,
  timezone: null,
  currency: null,
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastError: null,
};

export async function getSyncState(account: string): Promise<SyncState> {
  const [row] = await db.select().from(adSpendSync).where(eq(adSpendSync.account, account)).limit(1);
  if (!row) return EMPTY_SYNC;
  const { account: _account, ...state } = row;
  return state;
}

export async function saveSyncState(account: string, patch: Partial<SyncState>): Promise<void> {
  await db
    .insert(adSpendSync)
    .values({ account, ...patch })
    .onConflictDoUpdate({ target: adSpendSync.account, set: patch });
}
