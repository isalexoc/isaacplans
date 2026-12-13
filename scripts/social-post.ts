/**
 * Publish one vertical video to every connected social account, with copy written per platform.
 *
 *   pnpm social:post <manifest.json>             dry run: checks the copy and the connections, posts nothing
 *   pnpm social:post <manifest.json> --publish   publishes (only platforms listed in the manifest)
 *   ... --only=youtube,tiktok                    restrict to some platforms
 *
 * Uses the same OAuth connections as Social Media Studio (social_platform_connections) and records every
 * attempt in social_scheduled_posts, so posts show up in the admin calendar. A results file next to the
 * manifest (<manifest>.results.json) remembers what already went out: a platform marked published is
 * never posted twice unless --force is given.
 *
 * Manifest shape:
 * {
 *   "id": "2026-12-14-techador-ep1",            // stable slug, stored as sanityPostId "organic:<id>"
 *   "title": "El techador — Episodio 1",          // internal name (calendar)
 *   "userId": "user_…",                          // optional: defaults to the user with the most active connections
 *   "video": "C:/…/video.mp4" | "https://res.cloudinary.com/…mp4",
 *   "cover": "C:/…/cover.jpg" | "https://…jpg",  // required for google_business (photo post)
 *   "aiGenerated": true,                         // sets each platform's AI-content disclosure
 *   "platforms": {
 *     "facebook":        { "caption": "…" },
 *     "instagram":       { "caption": "…" },
 *     "threads":         { "text": "…" },                                  // ≤ 500 chars
 *     "tiktok":          { "caption": "…", "privacy": "PUBLIC_TO_EVERYONE" },
 *     "youtube":         { "title": "…", "description": "…", "tags": ["…"] },
 *     "google_business": { "summary": "…", "url": "https://…" }           // LEARN_MORE button
 *   }
 * }
 */
import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { nanoid } from "nanoid";
import { sql } from "drizzle-orm";
import cloudinary from "@/config/cloudinary";
import { db } from "@/lib/db";
import { socialPlatformConnections, socialScheduledPosts } from "@/lib/db/schema";
import { getConnection, refreshTokenIfNeeded } from "@/lib/social-publishing/connection-manager";
import { publishFacebookReel } from "@/lib/social-publishing/publishers/facebook";
import { decryptToken } from "@/lib/social-publishing/token-crypto";
import type {
  FacebookMetadata, GoogleBusinessMetadata, InstagramMetadata, PublishResult, SocialConnection, SocialPlatform, ThreadsMetadata,
} from "@/lib/social-publishing/types";

type Manifest = {
  id: string;
  title: string;
  userId?: string;
  video: string;
  cover?: string;
  aiGenerated?: boolean;
  platforms: Partial<{
    facebook: { caption: string };
    instagram: { caption: string };
    threads: { text: string };
    tiktok: { caption: string; privacy?: string };
    youtube: { title: string; description: string; tags?: string[] };
    google_business: { summary: string; url?: string };
  }>;
};
type Results = Record<string, { status: "published" | "failed"; platformPostId?: string; error?: string; at: string }> & {
  /** Hosted copies of the manifest's local files, reused so a re-post never uploads them again. */
  _media?: { video?: string; cover?: string };
};

