/** The comments inbox in the database. */
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { socialComments, socialCommentSources, socialPlatformConnections } from "@/lib/db/schema";
import { answeredByIsaac, AUTO_REPLY_MS, MAX_AGE_DAYS, shouldAnnounce, type CommentPlatform, type FoundComment, type SourceKey, type SourceStatus } from "./core";
import type { Creds } from "./sources";

export type CommentRow = typeof socialComments.$inferSelect;
export type SourceRow = typeof socialCommentSources.$inferSelect;
export type CommentStatus = "new" | "answered" | "ignored";

/** Everything a run needs to know before asking the platforms. Plain JSON: it is cached between runs (see run.ts). */
export type Snapshot = {
  /** Every login that has the platform connected, latest first: one may lack a permission the other has. */
  creds: Record<CommentPlatform, Creds[]>;
  known: string[];
  sources: Partial<Record<SourceKey, { status: SourceStatus; checkedAt: string }>>;
};

export async function loadSnapshot(): Promise<Snapshot> {
  const since = new Date(Date.now() - (MAX_AGE_DAYS + 15) * 864e5);
  const [conns, known, sources] = await Promise.all([
    db.select().from(socialPlatformConnections).where(and(eq(socialPlatformConnections.status, "active"), inArray(socialPlatformConnections.platform, ["facebook", "instagram", "threads", "youtube"]))).orderBy(desc(socialPlatformConnections.updatedAt)),
    db.select({ id: socialComments.id }).from(socialComments).where(gt(socialComments.commentedAt, since)).orderBy(desc(socialComments.commentedAt)).limit(20000),
    db.select().from(socialCommentSources),
  ]);
  const creds: Snapshot["creds"] = { facebook: [], instagram: [], threads: [], youtube: [] };
  for (const c of conns) {
    if (!c.platformUserId) continue;
    creds[c.platform as CommentPlatform].push({ accessToken: c.accessToken, refreshToken: c.refreshToken, expiresAt: c.tokenExpiresAt?.toISOString() ?? null, accountId: c.platformUserId, accountName: c.platformAccountName ?? "" });
  }
  return { creds, known: known.map((k) => k.id), sources: Object.fromEntries(sources.map((s) => [s.source, { status: s.status as SourceStatus, checkedAt: s.checkedAt.toISOString() }])) };
}

/** Save what is new. Isaac's own replies (from the phone, for example) mark the comment they answer as answered; automatic ones don't. */
export async function saveComments(list: FoundComment[]): Promise<number> {
  let saved = 0;
  const done = answeredByIsaac(list);
  for (let i = 0; i < list.length; i += 100) {
    const rows = await db.insert(socialComments).values(list.slice(i, i + 100).map((c) => ({
      id: c.key, platform: c.platform, externalId: c.externalId, postId: c.postId, parentKey: c.parentKey, author: c.author?.slice(0, 200) ?? null, authorId: c.authorId,
      body: c.body.slice(0, 5000), ours: c.ours, source: c.source, adName: c.adName, campaign: c.campaign, postTitle: c.postTitle, permalink: c.permalink,
      status: c.ours || done.has(c.key) ? "answered" : "new", notify: shouldAnnounce(c) && !done.has(c.key) ? "pending" : "none", commentedAt: c.commentedAt,
    }))).onConflictDoNothing().returning({ id: socialComments.id });
    saved += rows.length;
  }
  // A reply to a comment saved on an earlier run.
  for (const r of list) if (r.ours && r.parentKey && !done.has(r.parentKey)) {
    await db.update(socialComments).set({ status: "answered", updatedAt: new Date() })
      .where(and(eq(socialComments.id, r.parentKey), eq(socialComments.status, "new"), eq(socialComments.ours, false), lt(socialComments.commentedAt, new Date(r.commentedAt.getTime() - AUTO_REPLY_MS))));
  }
  return saved;
}

export const pendingAnnouncements = () => db.select().from(socialComments).where(eq(socialComments.notify, "pending")).orderBy(socialComments.commentedAt).limit(200);
export async function markAnnounced(ids: string[]): Promise<void> {
  if (ids.length) await db.update(socialComments).set({ notify: "sent", updatedAt: new Date() }).where(inArray(socialComments.id, ids));
}

export async function saveSources(rows: { source: SourceKey; status: SourceStatus; note: string | null }[]): Promise<void> {
  for (const r of rows) await db.insert(socialCommentSources).values({ ...r, checkedAt: new Date() }).onConflictDoUpdate({ target: socialCommentSources.source, set: { status: r.status, note: r.note, checkedAt: new Date() } });
}

export async function setCommentStatus(id: string, status: CommentStatus): Promise<void> {
  await db.update(socialComments).set({ status, updatedAt: new Date() }).where(eq(socialComments.id, id));
}

export type InboxFilter = { estado: "pendientes" | "todos"; red?: string; origen?: string };
export async function loadInbox(f: InboxFilter): Promise<{ rows: CommentRow[]; waiting: { platform: string; source: string; n: number }[]; sources: SourceRow[] }> {
  const [rows, waiting, sources] = await Promise.all([
    db.select().from(socialComments).where(and(
      f.estado === "pendientes" ? and(eq(socialComments.status, "new"), eq(socialComments.ours, false)) : undefined,
      f.red ? eq(socialComments.platform, f.red) : undefined, f.origen ? eq(socialComments.source, f.origen) : undefined,
    )).orderBy(desc(socialComments.commentedAt)).limit(200),
    db.select({ platform: socialComments.platform, source: socialComments.source, n: sql<number>`count(*)::int` }).from(socialComments).where(and(eq(socialComments.status, "new"), eq(socialComments.ours, false))).groupBy(socialComments.platform, socialComments.source),
    db.select().from(socialCommentSources),
  ]);
  return { rows, waiting, sources };
}
