/**
 * Asks each platform how every published episode is doing and stores one row per episode, platform and day.
 * Runs on the site (daily cron and the dashboard's button).
 *
 * What a platform answers depends on the permissions its connection was granted. Publishing connections were
 * made without statistics, so a missing permission is a normal state here ("no_permission"), never an error:
 * Instagram still gives likes and comments, YouTube and Facebook give views.
 */
import { and, desc, eq, inArray, like, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { historiasEpisodes, historiasMetrics, socialPlatformConnections, socialScheduledPosts } from "@/lib/db/schema";
import { getConnection, refreshTokenIfNeeded } from "@/lib/social-publishing/connection-manager";
import { decryptToken, encryptToken } from "@/lib/social-publishing/token-crypto";
import { refreshTikTokToken } from "@/lib/social-publishing/oauth/tiktok";
import type { FacebookMetadata, SocialConnection, SocialPlatform } from "@/lib/social-publishing/types";

export type MetricStatus = "ok" | "partial" | "no_permission" | "reconnect" | "error";
export type PostMetrics = {
  status: MetricStatus;
  views?: number | null; likes?: number | null; comments?: number | null; shares?: number | null; saves?: number | null;
  reach?: number | null; avgWatchMs?: number | null; permalink?: string | null; note?: string | null;
};
/**
 * Google Business has no statistics per post. TikTok's come from a separate read-only login ("tiktok_stats", sandbox keys:
 * video.list needs an app review on the live app).
 */
export const METRIC_PLATFORMS = ["tiktok", "instagram", "facebook", "youtube", "threads"] as const;
export type MetricPlatform = (typeof METRIC_PLATFORMS)[number];

const GRAPH = "https://graph.facebook.com/v21.0";
const num = (v: unknown): number | null => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));

async function getJson(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), cache: "no-store" });
  return r.json().catch(() => ({ error: { message: `HTTP ${r.status}` } }));
}

/** Platform error → what Isaac has to know about it. */
function statusOf(error: { code?: number | string; message?: string } | undefined): { status: MetricStatus; note: string } {
  const note = (error?.message ?? "error").slice(0, 200);
  if (error?.code === 190 || /session has been invalidated|invalid authentication/i.test(`${error?.code} ${note}`)) return { status: "reconnect", note };
  if (error?.code === 10 || error?.code === 200 || /permission|scope/i.test(`${error?.code} ${note}`)) return { status: "no_permission", note };
  return { status: "error", note };
}

/** Meta and Threads insights: [{ name, values: [{ value }] | total_value }] → { name: value }. */
function insightMap(data: any): Record<string, any> {
  return Object.fromEntries(((data?.data ?? []) as any[]).map((m) => [m.name, m.total_value?.value ?? m.values?.[0]?.value]));
}

type Post = { id: string; permalink?: string | null };

