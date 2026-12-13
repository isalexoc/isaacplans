/**
 * Organic video publishing: one vertical video to one platform, with copy written for that platform and the
 * platform's own AI-content disclosure. Used by `pnpm social:post` (posts right away from the command line)
 * and by scheduled organic posts (`copySnapshot.kind === "organic"`, published at their exact time by the
 * QStash social-publish worker or the daily reconcile).
 *
 * The Social Media Studio publishers (./publishers) post one caption everywhere and set no AI flags, so
 * organic posts never go through them.
 */
import { decryptToken } from "./token-crypto";
import { publishFacebookReel } from "./publishers/facebook";
import type {
  FacebookMetadata, GoogleBusinessMetadata, InstagramMetadata, PublishResult, SocialConnection, SocialPlatform, ThreadsMetadata,
} from "./types";

export type OrganicCopy = Partial<{
  facebook: { caption: string };
  instagram: { caption: string };
  threads: { text: string };
  tiktok: { caption: string; privacy?: string };
  youtube: { title: string; description: string; tags?: string[] };
  google_business: { summary: string; url?: string };
}>;

/** What a scheduled organic row carries in `social_scheduled_posts.copy_snapshot`. */
export type OrganicSnapshot = {
  kind: "organic";
  version: 1;
  /** Stable episode id, also stored as sanityPostId "organic:<id>". */
  episodeId: string;
  title: string;
  aiGenerated: boolean;
  /** Copy for this row's platform only. */
  copy: OrganicCopy;
  /** Set once the episode summary went to Telegram (claimed atomically on one row). */
  notified?: boolean;
};

export function isOrganicSnapshot(v: unknown): v is OrganicSnapshot {
  return !!v && typeof v === "object" && (v as { kind?: unknown }).kind === "organic";
}

export type OrganicResult = PublishResult & { privacy?: string; permalink?: string };

const GRAPH_FB = "https://graph.facebook.com/v21.0";
const GRAPH_THREADS = "https://graph.threads.net/v1.0";
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.isaacplans.com";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Platform limits checked before anything is posted. Returns the problems found (empty = fine). */
export function checkOrganicCopy(p: OrganicCopy, hasCover: boolean): string[] {
  const errs: string[] = [];
  const hashtags = (s: string) => (s.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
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
    if (!hasCover) errs.push("google_business needs a cover image (photo post)");
    if (p.google_business.summary.length > 1500) errs.push(`google_business summary ${p.google_business.summary.length}/1500 chars`);
  }
  return errs;
}

// ─── platform publishers ─────────────────────────────────────────────────────

export async function instagramReel(conn: SocialConnection, caption: string, videoUrl: string, ai: boolean): Promise<OrganicResult> {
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
  if (pub.error) return { success: false, error: pub.error.message };
  const link = await fetch(`${GRAPH_FB}/${pub.id}?fields=permalink&access_token=${conn.accessToken}`).then((r) => r.json()).catch(() => ({}));
  return { success: true, platformPostId: pub.id, permalink: link?.permalink };
}

export async function facebookReel(conn: SocialConnection, caption: string, videoUrl: string): Promise<OrganicResult> {
  const meta = conn.platformMetadata as FacebookMetadata | null;
  const pageId = meta?.pageId ?? conn.platformUserId ?? "";
  const pageToken = meta?.pageAccessToken ? decryptToken(meta.pageAccessToken) : conn.accessToken;
  const r = await publishFacebookReel(pageId, pageToken, caption, videoUrl);
  return r.success && r.platformPostId ? { ...r, permalink: `https://www.facebook.com/reel/${r.platformPostId}/` } : r;
}

