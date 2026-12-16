/** The comments inbox in the database. */
import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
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
/** An answer already public under a comment, wherever it was written; `auto` = the CRM's, not Isaac's. */
export type Answer = { body: string; at: Date; auto: boolean };

async function answersTo(rows: CommentRow[]): Promise<Record<string, Answer[]>> {
  const asked = new Map(rows.filter((r) => !r.ours).map((r) => [r.id, r.commentedAt.getTime()])), out: Record<string, Answer[]> = {};
  if (!asked.size) return out;
  for (const r of await db.select().from(socialComments).where(and(eq(socialComments.ours, true), inArray(socialComments.parentKey, [...asked.keys()]))).orderBy(socialComments.commentedAt))
    (out[r.parentKey!] ??= []).push({ body: r.body, at: r.commentedAt, auto: r.commentedAt.getTime() - asked.get(r.parentKey!)! <= AUTO_REPLY_MS });
  return out;
}

export async function loadInbox(f: InboxFilter): Promise<{ rows: CommentRow[]; answers: Record<string, Answer[]>; waiting: { platform: string; source: string; n: number }[]; sources: SourceRow[] }> {
  const [rows, waiting, sources] = await Promise.all([
    db.select().from(socialComments).where(and(
      f.estado === "pendientes" ? and(eq(socialComments.status, "new"), eq(socialComments.ours, false)) : undefined,
      f.red ? eq(socialComments.platform, f.red) : undefined, f.origen ? eq(socialComments.source, f.origen) : undefined,
    )).orderBy(desc(socialComments.commentedAt)).limit(200),
    db.select({ platform: socialComments.platform, source: socialComments.source, n: sql<number>`count(*)::int` }).from(socialComments).where(and(eq(socialComments.status, "new"), eq(socialComments.ours, false))).groupBy(socialComments.platform, socialComments.source),
    db.select().from(socialCommentSources),
  ]);
  return { rows, answers: await answersTo(rows), waiting, sources };
}

export async function getComment(id: string): Promise<CommentRow | null> {
  return (await db.select().from(socialComments).where(eq(socialComments.id, id)).limit(1))[0] ?? null;
}

/** Isaac's latest real answers (never the CRM's automatic ones), so a suggestion sounds like him. */
export async function answerExamples(limit = 10): Promise<{ comment: string; reply: string }[]> {
  const replies = await db.select().from(socialComments).where(and(eq(socialComments.ours, true), sql`${socialComments.parentKey} is not null`)).orderBy(desc(socialComments.commentedAt)).limit(60);
  if (!replies.length) return [];
  const parents = new Map((await db.select().from(socialComments).where(inArray(socialComments.id, replies.map((r) => r.parentKey!)))).map((p) => [p.id, p]));
  return replies.flatMap((r) => {
    const p = parents.get(r.parentKey!);
    return p && !p.ours && r.commentedAt.getTime() - p.commentedAt.getTime() > AUTO_REPLY_MS ? [{ comment: p.body, reply: r.body }] : [];
  }).slice(0, limit);
}

/**
 * Two clicks (or two open tabs) can't post twice: only the first one gets the turn. When the platform didn't answer in
 * time the turn stays taken for 20 minutes: long enough for the 15-minute check to find the answer if it did go up.
 */
export const REPLY_TURN_MS = 20 * 60e3;
export async function claimReply(id: string, text: string): Promise<boolean> {
  const rows = await db.update(socialComments).set({ replyText: text, replyAt: new Date(), updatedAt: new Date() }).where(and(eq(socialComments.id, id), or(isNull(socialComments.replyAt), and(eq(socialComments.status, "new"), lt(socialComments.replyAt, new Date(Date.now() - REPLY_TURN_MS)))))).returning({ id: socialComments.id });
  return rows.length === 1;
}
export async function releaseReply(id: string): Promise<void> {
  await db.update(socialComments).set({ replyText: null, replyAt: null, updatedAt: new Date() }).where(eq(socialComments.id, id));
}

/** The answer is up: the comment is done, and the answer is saved as ours so the next check doesn't see it as news. */
export async function recordReply(c: CommentRow, postedId: string | null, text: string): Promise<void> {
  await db.update(socialComments).set({ status: "answered", updatedAt: new Date() }).where(eq(socialComments.id, c.id));
  if (!postedId) return;
  await db.insert(socialComments).values({
    id: `${c.platform}:${c.platform === "facebook" ? postedId.split("_").at(-1) : postedId}`, platform: c.platform, externalId: postedId, postId: c.postId, parentKey: c.id, author: null, body: text,
    ours: true, source: c.source, adName: c.adName, campaign: c.campaign, postTitle: c.postTitle, permalink: c.permalink, status: "answered", notify: "none", commentedAt: new Date(),
  }).onConflictDoNothing();
}

export async function recordHidden(id: string, hidden: boolean): Promise<void> {
  await db.update(socialComments).set({ hidden, ...(hidden ? { status: "ignored" } : {}), updatedAt: new Date() }).where(eq(socialComments.id, id));
}
export async function recordContact(id: string, contactId: string): Promise<void> {
  await db.update(socialComments).set({ contactId, updatedAt: new Date() }).where(eq(socialComments.id, id));
}
