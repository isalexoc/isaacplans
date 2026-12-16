/**
 * Posts Isaac's answer, and hides or shows a comment. Only ever called from his own click on the inbox.
 * A lost connection is reported as "uncertain", never retried: the answer may be up already, and a second one would
 * look like a bot.
 */
import { decryptToken } from "@/lib/social-publishing/token-crypto";
import { refreshYouTubeToken } from "@/lib/social-publishing/oauth/youtube";
import { PLATFORM_LABEL, statusOf, type CommentPlatform } from "./core";
import type { Creds } from "./sources";

const GRAPH = "https://graph.facebook.com/v21.0";
const THREADS = "https://graph.threads.net/v1.0";
const YT = "https://www.googleapis.com/youtube/v3";

export type ActResult = { ok: true; id: string | null } | { ok: false; error: string; uncertain?: boolean };
type Call = { data: any; lost: boolean };

async function send(url: string, init: RequestInit): Promise<Call> {
  try {
    const r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(25_000), cache: "no-store", ...init });
    if (r.status === 204) return { data: {}, lost: false };
    return { data: await r.json().catch(() => (r.ok ? {} : { error: { message: `HTTP ${r.status}` } })), lost: false };
  } catch { return { data: null, lost: true }; }
}
const form = (token: string, p: Record<string, string>): RequestInit => ({ body: new URLSearchParams({ ...p, access_token: token }) });

async function youtubeToken(c: Creds): Promise<string> {
  if (c.refreshToken && (!c.expiresAt || Date.parse(c.expiresAt) < Date.now() + 5 * 60e3)) return (await refreshYouTubeToken(decryptToken(c.refreshToken))).accessToken;
  return decryptToken(c.accessToken);
}

/** Try each login until one is allowed. Only a refusal moves on to the next: anything else could have gone through. */
async function withLogins(platform: CommentPlatform, logins: Creds[], act: (c: Creds) => Promise<Call>, idOf: (d: any) => string | null): Promise<ActResult> {
  let refusal: ActResult = { ok: false, error: `${PLATFORM_LABEL[platform]} no está conectado.` };
  for (const c of logins) {
    let r: Call;
    try { r = await act(c); } catch (e) { refusal = { ok: false, error: `No se pudo entrar a ${PLATFORM_LABEL[platform]}: ${(e as Error).message}`.slice(0, 200) }; continue; }
    if (r.lost) return { ok: false, uncertain: true, error: `${PLATFORM_LABEL[platform]} no contestó a tiempo. Puede que sí haya funcionado: míralo allá antes de intentar otra vez.` };
    if (!r.data?.error) return { ok: true, id: idOf(r.data) };
    const s = statusOf(r.data.error);
    refusal = { ok: false, error: s.status === "no_permission" ? `Falta el permiso para hacerlo en ${PLATFORM_LABEL[platform]}.` : s.status === "reconnect" ? `La conexión de ${PLATFORM_LABEL[platform]} caducó: reconéctala.` : `${PLATFORM_LABEL[platform]} no lo aceptó: ${s.note}` };
    if (s.status === "error") return refusal;
  }
  return refusal;
}

export function postReply(platform: CommentPlatform, logins: Creds[], target: string, text: string): Promise<ActResult> {
  const id = (d: any) => (d?.id ? String(d.id) : null);
  return withLogins(platform, logins, async (c) => {
    if (platform === "facebook") return send(`${GRAPH}/${target}/comments`, form(decryptToken(c.accessToken), { message: text }));
    if (platform === "instagram") return send(`${GRAPH}/${target}/replies`, form(decryptToken(c.accessToken), { message: text }));
    if (platform === "threads") {
      const token = decryptToken(c.accessToken);
      // Two steps. Losing the first one is harmless: nothing is public until the second.
      const draft = await send(`${THREADS}/me/threads`, form(token, { media_type: "TEXT", text, reply_to_id: target }));
      if (draft.lost) return { data: { error: { message: "no contestó; no se publicó nada" } }, lost: false };
      return draft.data?.error ? draft : send(`${THREADS}/me/threads_publish`, form(token, { creation_id: String(draft.data.id) }));
    }
    return send(`${YT}/comments?part=snippet`, { headers: { Authorization: `Bearer ${await youtubeToken(c)}`, "Content-Type": "application/json" }, body: JSON.stringify({ snippet: { parentId: target, textOriginal: text } }) });
  }, id);
}

/** Hidden for everyone but its author (and their friends, on Facebook). Can be undone on every platform. */
export function setHidden(platform: CommentPlatform, logins: Creds[], target: string, hidden: boolean): Promise<ActResult> {
  return withLogins(platform, logins, async (c) => {
    if (platform === "facebook") return send(`${GRAPH}/${target}`, form(decryptToken(c.accessToken), { is_hidden: String(hidden) }));
    if (platform === "instagram") return send(`${GRAPH}/${target}`, form(decryptToken(c.accessToken), { hide: String(hidden) }));
    if (platform === "threads") return send(`${THREADS}/${target}/manage_reply`, form(decryptToken(c.accessToken), { hide: String(hidden) }));
    // "Held for review" instead of "rejected": YouTube doesn't let a rejected comment come back.
    const q = new URLSearchParams({ id: target, moderationStatus: hidden ? "heldForReview" : "published" });
    return send(`${YT}/comments/setModerationStatus?${q}`, { headers: { Authorization: `Bearer ${await youtubeToken(c)}` } });
  }, () => null);
}
