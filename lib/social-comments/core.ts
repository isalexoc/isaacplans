/**
 * Comments inbox, the pure part: what each platform answers → one shape, which ones are new, and the Telegram text.
 * No network and no database, so `pnpm test:social-comments` covers it.
 */
export type CommentPlatform = "facebook" | "instagram" | "threads" | "youtube";
export type SourceKey = CommentPlatform | "ads";
export type SourceStatus = "ok" | "no_permission" | "reconnect" | "error";

export const PLATFORM_LABEL: Record<SourceKey, string> = { facebook: "Facebook", instagram: "Instagram", threads: "Threads", youtube: "YouTube", ads: "Anuncios de Meta" };

export type AdInfo = { adName: string; campaign: string | null };
export type FoundComment = {
  /** "<platform>:<comment id>": the same comment always gets the same key, whichever way it was read. */
  key: string;
  platform: CommentPlatform;
  externalId: string;
  postId: string;
  parentKey: string | null;
  author: string | null;
  authorId: string | null;
  body: string;
  ours: boolean;
  source: "ad" | "organic";
  adName: string | null;
  campaign: string | null;
  postTitle: string | null;
  permalink: string | null;
  commentedAt: Date;
};

/** Comments older than this are left alone (the job only looks at recent activity). */
export const MAX_AGE_DAYS = 60;
/** Only recent comments are announced: the first run brings in weeks of old ones in silence. */
export const ANNOUNCE_HOURS = 48;