const GRAPH_FB = "https://graph.facebook.com/v21.0";
const GRAPH_THREADS = "https://graph.threads.net/v1.0";
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.isaacplans.com";
const ORDER: SocialPlatform[] = ["youtube", "facebook", "instagram", "tiktok", "threads", "google_business"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ─── checks ──────────────────────────────────────────────────────────────────

function check(m: Manifest): string[] {
  const p = m.platforms, errs: string[] = [];
  const hashtags = (s: string) => (s.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
  if (!m.id || !/^[a-z0-9-]+$/.test(m.id)) errs.push("id must be a lowercase slug");
  if (!m.video) errs.push("video is required");
  if (p.facebook && p.facebook.caption.length > 63206) errs.push("facebook caption too long");
  if (p.instagram) {
    if (p.instagram.caption.length > 2200) errs.push(`instagram caption ${p.instagram.caption.length}/2200 chars`);
    if (hashtags(p.instagram.caption) > 30) errs.push("instagram allows at most 30 hashtags");
  }
  if (p.threads && [...p.threads.text].length > 500) errs.push(`threads text ${[...p.threads.text].length}/500 chars`);
  if (p.tiktok && p.tiktok.caption.length > 2200) errs.push(`tiktok caption ${p.tiktok.caption.length}/2200 chars`);
  if (p.youtube) {
    if (p.youtube.title.length > 100) errs.push(`youtube title ${p.youtube.title.length}/100 chars`);
    if (/[<>]/.test(p.youtube.title + p.youtube.description)) errs.push("youtube title/description cannot contain < or >");
    if (p.youtube.description.length > 5000) errs.push("youtube description over 5000 chars");
  }
  if (p.google_business) {
    if (!m.cover) errs.push("google_business needs a cover image (photo post)");
    if (p.google_business.summary.length > 1500) errs.push(`google_business summary ${p.google_business.summary.length}/1500 chars`);
  }
  return errs;
}

// ─── media ───────────────────────────────────────────────────────────────────

async function hosted(pathOrUrl: string, kind: "video" | "image", folder: string): Promise<string> {
  if (/^https?:\/\//.test(pathOrUrl)) return pathOrUrl;
  if (!existsSync(pathOrUrl)) throw new Error(`file not found: ${pathOrUrl}`);
  const r = await cloudinary.uploader.upload(pathOrUrl, { resource_type: kind, folder, overwrite: false });
  return r.secure_url;
}

// ─── platform publishers (video) ─────────────────────────────────────────────

async function instagramReel(conn: SocialConnection, caption: string, videoUrl: string, ai: boolean): Promise<PublishResult> {
  const igUserId = (conn.platformMetadata as InstagramMetadata | null)?.igUserId ?? conn.platformUserId ?? "";
  const create = async (withAi: boolean) => {
    const body: Record<string, unknown> = { media_type: "REELS", video_url: videoUrl, caption, share_to_feed: true, access_token: conn.accessToken };
    if (withAi) body.is_ai_generated = true;
    const r = await fetch(`${GRAPH_FB}/${igUserId}/media`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return r.json();
  };
  let c = await create(ai);
  if (c.error && ai) {
    console.warn(`  instagram: container with the AI flag was refused (${c.error.message}); retrying without it`);
    c = await create(false);
  }
  if (c.error) return { success: false, error: c.error.message };
  for (let i = 0; i < 60; i++) {
    await sleep(5000);
    const s = await (await fetch(`${GRAPH_FB}/${c.id}?fields=status_code,status&access_token=${conn.accessToken}`)).json();
    if (s.status_code === "FINISHED") break;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") return { success: false, error: `instagram processing: ${s.status ?? s.status_code}` };
    if (i === 59) return { success: false, error: "instagram: reel still processing after 5 minutes" };
  }
  const pub = await (await fetch(`${GRAPH_FB}/${igUserId}/media_publish`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ creation_id: c.id, access_token: conn.accessToken }) })).json();
  return pub.error ? { success: false, error: pub.error.message } : { success: true, platformPostId: pub.id };
}

async function facebookReel(conn: SocialConnection, caption: string, videoUrl: string): Promise<PublishResult> {
  const meta = conn.platformMetadata as FacebookMetadata | null;
  const pageId = meta?.pageId ?? conn.platformUserId ?? "";
  const pageToken = meta?.pageAccessToken ? decryptToken(meta.pageAccessToken) : conn.accessToken;
  return publishFacebookReel(pageId, pageToken, caption, videoUrl);
}

async function threadsVideo(conn: SocialConnection, text: string, videoUrl: string, ai: boolean): Promise<PublishResult> {
  const uid = (conn.platformMetadata as ThreadsMetadata | null)?.threadsUserId ?? conn.platformUserId ?? "";
  const body: Record<string, unknown> = { media_type: "VIDEO", video_url: videoUrl, text, access_token: conn.accessToken };
  if (ai) body.is_made_with_ai = true;
  let c = await (await fetch(`${GRAPH_THREADS}/${uid}/threads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  if (c.error && ai) {
    console.warn(`  threads: container with the AI flag was refused (${c.error.message}); retrying without it`);
    delete body.is_made_with_ai;
    c = await (await fetch(`${GRAPH_THREADS}/${uid}/threads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  }
  if (c.error) return { success: false, error: c.error.message };
  for (let i = 0; i < 60; i++) {
    await sleep(5000);
    const s = await (await fetch(`${GRAPH_THREADS}/${c.id}?fields=status,error_message&access_token=${conn.accessToken}`)).json();
    if (s.status === "FINISHED") break;
    if (s.status === "ERROR" || s.status === "EXPIRED") return { success: false, error: `threads processing: ${s.error_message ?? s.status}` };
    if (i === 59) return { success: false, error: "threads: video still processing after 5 minutes" };
  }
  const pub = await (await fetch(`${GRAPH_THREADS}/${uid}/threads_publish`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ creation_id: c.id, access_token: conn.accessToken }) })).json();
  return pub.error ? { success: false, error: pub.error.message } : { success: true, platformPostId: pub.id };
}

