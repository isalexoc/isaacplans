/**
 * Reads the recent comments of every platform. Nothing here touches the database, and a platform that fails never
 * stops the others: it comes back with its status, which the inbox shows.
 *
 * Ads: the Marketing API says which Facebook and Instagram post is behind each ad (META_ADS_READ_TOKEN, the same
 * token the ad-spend ledger uses); their comments are read with the Page's own connection, like any other post's.
 * TikTok has no comments API for this kind of app.
 */
import { decryptToken } from "@/lib/social-publishing/token-crypto";
import { refreshYouTubeToken } from "@/lib/social-publishing/oauth/youtube";
import { instagramHidesAuthors, parseFacebookPost, parseInstagramMedia, parseThreadsConversation, parseYouTubeThreads, statusOf, type AdInfo, type FoundComment, type SourceStatus } from "./core";

/** What a connection row carries, still encrypted: this is what gets cached between runs. */
export type Creds = { accessToken: string; refreshToken: string | null; expiresAt: string | null; accountId: string; accountName: string };
export type AdPost = AdInfo & { facebookPostId: string | null; instagramMediaId: string | null };
export type SourceResult = { status: SourceStatus; note: string | null; comments: FoundComment[] };

const GRAPH = "https://graph.facebook.com/v21.0";
const THREADS = "https://graph.threads.net/v1.0";
const YT = "https://www.googleapis.com/youtube/v3";
const FB_COMMENTS = "comments.filter(stream).order(reverse_chronological).limit(50){id,message,from,created_time,permalink_url,parent{id},attachment{type}}";
const IG_COMMENTS = "comments.limit(50){id,text,username,timestamp,replies.limit(30){id,text,username,timestamp}}";
const POSTS = 40;
const HIDDEN = { status: "no_permission" as const, note: "Instagram no dice quién comentó" };

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(20_000), cache: "no-store" });
    return await r.json().catch(() => ({ error: { message: `HTTP ${r.status}` } }));
  } catch (e) { return { error: { message: (e as Error).name === "TimeoutError" ? "no respondió a tiempo" : "sin conexión" } }; }
}
const q = (p: Record<string, string>) => new URLSearchParams(p).toString();
const failed = (error: any): SourceResult => ({ ...statusOf(error), comments: [] });

/** Several Graph objects in one call. One unreadable id fails the whole call, so then they are asked one by one. */
async function graphMany(ids: string[], fields: string, token: string): Promise<{ items: any[]; error: any }> {
  const items: any[] = [];
  let error: any = null;
  for (let i = 0; i < ids.length; i += 25) {
    const chunk = ids.slice(i, i + 25);
    const d = await getJson(`${GRAPH}/?${q({ ids: chunk.join(","), fields, access_token: token })}`);
    if (!d.error) { items.push(...Object.values(d)); continue; }
    if (chunk.length === 1 || statusOf(d.error).status === "reconnect") { error = d.error; continue; }
    const one = await Promise.all(chunk.map((id) => getJson(`${GRAPH}/${id}?${q({ fields, access_token: token })}`)));
    for (const x of one) { if (x.error) error ??= x.error; else items.push(x); }
  }
  return { items, error };
}

export async function readFacebook(c: Creds): Promise<SourceResult> {
  const d = await getJson(`${GRAPH}/${c.accountId}/feed?${q({ fields: `id,message,permalink_url,${FB_COMMENTS}`, limit: String(POSTS), access_token: decryptToken(c.accessToken) })}`);
  return d.error ? failed(d.error) : { status: "ok", note: null, comments: (d.data ?? []).flatMap((p: any) => parseFacebookPost(p, c.accountId)) };
}

export async function readInstagram(c: Creds): Promise<SourceResult> {
  const d = await getJson(`${GRAPH}/${c.accountId}/media?${q({ fields: `id,caption,permalink,${IG_COMMENTS}`, limit: String(POSTS), access_token: decryptToken(c.accessToken) })}`);
  if (d.error) return failed(d.error);
  const comments = (d.data ?? []).flatMap((m: any) => parseInstagramMedia(m, c.accountName));
  return instagramHidesAuthors(comments) ? { ...HIDDEN, comments: [] } : { status: "ok", note: null, comments };
}