const oneLine = (s: unknown, max: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
/** Shown between « », so the post's own ones go (every episode's caption opens with a quote). */
const title = (s: unknown) => oneLine(String(s ?? "").replace(/[«»]/g, ""), 90) || null;
/** Facebook ids are "<post>_<comment>", and the first half changes with the way the post was read. */
const fbKey = (id: string) => `facebook:${id.split("_").at(-1)}`;

type Raw = Record<string, any>;

/** A Page post (or an ad's hidden post) with its comments, replies included (filter=stream). */
export function parseFacebookPost(post: Raw, pageId: string, ad?: AdInfo): FoundComment[] {
  return ((post.comments?.data ?? []) as Raw[]).filter((c) => c.id && c.created_time).map((c) => ({
    key: fbKey(String(c.id)), platform: "facebook", externalId: String(c.id), postId: String(post.id),
    parentKey: c.parent?.id ? fbKey(String(c.parent.id)) : null,
    author: c.from?.name ?? null, authorId: c.from?.id ? String(c.from.id) : null,
    body: String(c.message ?? "").trim() || (c.attachment ? "[foto, sticker o enlace]" : "[sin texto]"),
    ours: String(c.from?.id ?? "") === pageId,
    source: ad ? "ad" : "organic", adName: ad?.adName ?? null, campaign: ad?.campaign ?? null,
    postTitle: title(post.message), permalink: c.permalink_url ?? post.permalink_url ?? null, commentedAt: new Date(c.created_time),
  }));
}

/** An Instagram post (or an ad) with its comments and their replies. */
export function parseInstagramMedia(media: Raw, username: string, ad?: AdInfo): FoundComment[] {
  const one = (c: Raw, parent: string | null): FoundComment => {
    const who = c.username ?? c.from?.username ?? null;
    return {
      key: `instagram:${c.id}`, platform: "instagram", externalId: String(c.id), postId: String(media.id), parentKey: parent,
      author: who, authorId: c.from?.id ? String(c.from.id) : null, body: String(c.text ?? "").trim() || "[sin texto]",
      ours: !!who && who.toLowerCase() === username.toLowerCase(),
      source: ad ? "ad" : "organic", adName: ad?.adName ?? null, campaign: ad?.campaign ?? null,
      postTitle: title(media.caption), permalink: media.permalink ?? null, commentedAt: new Date(c.timestamp),
    };
  };
  return ((media.comments?.data ?? []) as Raw[]).filter((c) => c.id && c.timestamp).flatMap((c) => [
    one(c, null), ...((c.replies?.data ?? []) as Raw[]).filter((r) => r.id && r.timestamp).map((r) => one(r, `instagram:${c.id}`)),
  ]);
}

/**
 * Without the comments permission Instagram hands over the text but not who wrote it, so Isaac's own replies can't be
 * told apart. Those are not kept: they come in complete once he accepts the permission.
 */
export const instagramHidesAuthors = (list: FoundComment[]) => list.some((c) => c.platform === "instagram") && !list.some((c) => c.platform === "instagram" && c.author);

/** Every reply under one of Isaac's Threads posts. */
export function parseThreadsConversation(post: Raw, items: Raw[], username: string): FoundComment[] {
  return items.filter((c) => c.id && c.timestamp).map((c) => {
    const to = c.replied_to?.id ? String(c.replied_to.id) : null;
    return {
      key: `threads:${c.id}`, platform: "threads", externalId: String(c.id), postId: String(post.id), parentKey: to && to !== String(post.id) ? `threads:${to}` : null,
      author: c.username ?? null, authorId: null, body: String(c.text ?? "").trim() || "[foto o video]",
      ours: c.is_reply_owned_by_me === true || (!!c.username && String(c.username).toLowerCase() === username.toLowerCase()),
      source: "organic", adName: null, campaign: null, postTitle: title(post.text), permalink: c.permalink ?? post.permalink ?? null, commentedAt: new Date(c.timestamp),
    };
  });
}

/** The channel's latest comment threads, with their replies. */
export function parseYouTubeThreads(items: Raw[], channelId: string): FoundComment[] {
  const one = (id: string, s: Raw, videoId: string, parent: string | null): FoundComment => ({
    key: `youtube:${id}`, platform: "youtube", externalId: id, postId: videoId, parentKey: parent,
    author: s.authorDisplayName ?? null, authorId: s.authorChannelId?.value ?? null, body: String(s.textOriginal ?? s.textDisplay ?? "").trim() || "[sin texto]",
    ours: s.authorChannelId?.value === channelId, source: "organic", adName: null, campaign: null, postTitle: null,
    permalink: `https://www.youtube.com/watch?v=${videoId}&lc=${id}`, commentedAt: new Date(s.publishedAt),
  });
  return items.flatMap((t) => {
    const top = t.snippet?.topLevelComment, videoId = String(t.snippet?.videoId ?? "");
    if (!top?.id || !top.snippet?.publishedAt || !videoId) return [];
    return [one(top.id, top.snippet, videoId, null), ...((t.replies?.comments ?? []) as Raw[]).filter((r) => r.id && r.snippet?.publishedAt).map((r) => one(r.id, r.snippet, videoId, `youtube:${top.id}`))];
  });
}

/** New, recent and unrepeated. A comment read both as an ad's and as a post's counts as the ad's: that's what Isaac needs to know. */
export function newComments(found: FoundComment[], known: ReadonlySet<string>, now = new Date()): FoundComment[] {
  const oldest = now.getTime() - MAX_AGE_DAYS * 864e5;
  const by = new Map<string, FoundComment>();
  for (const c of found) {
    if (known.has(c.key) || !(c.commentedAt.getTime() >= oldest)) continue;
    const had = by.get(c.key);
    if (!had || (had.source === "organic" && c.source === "ad")) by.set(c.key, c);
  }
  return [...by.values()].sort((a, b) => a.commentedAt.getTime() - b.commentedAt.getTime());
}

export const shouldAnnounce = (c: Pick<FoundComment, "ours" | "commentedAt">, now = new Date()) => !c.ours && now.getTime() - c.commentedAt.getTime() <= ANNOUNCE_HOURS * 36e5;

/**
 * A reply this fast is the CRM's automatic one ("Gracias por comentar… envíeme la palabra IUL"), sent about 40 seconds
 * after the comment (seen 2026-12-16). It doesn't count as an answer: the person is still waiting for Isaac.
 */
export const AUTO_REPLY_MS = 3 * 60e3;

/** The comments that Isaac himself already answered, among the ones just read. */
export function answeredByIsaac(list: Pick<FoundComment, "key" | "ours" | "parentKey" | "commentedAt">[]): Set<string> {
  const at = new Map(list.map((c) => [c.key, c.commentedAt.getTime()]));
  return new Set(list.filter((r) => r.ours && r.parentKey && at.has(r.parentKey) && r.commentedAt.getTime() - at.get(r.parentKey)! > AUTO_REPLY_MS).map((r) => r.parentKey!));
}

/** Platform error → what can be done about it. */
export function statusOf(error: { code?: number | string; message?: string; errors?: { reason?: string }[] } | undefined): { status: SourceStatus; note: string } {
  const note = oneLine((error?.message ?? "error").replace(/<[^>]+>/g, ""), 200), code = Number(error?.code); // YouTube answers with HTML
  const all = `${note} ${error?.errors?.map((e) => e.reason).join(" ") ?? ""}`;
  if (code === 190 || code === 401 || /session has been invalidated|invalid_grant|expired or revoked|invalid authentication/i.test(all)) return { status: "reconnect", note };
  if (code === 10 || (code >= 200 && code < 300) || /permission|insufficient.*scope|insufficientPermissions/i.test(all)) return { status: "no_permission", note };
  return { status: "error", note };
}

type Announced = Pick<FoundComment, "platform" | "author" | "body" | "source" | "adName" | "campaign" | "postTitle">;
const where = (c: Announced) => (c.source === "ad" ? `📣 Anuncio «${oneLine(c.adName, 60)}»${c.campaign ? ` · ${oneLine(c.campaign, 60)}` : ""}` : c.postTitle ? `En: «${oneLine(c.postTitle, 80)}»` : "En una publicación");

/** One comment, one Telegram message. */
export function commentMessage(c: Announced): string {
  return [`💬 ${PLATFORM_LABEL[c.platform]} · ${c.author ?? "Alguien"}`, `“${oneLine(c.body, 600)}”`, "", where(c)].join("\n");
}

/** Many at once (a video took off, or the job was down): one summary instead of a burst of messages. */
export function digestMessage(list: Announced[]): string {
  const shown = list.slice(0, 8);
  return [`💬 ${list.length} comentarios nuevos`, "", ...shown.map((c) => `• ${PLATFORM_LABEL[c.platform]}${c.source === "ad" ? " (anuncio)" : ""} · ${c.author ?? "Alguien"}: “${oneLine(c.body, 110)}”`),
    ...(list.length > shown.length ? [`…y ${list.length - shown.length} más`] : [])].join("\n");
}
