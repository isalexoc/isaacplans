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
import { checkOrganicCopy, publishOrganic, type OrganicResult } from "@/lib/social-publishing/organic";
import { decryptToken } from "@/lib/social-publishing/token-crypto";
import type { FacebookMetadata, InstagramMetadata, SocialConnection, SocialPlatform } from "@/lib/social-publishing/types";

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
export type Results = Record<string, { status: "published" | "failed"; platformPostId?: string; permalink?: string; error?: string; at: string }> & {
  /** Hosted copies of the manifest's local files, reused so a re-post never uploads them again. */
  _media?: { video?: string; cover?: string };
};

const GRAPH_FB = "https://graph.facebook.com/v21.0";
const GRAPH_THREADS = "https://graph.threads.net/v1.0";
const ORDER: SocialPlatform[] = ["youtube", "facebook", "instagram", "tiktok", "threads", "google_business"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ─── checks ──────────────────────────────────────────────────────────────────

function check(m: Manifest): string[] {
  const errs: string[] = [];
  if (!m.id || !/^[a-z0-9-]+$/.test(m.id)) errs.push("id must be a lowercase slug");
  if (!m.video) errs.push("video is required");
  return [...errs, ...checkOrganicCopy(m.platforms, !!m.cover)];
}

// ─── media ───────────────────────────────────────────────────────────────────

async function hosted(pathOrUrl: string, kind: "video" | "image", folder: string): Promise<string> {
  if (/^https?:\/\//.test(pathOrUrl)) return pathOrUrl;
  if (!existsSync(pathOrUrl)) throw new Error(`file not found: ${pathOrUrl}`);
  const r = await cloudinary.uploader.upload(pathOrUrl, { resource_type: kind, folder, overwrite: false });
  return r.secure_url;
}

// ─── main ────────────────────────────────────────────────────────────────────

/**
 * TikTok's access lasts 24 hours and can only be renewed with the app's production keys, which live on the site:
 * this PC's .env has the sandbox ones, so renewing here always fails ("Refresh token is invalid or expired").
 * Ask the site to run its renewal job and read the connection again. Never throws: the check that follows
 * reports a connection that is still dead.
 */
async function renewOnSite(conn: SocialConnection): Promise<SocialConnection> {
  if (!conn.tokenExpiresAt || conn.tokenExpiresAt.getTime() - Date.now() > 60 * 60 * 1000) return conn;
  const site = process.env.QSTASH_TARGET_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://www.isaacplans.com";
  try {
    const r = await fetch(`${site.replace(/\/$/, "")}/api/cron/social-token-refresh`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` }, signal: AbortSignal.timeout(60_000) });
    const d = (await r.json().catch(() => ({}))) as { results?: { platform: string; success: boolean; error?: string }[] };
    console.log(`  tiktok: access renewed by the site: HTTP ${r.status} ${(d.results ?? []).filter((x) => x.platform === "tiktok").map((x) => (x.success ? "ok" : x.error)).join(", ")}`);
  } catch (e) { console.warn(`  tiktok: the site could not renew the access (${(e as Error).message})`); }
  return (await getConnection(conn.userId, "tiktok")) ?? conn;
}

async function defaultUser(): Promise<string> {
  const rows = await db.select({ userId: socialPlatformConnections.userId, n: sql<number>`count(distinct ${socialPlatformConnections.platform})` })
    .from(socialPlatformConnections).where(sql`${socialPlatformConnections.status} = 'active'`)
    .groupBy(socialPlatformConnections.userId).orderBy(sql`2 desc, max(${socialPlatformConnections.updatedAt}) desc`).limit(1);
  if (!rows[0]) throw new Error("no active social connections");
  return rows[0].userId;
}

/** Check (and with publish=true, post) one manifest. Also used by the Historias IUL engine. Returns the results file. */
export async function postManifest(file: string, opts: { publish?: boolean; force?: boolean; only?: SocialPlatform[] } = {}): Promise<Results> {
  const { publish = false, force = false, only } = opts;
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
    let c = await getConnection(userId, p);
    if (c && p === "tiktok") c = await renewOnSite(c);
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
    return results;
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
    let r: OrganicResult;
    try {
      r = await publishOrganic(c, p, m.platforms, { videoUrl, coverUrl }, ai);
    } catch (e) {
      r = { success: false, error: (e as Error).message };
    }
    const now = new Date();
    results[p] = r.success ? { status: "published", platformPostId: r.platformPostId, permalink: r.permalink, at: now.toISOString() } : { status: "failed", error: r.error, at: now.toISOString() };
    writeFileSync(resultsPath, JSON.stringify(results, null, 2));
    await db.insert(socialScheduledPosts).values({
      id: nanoid(), userId, sanityPostId: `organic:${m.id}`, sanityPostTitle: m.title, platform: p,
      format: p === "google_business" ? "post" : "reel", locale: "es", scheduledFor: now, publishedAt: r.success ? now : null,
      status: r.success ? "published" : "failed", platformPostId: r.platformPostId ?? null, errorMessage: r.success ? null : (r.error ?? "unknown"),
      attemptCount: 1, imageUrl: coverUrl ?? null, videoUrl,
    });
    console.log(`  ${p}: ${r.success ? `published ${r.platformPostId ?? ""}${r.privacy ? ` (${r.privacy})` : ""}` : `FAILED — ${r.error}`}`);
  }
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) throw new Error("usage: pnpm social:post <manifest.json> [--publish] [--only=a,b] [--force]");
  const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",") as SocialPlatform[] | undefined;
  await postManifest(file, { publish: args.includes("--publish"), force: args.includes("--force"), only });
}

if (/social-post\.ts$/.test(process.argv[1] ?? "")) {
  main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