/** Comments on the ads' Facebook and Instagram posts, labeled with the ad and its campaign. */
export async function readAds(ads: AdPost[], fb: Creds | null, ig: Creds | null): Promise<SourceResult> {
  const byFb = new Map(ads.filter((a) => a.facebookPostId).map((a) => [a.facebookPostId!, a]));
  const byIg = new Map(ads.filter((a) => a.instagramMediaId).map((a) => [a.instagramMediaId!, a]));
  const [f, i] = await Promise.all([
    fb && byFb.size ? graphMany([...byFb.keys()], `id,message,permalink_url,${FB_COMMENTS}`, decryptToken(fb.accessToken)) : { items: [], error: null },
    ig && byIg.size ? graphMany([...byIg.keys()], `id,caption,permalink,${IG_COMMENTS}`, decryptToken(ig.accessToken)) : { items: [], error: null },
  ]);
  const igComments = i.items.flatMap((m) => parseInstagramMedia(m, ig!.accountName, byIg.get(String(m.id))));
  const hidden = instagramHidesAuthors(igComments);
  const comments = [...f.items.flatMap((p) => parseFacebookPost(p, fb!.accountId, byFb.get(String(p.id)))), ...(hidden ? [] : igComments)];
  const error = f.error ?? i.error;
  if (hidden && !error) return { ...HIDDEN, comments };
  return error ? { ...statusOf(error), comments } : { status: "ok", note: null, comments };
}

export async function readThreads(c: Creds): Promise<SourceResult> {
  const token = decryptToken(c.accessToken);
  const [me, d] = await Promise.all([
    getJson(`${THREADS}/me?${q({ fields: "username", access_token: token })}`),
    getJson(`${THREADS}/me/threads?${q({ fields: "id,text,permalink,has_replies", limit: String(POSTS), access_token: token })}`),
  ]);
  if (d.error) return failed(d.error);
  const posts = (d.data ?? []).filter((p: any) => p.has_replies).slice(0, 20);
  // With no replies anywhere the permission would go unnoticed until the first one: ask about the latest post anyway.
  const ask = posts.length ? posts : (d.data ?? []).slice(0, 1);
  const all = await Promise.all(ask.map(async (p: any) => ({ p, r: await getJson(`${THREADS}/${p.id}/conversation?${q({ fields: "id,text,username,permalink,timestamp,is_reply_owned_by_me,replied_to", limit: "50", access_token: token })}`) })));
  const error = all.find((x) => x.r.error)?.r.error;
  const comments = all.flatMap((x) => parseThreadsConversation(x.p, x.r.data ?? [], me.username ?? ""));
  return error ? { ...statusOf(error), comments } : { status: "ok", note: null, comments };
}

export async function readYouTube(c: Creds): Promise<SourceResult> {
  let token = decryptToken(c.accessToken);
  if (c.refreshToken && (!c.expiresAt || Date.parse(c.expiresAt) < Date.now() + 5 * 60e3)) {
    // Google access lasts an hour. Renewed in memory only: saving it would wake the database on every run.
    try { token = (await refreshYouTubeToken(decryptToken(c.refreshToken))).accessToken; } catch (e) { return failed({ message: (e as Error).message }); }
  }
  const auth = { Authorization: `Bearer ${token}` };
  const d = await getJson(`${YT}/commentThreads?${q({ part: "snippet,replies", allThreadsRelatedToChannelId: c.accountId, order: "time", maxResults: "50", textFormat: "plainText" })}`, auth);
  return d.error ? failed(d.error) : { status: "ok", note: null, comments: parseYouTubeThreads(d.items ?? [], c.accountId) };
}

/** YouTube comments don't say which video they are on: ask only for the videos of new comments. */
export async function nameYouTubeVideos(comments: FoundComment[], c: Creds): Promise<void> {
  const ids = [...new Set(comments.filter((x) => x.platform === "youtube" && !x.postTitle).map((x) => x.postId))].slice(0, 50);
  if (!ids.length) return;
  let token = decryptToken(c.accessToken);
  if (c.refreshToken && (!c.expiresAt || Date.parse(c.expiresAt) < Date.now() + 5 * 60e3)) token = (await refreshYouTubeToken(decryptToken(c.refreshToken)).catch(() => ({ accessToken: token }))).accessToken;
  const d = await getJson(`${YT}/videos?${q({ part: "snippet", id: ids.join(",") })}`, { Authorization: `Bearer ${token}` });
  const names = new Map<string, string>((d.items ?? []).map((v: any) => [v.id, v.snippet?.title]));
  for (const x of comments) if (x.platform === "youtube") x.postTitle ??= names.get(x.postId) ?? null;
}