async function tiktokVideo(conn: SocialConnection, caption: string, videoUrl: string, ai: boolean, wanted = "PUBLIC_TO_EVERYONE"): Promise<PublishResult & { privacy?: string }> {
  const H = { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json; charset=UTF-8" };
  const info = await (await fetch("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", { method: "POST", headers: H, body: "{}" })).json();
  if (info.error?.code && info.error.code !== "ok") return { success: false, error: `tiktok creator_info: ${info.error.code} ${info.error.message ?? ""}` };
  const options: string[] = info.data?.privacy_level_options ?? [];
  const privacy = options.includes(wanted) ? wanted : options.includes("SELF_ONLY") ? "SELF_ONLY" : options[0];
  if (privacy !== wanted) console.warn(`  tiktok: ${wanted} is not offered for this account (options: ${options.join(", ")}); posting as ${privacy}`);
  const proxied = videoUrl.includes("res.cloudinary.com") ? `${SITE}/api/media-proxy?url=${encodeURIComponent(videoUrl)}` : videoUrl;
  const init = await (await fetch("https://open.tiktokapis.com/v2/post/publish/video/init/", { method: "POST", headers: H, body: JSON.stringify({
    post_info: { title: caption, privacy_level: privacy, disable_duet: false, disable_stitch: false, disable_comment: false,
                 is_aigc: ai, brand_organic_toggle: true, brand_content_toggle: false },
    source_info: { source: "PULL_FROM_URL", video_url: proxied },
  }) })).json();
  if (init.error?.code && init.error.code !== "ok") return { success: false, error: `tiktok init: ${init.error.code} ${init.error.message ?? ""}` };
  const publishId = init.data?.publish_id;
  for (let i = 0; i < 40; i++) {
    await sleep(5000);
    const s = await (await fetch("https://open.tiktokapis.com/v2/post/publish/status/fetch/", { method: "POST", headers: H, body: JSON.stringify({ publish_id: publishId }) })).json();
    const st = s.data?.status;
    if (st === "PUBLISH_COMPLETE") return { success: true, platformPostId: publishId, privacy };
    if (st === "FAILED") return { success: false, error: `tiktok processing: ${s.data?.fail_reason ?? "unknown"}` };
  }
  return { success: true, platformPostId: publishId, privacy };
}

async function youtubeShort(conn: SocialConnection, y: { title: string; description: string; tags?: string[] }, videoUrl: string, ai: boolean): Promise<PublishResult> {
  const bytes = new Uint8Array(await (await fetch(videoUrl)).arrayBuffer());
  const meta = {
    snippet: { title: y.title, description: y.description, tags: y.tags ?? [], categoryId: "22", defaultLanguage: "es", defaultAudioLanguage: "es" },
    status: { privacyStatus: "public", selfDeclaredMadeForKids: false, containsSyntheticMedia: ai },
  };
  const b = `yt_${Date.now()}`, enc = new TextEncoder();
  const head = enc.encode(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: video/mp4\r\n\r\n`);
  const tail = enc.encode(`\r\n--${b}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0); body.set(bytes, head.length); body.set(tail, head.length + bytes.length);
  const r = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status", {
    method: "POST", headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": `multipart/related; boundary=${b}` }, body,
  });
  const d = await r.json();
  return !r.ok || d.error ? { success: false, error: d.error?.message ?? `youtube HTTP ${r.status}` } : { success: true, platformPostId: d.id };
}

