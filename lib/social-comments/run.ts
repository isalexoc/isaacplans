/**
 * One check of every platform: QStash calls it every 15 minutes, and "Revisar ahora" on the page.
 *
 * Neon bills by the minute it is awake, so a quiet run must not touch it: what a run needs to know (the connections,
 * still encrypted, and the comments already saved) lives in Next's data cache, and only a run that finds something new,
 * a source that starts or stops working, or the first run of the day opens the database.
 */
import { revalidateTag, unstable_cache } from "next/cache";
import { getAdAccount, listAdPosts } from "@/lib/ad-spend/meta";
import { sendTelegramMessageWithButtons } from "@/lib/telegram/api";
import { getTelegramLeadsConfig } from "@/lib/telegram/config";
import { resolveAdminChatId } from "@/lib/telegram/notify";
import { commentMessage, digestMessage, newComments, PLATFORM_LABEL, statusOf, type FoundComment, type SourceKey, type SourceStatus } from "./core";
import { nameYouTubeVideos, readAds, readFacebook, readInstagram, readThreads, readYouTube, type AdPost, type Creds, type SourceResult } from "./sources";
import { loadSnapshot, markAnnounced, pendingAnnouncements, saveComments, saveSources, type Snapshot } from "./store";

/** Anything that changes the snapshot (new comments, a reconnected account) clears this. */
export const COMMENTS_TAG = "social-comments";
const INBOX_URL = `${process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "https://www.isaacplans.com"}/es/admin/comentarios`;
const DAILY_MS = 20 * 36e5;
/** More than this at once goes out as one summary. */
const ONE_BY_ONE = 5;

const cachedSnapshot = unstable_cache(loadSnapshot, ["social-comments-snapshot"], { tags: [COMMENTS_TAG], revalidate: 12 * 3600 });
type AdList = { ads: AdPost[]; error: { message: string; code?: number } | null };
const cachedAds = unstable_cache(async (): Promise<AdList> => {
  const account = await getAdAccount();
  if (!account.ok) throw new Error(JSON.stringify({ message: account.error, code: account.code ?? undefined })); // failures aren't cached
  const r = await listAdPosts(account.data.id);
  if (!r.ok) throw new Error(JSON.stringify({ message: r.error, code: r.code ?? undefined }));
  return { ads: r.data, error: null };
}, ["social-comments-ads"], { tags: [COMMENTS_TAG], revalidate: 3600 });

async function ads(): Promise<AdList> {
  try { return await cachedAds(); } catch (e) {
    try { return { ads: [], error: JSON.parse((e as Error).message) }; } catch { return { ads: [], error: { message: "No se pudo leer la lista de anuncios" } }; }
  }
}

/** The same account may be connected from two logins: use the first one that can read. */
async function firstThatWorks(read: (c: Creds) => Promise<SourceResult>, logins: Creds[]): Promise<{ result: SourceResult; creds: Creds | null }> {
  let best: SourceResult = { status: "reconnect", note: "Sin conexión activa", comments: [] };
  for (const [n, c] of logins.entries()) {
    const r = await read(c);
    if (r.status === "ok") return { result: r, creds: c };
    if (n === 0) best = r;
  }
  return { result: best, creds: logins[0] ?? null };
}

export type CheckResult = { found: number; saved: number; announced: number; sources: Partial<Record<SourceKey, { status: SourceStatus; note: string | null }>>; touchedDatabase: boolean };

export async function checkComments({ fresh = false, retry = false }: { fresh?: boolean; retry?: boolean } = {}): Promise<CheckResult> {
  const snap: Snapshot = fresh ? await loadSnapshot() : await cachedSnapshot();
  const [list, f, i, t, y] = await Promise.all([
    ads(), firstThatWorks(readFacebook, snap.creds.facebook), firstThatWorks(readInstagram, snap.creds.instagram), firstThatWorks(readThreads, snap.creds.threads), firstThatWorks(readYouTube, snap.creds.youtube),
  ]);
  const a: SourceResult = list.error ? { ...statusOf(list.error), comments: [] } : await readAds(list.ads, f.creds, i.creds);
  const results: Record<SourceKey, SourceResult> = { ads: a, facebook: f.result, instagram: i.result, threads: t.result, youtube: y.result };

  const news = newComments(Object.values(results).flatMap((r) => r.comments), new Set(snap.known));
  const keys = Object.keys(results) as SourceKey[];
  // A platform that hiccups for one run isn't news; losing or getting access is.
  const changed = keys.filter((k) => snap.sources[k]?.status !== results[k].status && !(results[k].status === "error" && snap.sources[k]));
  const daily = keys.some((k) => !snap.sources[k] || Date.now() - Date.parse(snap.sources[k]!.checkedAt) > DAILY_MS);
  const out: CheckResult = { found: news.length, saved: 0, announced: 0, sources: Object.fromEntries(keys.map((k) => [k, { status: results[k].status, note: results[k].note }])), touchedDatabase: false };
  if (!news.length && !changed.length && !daily && !fresh && !retry) return out;

  out.touchedDatabase = true;
  if (news.length) {
    if (y.creds) await nameYouTubeVideos(news, y.creds).catch(() => undefined);
    out.saved = await saveComments(news);
  }
  if (changed.length || daily || fresh) await saveSources(keys.map((k) => ({ source: k, status: results[k].status, note: results[k].note })));
  revalidateTag(COMMENTS_TAG);

  const lost = changed.filter((k) => snap.sources[k]?.status === "ok" && results[k].status !== "ok");
  if (lost.length) await tell(`⚠️ Dejé de poder leer los comentarios de ${lost.map((k) => PLATFORM_LABEL[k]).join(", ")}. En la bandeja está el botón para reconectar.`, []);
  out.announced = await announce();
  return out;
}

/** Sends what is still waiting. Throws when Telegram doesn't take it, so QStash runs this again and nothing is lost. */
async function announce(): Promise<number> {
  const waiting = await pendingAnnouncements();
  if (!waiting.length) return 0;
  const inbox = { text: "Abrir bandeja", url: INBOX_URL };
  if (waiting.length > ONE_BY_ONE) {
    if (!(await tell(digestMessage(waiting as FoundLike[]), [[inbox]]))) throw new Error("Telegram did not accept the summary");
    await markAnnounced(waiting.map((w) => w.id));
    return waiting.length;
  }
  for (const w of waiting) {
    const open = w.permalink ? [{ text: `Ver en ${PLATFORM_LABEL[w.platform as SourceKey]}`, url: w.permalink }] : [];
    if (!(await tell(commentMessage(w as FoundLike), [[...open, inbox]]))) throw new Error("Telegram did not accept a comment");
    await markAnnounced([w.id]);
  }
  return waiting.length;
}
type FoundLike = Pick<FoundComment, "platform" | "author" | "body" | "source" | "adName" | "campaign" | "postTitle">;

async function tell(text: string, rows: { text: string; url: string }[][]): Promise<boolean> {
  const config = getTelegramLeadsConfig();
  const chatId = config.botToken ? await resolveAdminChatId(config) : null;
  if (!chatId) return false;
  return (await sendTelegramMessageWithButtons(chatId, text, rows, config)).ok;
}