async function youtube(conn: SocialConnection, post: Post): Promise<PostMetrics> {
  const d = await getJson(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${post.id}`, { headers: { Authorization: `Bearer ${conn.accessToken}` } });
  if (d.error) return statusOf(d.error);
  const s = d.items?.[0]?.statistics;
  return s ? { status: "ok", permalink: `https://youtube.com/shorts/${post.id}`, views: num(s.viewCount), likes: num(s.likeCount), comments: num(s.commentCount) } : { status: "error", note: "El video ya no está en YouTube" };
}

async function facebook(conn: SocialConnection, post: Post): Promise<PostMetrics> {
  const meta = conn.platformMetadata as FacebookMetadata | null;
  const token = meta?.pageAccessToken ? decryptToken(meta.pageAccessToken) : conn.accessToken;
  const d = await getJson(`${GRAPH}/${post.id}?fields=views,likes.summary(true).limit(0),comments.summary(true).limit(0)&access_token=${token}`);
  if (d.error) return statusOf(d.error);
  const base: PostMetrics = { status: "partial", permalink: post.permalink ?? `https://www.facebook.com/reel/${post.id}/`, views: num(d.views), likes: num(d.likes?.summary?.total_count), comments: num(d.comments?.summary?.total_count) };
  const ins = await getJson(`${GRAPH}/${post.id}/video_insights?access_token=${token}`);
  if (ins.error) return base;
  const m = insightMap(ins), social = m.post_video_social_actions ?? {};
  return {
    ...base, status: "ok",
    views: Math.max(base.views ?? 0, num(m.fb_reels_total_plays) ?? 0, num(m.blue_reels_play_count) ?? 0),
    shares: num(social.SHARE ?? social.share), reach: num(m.post_impressions_unique), avgWatchMs: num(m.post_video_avg_time_watched),
  };
}

async function instagram(conn: SocialConnection, post: Post): Promise<PostMetrics> {
  const f = await getJson(`${GRAPH}/${post.id}?fields=like_count,comments_count,permalink&access_token=${conn.accessToken}`);
  if (f.error) return statusOf(f.error);
  const base: PostMetrics = { status: "partial", likes: num(f.like_count), comments: num(f.comments_count), permalink: f.permalink ?? null };
  const ins = await getJson(`${GRAPH}/${post.id}/insights?metric=views,reach,shares,saved,ig_reels_avg_watch_time&access_token=${conn.accessToken}`);
  if (ins.error) return base;
  const m = insightMap(ins);
  return { ...base, status: "ok", views: num(m.views), reach: num(m.reach), shares: num(m.shares), saves: num(m.saved), avgWatchMs: num(m.ig_reels_avg_watch_time) };
}

async function threads(conn: SocialConnection, post: Post): Promise<PostMetrics> {
  const d = await getJson(`https://graph.threads.net/v1.0/${post.id}/insights?metric=views,likes,replies,reposts,quotes,shares&access_token=${conn.accessToken}`);
  if (d.error) return statusOf(d.error);
  const m = insightMap(d);
  return { status: "ok", views: num(m.views), likes: num(m.likes), comments: num(m.replies), shares: (num(m.reposts) ?? 0) + (num(m.quotes) ?? 0) + (num(m.shares) ?? 0) };
}

const TIKTOK = "https://open.tiktokapis.com/v2";
/** TikTok's video ids are bigger than JavaScript's safe integers: keep them as text. */
async function getBigJson(url: string, init: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), cache: "no-store" });
  const t = await r.text();
  try { return JSON.parse(t.replace(/([:[,]\s*)(\d{16,})(?=\s*[,\]}])/g, '$1"$2"')); } catch { return { error: { message: `HTTP ${r.status}` } }; }
}
const tiktokFailed = (d: any): { status: MetricStatus; note: string } | null => {
  const e = d?.error;
  if (!e || e.code === "ok") return null;
  return { status: /access_token_invalid|token/i.test(e.code) ? "reconnect" : /scope|permission/i.test(e.code) ? "no_permission" : "error", note: String(e.message ?? e.code).slice(0, 200) };
};

/** The read-only TikTok login, its 24-hour access renewed with the sandbox keys when needed. */
async function tiktokStatsConnection(): Promise<SocialConnection | null> {
  const [row] = await db.select().from(socialPlatformConnections).where(and(eq(socialPlatformConnections.platform, "tiktok_stats"), eq(socialPlatformConnections.status, "active"))).orderBy(desc(socialPlatformConnections.updatedAt)).limit(1);
  const c = row ? await getConnection(row.userId, "tiktok_stats" as SocialPlatform) : null;
  if (!c || !c.refreshToken || (c.tokenExpiresAt && c.tokenExpiresAt.getTime() > Date.now() + 10 * 60e3)) return c;
  const t = await refreshTikTokToken(c.refreshToken, true);
  await db.update(socialPlatformConnections).set({ accessToken: encryptToken(t.accessToken), refreshToken: encryptToken(t.refreshToken), tokenExpiresAt: t.accessExpiresAt, updatedAt: new Date() }).where(eq(socialPlatformConnections.id, c.id));
  return { ...c, accessToken: t.accessToken, refreshToken: t.refreshToken, tokenExpiresAt: t.accessExpiresAt };
}