async function gbpPost(conn: SocialConnection, g: { summary: string; url?: string }, coverUrl: string): Promise<PublishResult> {
  const loc = (conn.platformMetadata as GoogleBusinessMetadata | null)?.locationId ?? conn.platformUserId ?? "";
  const body: Record<string, unknown> = { languageCode: "es", summary: g.summary, topicType: "STANDARD", media: [{ mediaFormat: "PHOTO", sourceUrl: coverUrl }] };
  if (g.url) body.callToAction = { actionType: "LEARN_MORE", url: g.url };
  const r = await fetch(`https://mybusiness.googleapis.com/v4/${loc}/localPosts`, {
    method: "POST", headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  return !r.ok ? { success: false, error: d.error?.message ?? `google business HTTP ${r.status}` } : { success: true, platformPostId: d.name };
}

// ─── main ────────────────────────────────────────────────────────────────────

async function defaultUser(): Promise<string> {
  const rows = await db.select({ userId: socialPlatformConnections.userId, n: sql<number>`count(distinct ${socialPlatformConnections.platform})` })
    .from(socialPlatformConnections).where(sql`${socialPlatformConnections.status} = 'active'`)
    .groupBy(socialPlatformConnections.userId).orderBy(sql`2 desc, max(${socialPlatformConnections.updatedAt}) desc`).limit(1);
  if (!rows[0]) throw new Error("no active social connections");
  return rows[0].userId;
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) throw new Error("usage: pnpm social:post <manifest.json> [--publish] [--only=a,b] [--force]");
  const publish = args.includes("--publish"), force = args.includes("--force");
  const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",") as SocialPlatform[] | undefined;
  const manifestPath = resolve(file);
  const m: Manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const base = dirname(manifestPath);
  const abs = (p?: string) => (!p || /^https?:\/\//.test(p) ? p : resolve(base, p));
  const resultsPath = manifestPath.replace(/\.json$/, "") + ".results.json";
  const results: Results = existsSync(resultsPath) ? JSON.parse(readFileSync(resultsPath, "utf8")) : {};

  const errs = check(m);
  if (errs.length) throw new Error("manifest problems:\n - " + errs.join("\n - "));
  const userId = m.userId ?? (await defaultUser());
  const targets = ORDER.filter((p) => m.platforms[p] && (!only || only.includes(p)));
  const ai = m.aiGenerated ?? false;

  console.log(`${publish ? "PUBLISH" : "DRY RUN"} · ${m.title} · ${targets.length} platform(s) · AI disclosure: ${ai ? "on" : "off"}`);
  const conns: Partial<Record<SocialPlatform, SocialConnection>> = {};
  for (const p of targets) {
    const c = await getConnection(userId, p);
    if (!c) { console.log(`  ${p.padEnd(16)} NOT CONNECTED`); continue; }
    conns[p] = c;
    const prev = results[p] as Results[string] | undefined;
    console.log(`  ${p.padEnd(16)} ${c.platformAccountName ?? ""}${prev?.status === "published" ? `  (already published: ${prev.platformPostId})` : ""}`);
  }
  for (const p of targets) {                 // is each connection still usable? (a refresh is the only write)
    const c0 = conns[p];
    if (!c0) continue;
    let ok = "ok";
    try {
      const c = await refreshTokenIfNeeded(c0);
      conns[p] = c;
      const probe = p === "facebook" ? `${GRAPH_FB}/${(c.platformMetadata as FacebookMetadata | null)?.pageId ?? c.platformUserId}?fields=name&access_token=${
            (c.platformMetadata as FacebookMetadata | null)?.pageAccessToken ? decryptToken((c.platformMetadata as FacebookMetadata).pageAccessToken) : c.accessToken}`
        : p === "instagram" ? `${GRAPH_FB}/${(c.platformMetadata as InstagramMetadata | null)?.igUserId ?? c.platformUserId}?fields=username&access_token=${c.accessToken}`
        : p === "threads" ? `${GRAPH_THREADS}/me?fields=username&access_token=${c.accessToken}`
        : p === "youtube" ? null : null;
      if (probe) {
        const d = await (await fetch(probe)).json();
        if (d.error) ok = `token problem: ${d.error.message}`;
        else ok = `ok (${d.name ?? d.username ?? ""})`;
      } else if (p === "youtube") {
        const d = await (await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${c.accessToken}` } })).json();
        ok = d.error ? `token problem: ${d.error.message}` : `ok (${d.items?.[0]?.snippet?.title ?? "?"})`;
      }
    } catch (e) {
      ok = `RECONNECT NEEDED: ${(e as Error).message}`;
    }
    console.log(`  check ${p.padEnd(16)} ${ok}`);
  }
  if (conns.tiktok) {                       // read-only: what TikTok allows this account right now
    try {
      const t = await refreshTokenIfNeeded(conns.tiktok);
      conns.tiktok = t;
      const info = await (await fetch("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", { method: "POST",
        headers: { Authorization: `Bearer ${t.accessToken}`, "Content-Type": "application/json; charset=UTF-8" }, body: "{}" })).json();
      if (info.error?.code && info.error.code !== "ok") console.log(`  tiktok check: ${info.error.code} ${info.error.message ?? ""}`);
      else console.log(`  tiktok check: posting as @${info.data?.creator_username} ("${info.data?.creator_nickname}"), privacy options ${JSON.stringify(info.data?.privacy_level_options)}, max ${info.data?.max_video_post_duration_sec}s`);
    } catch (e) { console.log(`  tiktok check failed: ${(e as Error).message}`); }
  }
  if (!publish) {
    console.log("\nNothing was posted. Add --publish to post.");
    return;
  }

  const videoUrl = results._media?.video ?? await hosted(abs(m.video)!, "video", "social-media/organic");
  const coverUrl = m.cover ? results._media?.cover ?? await hosted(abs(m.cover)!, "image", "social-media/organic") : undefined;
  results._media = { video: videoUrl, cover: coverUrl };
  writeFileSync(resultsPath, JSON.stringify(results, null, 2));
  console.log(`  video: ${videoUrl}${coverUrl ? `\n  cover: ${coverUrl}` : ""}`);

  for (const p of targets) {
    const c0 = conns[p];
    if (!c0) continue;
    if ((results[p] as Results[string] | undefined)?.status === "published" && !force) { console.log(`  ${p}: skipped (already published)`); continue; }
    let c = c0;
    try { c = await refreshTokenIfNeeded(c0); } catch (e) { console.warn(`  ${p}: token refresh failed (${(e as Error).message}); trying the stored token`); }
    console.log(`  ${p}: publishing…`);
    const P = m.platforms;
    let r: PublishResult & { privacy?: string };
    try {
      r = p === "facebook" ? await facebookReel(c, P.facebook!.caption, videoUrl)
        : p === "instagram" ? await instagramReel(c, P.instagram!.caption, videoUrl, ai)
        : p === "threads" ? await threadsVideo(c, P.threads!.text, videoUrl, ai)
        : p === "tiktok" ? await tiktokVideo(c, P.tiktok!.caption, videoUrl, ai, P.tiktok!.privacy)
        : p === "youtube" ? await youtubeShort(c, P.youtube!, videoUrl, ai)
        : await gbpPost(c, P.google_business!, coverUrl!);
    } catch (e) {
      r = { success: false, error: (e as Error).message };
    }
    const now = new Date();
    results[p] = r.success ? { status: "published", platformPostId: r.platformPostId, at: now.toISOString() } : { status: "failed", error: r.error, at: now.toISOString() };
    writeFileSync(resultsPath, JSON.stringify(results, null, 2));
    await db.insert(socialScheduledPosts).values({
      id: nanoid(), userId, sanityPostId: `organic:${m.id}`, sanityPostTitle: m.title, platform: p,
      format: p === "google_business" ? "post" : "reel", locale: "es", scheduledFor: now, publishedAt: r.success ? now : null,
      status: r.success ? "published" : "failed", platformPostId: r.platformPostId ?? null, errorMessage: r.success ? null : (r.error ?? "unknown"),
      attemptCount: 1, imageUrl: coverUrl ?? null, videoUrl,
    });
    console.log(`  ${p}: ${r.success ? `published ${r.platformPostId ?? ""}${r.privacy ? ` (${r.privacy})` : ""}` : `FAILED — ${r.error}`}`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