export async function threadsVideo(conn: SocialConnection, text: string, videoUrl: string, ai: boolean): Promise<OrganicResult> {
  const uid = (conn.platformMetadata as ThreadsMetadata | null)?.threadsUserId ?? conn.platformUserId ?? "";
  const body: Record<string, unknown> = { media_type: "VIDEO", video_url: videoUrl, text, access_token: conn.accessToken };
  if (ai) body.is_made_with_ai = true;
  const post = async () => (await fetch(`${GRAPH_THREADS}/${uid}/threads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  let c = await post();
  if (c.error && ai) {
    console.warn(`  threads: container with the AI flag was refused (${c.error.message}); retrying without it`);
    delete body.is_made_with_ai;
    c = await post();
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
  if (pub.error) return { success: false, error: pub.error.message };
  const link = await fetch(`${GRAPH_THREADS}/${pub.id}?fields=permalink&access_token=${conn.accessToken}`).then((r) => r.json()).catch(() => ({}));
  return { success: true, platformPostId: pub.id, permalink: link?.permalink };
}

export async function tiktokVideo(conn: SocialConnection, caption: string, videoUrl: string, ai: boolean, wanted = "PUBLIC_TO_EVERYONE"): Promise<OrganicResult> {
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
  const profile = info.data?.creator_username ? `https://www.tiktok.com/@${info.data.creator_username}` : undefined;
  for (let i = 0; i < 40; i++) {
    await sleep(5000);
    const s = await (await fetch("https://open.tiktokapis.com/v2/post/publish/status/fetch/", { method: "POST", headers: H, body: JSON.stringify({ publish_id: publishId }) })).json();
    const st = s.data?.status;
    if (st === "PUBLISH_COMPLETE") return { success: true, platformPostId: publishId, privacy, permalink: profile };
    if (st === "FAILED") return { success: false, error: `tiktok processing: ${s.data?.fail_reason ?? "unknown"}` };
  }
  return { success: true, platformPostId: publishId, privacy, permalink: profile };
}

export async function youtubeShort(conn: SocialConnection, y: { title: string; description: string; tags?: string[] }, videoUrl: string, ai: boolean): Promise<OrganicResult> {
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
  return !r.ok || d.error ? { success: false, error: d.error?.message ?? `youtube HTTP ${r.status}` }
    : { success: true, platformPostId: d.id, permalink: `https://youtube.com/shorts/${d.id}` };
}

export async function gbpPost(conn: SocialConnection, g: { summary: string; url?: string }, coverUrl: string): Promise<OrganicResult> {
  const loc = (conn.platformMetadata as GoogleBusinessMetadata | null)?.locationId ?? conn.platformUserId ?? "";
  const body: Record<string, unknown> = { languageCode: "es", summary: g.summary, topicType: "STANDARD", media: [{ mediaFormat: "PHOTO", sourceUrl: coverUrl }] };
  if (g.url) body.callToAction = { actionType: "LEARN_MORE", url: g.url };
  const r = await fetch(`https://mybusiness.googleapis.com/v4/${loc}/localPosts`, {
    method: "POST", headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  return !r.ok ? { success: false, error: d.error?.message ?? `google business HTTP ${r.status}` }
    : { success: true, platformPostId: d.name, permalink: d.searchUrl };
}

/** Publish one platform's copy. Throws only on network-level failures (callers catch). */
export async function publishOrganic(
  conn: SocialConnection, platform: SocialPlatform, copy: OrganicCopy, media: { videoUrl: string; coverUrl?: string }, ai: boolean,
): Promise<OrganicResult> {
  switch (platform) {
    case "facebook": return copy.facebook ? facebookReel(conn, copy.facebook.caption, media.videoUrl) : { success: false, error: "no facebook copy" };
    case "instagram": return copy.instagram ? instagramReel(conn, copy.instagram.caption, media.videoUrl, ai) : { success: false, error: "no instagram copy" };
    case "threads": return copy.threads ? threadsVideo(conn, copy.threads.text, media.videoUrl, ai) : { success: false, error: "no threads copy" };
    case "tiktok": return copy.tiktok ? tiktokVideo(conn, copy.tiktok.caption, media.videoUrl, ai, copy.tiktok.privacy) : { success: false, error: "no tiktok copy" };
    case "youtube": return copy.youtube ? youtubeShort(conn, copy.youtube, media.videoUrl, ai) : { success: false, error: "no youtube copy" };
    case "google_business":
      if (!copy.google_business) return { success: false, error: "no google_business copy" };
      if (!media.coverUrl) return { success: false, error: "google_business needs a cover image" };
      return gbpPost(conn, copy.google_business, media.coverUrl);
    default: return { success: false, error: `organic publishing does not support ${platform}` };
  }
}