/**
 * Every TikTok episode at once. The publishing login knows each post's public video id; the statistics login reads its
 * numbers (one call for up to 20 videos).
 */
async function tiktokAll(posts: { episodeId: string; publishId: string; videoId: string | null; permalink?: string | null }[], publishing: SocialConnection[]): Promise<Map<string, PostMetrics & { externalId?: string | null }>> {
  const out = new Map<string, PostMetrics & { externalId?: string | null }>();
  const ids = new Map<string, string>();
  for (const p of posts) {
    if (p.videoId) { ids.set(p.episodeId, p.videoId); continue; }
    for (const c of publishing) {
      const s = await getBigJson(`${TIKTOK}/post/publish/status/fetch/`, { method: "POST", headers: { Authorization: `Bearer ${c.accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ publish_id: p.publishId }) });
      const id = s.data?.publicaly_available_post_id?.[0]; // (sic) TikTok's spelling
      if (id) { ids.set(p.episodeId, String(id)); break; }
    }
  }
  let stats: SocialConnection | null = null, connErr: string | null = null;
  try { stats = await tiktokStatsConnection(); } catch (e) { connErr = (e as Error).message.slice(0, 200); }
  const byVideo = new Map<string, any>();
  let failure: { status: MetricStatus; note: string } | null = stats ? null : { status: connErr ? "reconnect" : "no_permission", note: connErr ?? "Conecta las estadísticas de TikTok" };
  const list = [...new Set(ids.values())];
  for (let i = 0; stats && !failure && i < list.length; i += 20) {
    const d = await getBigJson(`${TIKTOK}/video/query/?fields=id,view_count,like_count,comment_count,share_count,share_url`, { method: "POST", headers: { Authorization: `Bearer ${stats.accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ filters: { video_ids: list.slice(i, i + 20) } }) });
    failure = tiktokFailed(d);
    for (const v of d.data?.videos ?? []) byVideo.set(String(v.id), v);
  }
  const profile = "https://www.tiktok.com/@", account = publishing[0]?.platformAccountName;
  for (const p of posts) {
    const id = ids.get(p.episodeId) ?? null, v = id ? byVideo.get(id) : null;
    const link = v?.share_url ?? (id && p.permalink?.startsWith(profile) ? `${p.permalink.replace(/\/$/, "")}/video/${id}` : id && account ? `${profile}${account}/video/${id}` : p.permalink ?? null);
    out.set(p.episodeId, v ? { status: "ok", externalId: id, permalink: link, views: num(v.view_count), likes: num(v.like_count), comments: num(v.comment_count), shares: num(v.share_count) }
      : { ...(failure ?? { status: "error" as const, note: id ? "TikTok no devolvió ese video" : "TikTok todavía no da el enlace público del video" }), externalId: id, permalink: link });
  }
  return out;
}

const FETCH: Record<Exclude<MetricPlatform, "tiktok">, (c: SocialConnection, p: Post) => Promise<PostMetrics>> = { youtube, facebook, instagram, threads };
const BEST: MetricStatus[] = ["ok", "partial", "no_permission", "reconnect", "error"];

/** Isaac has connected the same accounts from two logins; use whichever connection answers best, newest first. */
async function connectionsFor(platform: SocialPlatform, users: string[]): Promise<SocialConnection[]> {
  const found = (await Promise.all(users.map((u) => getConnection(u, platform)))).filter((c): c is SocialConnection => !!c);
  found.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  return Promise.all(found.map((c) => refreshTokenIfNeeded(c).catch(() => c)));
}

const nyDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Ask every platform about every published episode (the newest 60) and save today's row. */
export async function collectMetrics(): Promise<{ episodes: number; saved: number; byStatus: Record<string, number> }> {
  const [episodes, posters] = await Promise.all([
    db.select().from(historiasEpisodes).orderBy(desc(historiasEpisodes.number)).limit(60),
    db.selectDistinct({ userId: socialScheduledPosts.userId }).from(socialScheduledPosts).where(like(socialScheduledPosts.sanityPostId, "organic:ep%")),
  ]);
  const users = posters.map((p) => p.userId);
  const day = nyDay();
  const byStatus: Record<string, number> = {};
  let saved = 0;

  const known = new Map((await db.selectDistinct({ episodeId: historiasMetrics.episodeId, externalId: historiasMetrics.externalId }).from(historiasMetrics)
    .where(and(eq(historiasMetrics.platform, "tiktok"), sql`${historiasMetrics.externalId} is not null`))).map((k) => [k.episodeId, k.externalId!]));
  const published = (platform: string) => episodes.flatMap((e) => {
    const r = (e.results as Record<string, { status?: string; platformPostId?: string; permalink?: string }> | null)?.[platform];
    return r?.status === "published" && r.platformPostId ? [{ e, r: r as { platformPostId: string; permalink?: string } }] : [];
  });

  await Promise.all(METRIC_PLATFORMS.map(async (platform) => {
    const conns = await connectionsFor(platform, users);
    const tiktok = platform === "tiktok" ? await tiktokAll(published("tiktok").map(({ e, r }) => ({ episodeId: e.id, publishId: r.platformPostId, videoId: known.get(e.id) ?? null, permalink: r.permalink })), conns) : null;
    for (const { e, r } of published(platform)) {
      const post: Post = { id: r.platformPostId, permalink: r.permalink };
      let best: PostMetrics & { externalId?: string | null } = tiktok?.get(e.id) ?? { status: "reconnect", note: "Sin conexión activa" };
      for (const c of tiktok ? [] : conns) {
        const m = await FETCH[platform as Exclude<MetricPlatform, "tiktok">](c, post).catch((err): PostMetrics => ({ status: "error", note: String((err as Error).message).slice(0, 200) }));
        if (c === conns[0] || BEST.indexOf(m.status) < BEST.indexOf(best.status)) best = m;
        if (best.status === "ok") break;
      }
      byStatus[`${platform}:${best.status}`] = (byStatus[`${platform}:${best.status}`] ?? 0) + 1;
      const row = {
        episodeId: e.id, platform, day, status: best.status, views: best.views ?? null, likes: best.likes ?? null, comments: best.comments ?? null,
        shares: best.shares ?? null, saves: best.saves ?? null, reach: best.reach ?? null, avgWatchMs: best.avgWatchMs ?? null,
        permalink: best.permalink ?? null, note: best.note ?? null, externalId: best.externalId ?? null, fetchedAt: new Date(),
      };
      // A passing failure never wipes numbers already read today.
      const keep = best.status === "ok" || best.status === "partial" ? row : { status: row.status, note: row.note, fetchedAt: row.fetchedAt, ...(row.externalId ? { externalId: row.externalId, permalink: row.permalink } : {}) };
      await db.insert(historiasMetrics).values({ id: `${e.id}:${platform}:${day}`, ...row }).onConflictDoUpdate({ target: historiasMetrics.id, set: keep });
      saved++;
    }
  }));
  return { episodes: episodes.length, saved, byStatus };
}

export type MetricRow = typeof historiasMetrics.$inferSelect;

/** Per episode and platform: the latest row and the one from an earlier day (for growth). */
export async function loadMetrics(): Promise<{ latest: MetricRow[]; previous: MetricRow[] }> {
  const ranked = db.$with("ranked").as(
    db.select({ id: historiasMetrics.id, rn: sql<number>`row_number() over (partition by ${historiasMetrics.episodeId}, ${historiasMetrics.platform} order by ${historiasMetrics.day} desc)`.as("rn") }).from(historiasMetrics).where(inArray(historiasMetrics.platform, [...METRIC_PLATFORMS])));
  const rows = await db.with(ranked).select({ m: historiasMetrics, rn: ranked.rn }).from(historiasMetrics).innerJoin(ranked, eq(ranked.id, historiasMetrics.id)).where(sql`${ranked.rn} <= 2`);
  return { latest: rows.filter((r) => Number(r.rn) === 1).map((r) => r.m), previous: rows.filter((r) => Number(r.rn) === 2).map((r) => r.m) };
}
