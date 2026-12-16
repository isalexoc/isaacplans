"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { auth } from "@clerk/nextjs/server";
import { getIsAdmin } from "@/lib/auth/admin";
import { agentCrmAddContactTags, agentCrmContactUrl, agentCrmEnsureContact, agentCrmGetBaseCredentials } from "@/lib/agent-crm-contacts";
import { createContactNote } from "@/lib/agent-crm-call-summary";
import { PLATFORM_LABEL, type CommentPlatform } from "@/lib/social-comments/core";
import { draftReply, type Draft } from "@/lib/social-comments/draft";
import { postReply, setHidden } from "@/lib/social-comments/reply";
import { businessOf, replyProblem, replyTarget } from "@/lib/social-comments/reply-rules";
import { checkComments, COMMENTS_TAG } from "@/lib/social-comments/run";
import {
  answerExamples, claimReply, getComment, loadSnapshot, recordContact, recordHidden, recordReply, releaseReply, setCommentStatus, type CommentRow, type CommentStatus,
} from "@/lib/social-comments/store";

const PAGE = "/[locale]/admin/comentarios";
const isAdmin = async () => !!(await auth()).userId && (await getIsAdmin());

export type Result = { ok: true; message?: string; url?: string } | { ok: false; error: string };
const NO: { ok: false; error: string } = { ok: false, error: "Tu sesión caducó. Recarga la página." };

/** The comment, only for the admin and only when it is somebody else's. */
async function commentFor(id: unknown): Promise<CommentRow | { ok: false; error: string }> {
  if (!(await isAdmin())) return NO;
  const c = typeof id === "string" && id.length < 200 ? await getComment(id) : null;
  return c && !c.ours ? c : { ok: false, error: "Ese comentario ya no está en la bandeja." };
}

/** "Ya respondí", "Ignorar" and "Volver a pendientes". */
export async function changeStatus(formData: FormData): Promise<void> {
  if (!(await isAdmin())) return;
  const id = String(formData.get("id") ?? ""), status = String(formData.get("status") ?? "");
  if (!id || !["new", "answered", "ignored"].includes(status)) return;
  await setCommentStatus(id, status as CommentStatus);
  revalidatePath(PAGE, "page");
}

/** Ask every platform right now instead of waiting for the 15-minute job. */
export async function checkNow(): Promise<void> {
  if (!(await isAdmin())) return;
  await checkComments({ fresh: true }).catch((e) => console.error("[social-comments] check now:", (e as Error).message));
  revalidatePath(PAGE, "page");
}

/** A draft for the text box. Posts nothing. */
export async function suggestReply(id: string): Promise<{ ok: true; draft: Draft } | { ok: false; error: string }> {
  const c = await commentFor(id);
  if ("ok" in c) return c;
  const [examples, parent] = await Promise.all([answerExamples(), c.parentKey ? getComment(c.parentKey) : null]);
  return draftReply({ platform: c.platform as CommentPlatform, author: c.author, body: c.body, business: businessOf(c), postTitle: c.postTitle, adName: c.adName, answeringTo: parent?.body ?? null, examples });
}

/** Isaac's own click on "Publicar": the only way an answer goes out. */
export async function publishReply(id: string, text: string): Promise<Result> {
  const c = await commentFor(id);
  if ("ok" in c) return c;
  const platform = c.platform as CommentPlatform, target = replyTarget(c, String(text ?? ""));
  const problem = replyProblem(platform, target.text);
  if (problem) return { ok: false, error: problem };
  if (c.hidden) return { ok: false, error: "Está oculto: muéstralo otra vez antes de responder." };
  if (!(await claimReply(c.id, target.text))) return { ok: false, error: "Ya se envió una respuesta a este comentario desde aquí." };

  const r = await postReply(platform, (await loadSnapshot()).creds[platform], target.id, target.text);
  if (!r.ok) {
    // Uncertain: keep the turn taken, so a second try needs him to look at the platform first.
    if (!r.uncertain) await releaseReply(c.id);
    revalidatePath(PAGE, "page");
    return { ok: false, error: r.error };
  }
  await recordReply(c, r.id, target.text);
  revalidateTag(COMMENTS_TAG);
  revalidatePath(PAGE, "page");
  return { ok: true, message: `Respuesta publicada en ${PLATFORM_LABEL[platform]}.` };
}

export async function hideComment(id: string, hidden: boolean): Promise<Result> {
  const c = await commentFor(id);
  if ("ok" in c) return c;
  const platform = c.platform as CommentPlatform;
  const r = await setHidden(platform, (await loadSnapshot()).creds[platform], c.externalId, hidden === true);
  if (!r.ok) return { ok: false, error: r.error };
  await recordHidden(c.id, hidden === true);
  revalidatePath(PAGE, "page");
  return { ok: true, message: hidden ? "Oculto para el público." : "Visible otra vez." };
}

/**
 * A commenter becomes a CRM contact: found by phone when there is one (never a second contact for the same number),
 * created otherwise. One neutral tag, so no campaign workflow starts on its own, and a note with what they wrote.
 */
export async function sendToCrm(id: string, input: { name: string; phone: string }): Promise<Result> {
  const c = await commentFor(id);
  if ("ok" in c) return c;
  const name = String(input?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 100), digits = String(input?.phone ?? "").replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (!name) return { ok: false, error: "Escribe el nombre." };
  if (digits && ten.length !== 10) return { ok: false, error: "El teléfono debe tener 10 dígitos (o déjalo vacío)." };
  const creds = agentCrmGetBaseCredentials();
  if (!creds) return { ok: false, error: "El CRM no está configurado." };
  if (c.contactId) return { ok: true, message: "Ya estaba en tu CRM.", url: agentCrmContactUrl(creds.locationId, c.contactId) };

  const network = PLATFORM_LABEL[c.platform as CommentPlatform], [firstName, ...rest] = name.split(" ");
  const contactId = await agentCrmEnsureContact({ firstName, lastName: rest.join(" "), phone: digits ? `+1${ten}` : undefined, source: `comentario_${c.platform}` }, creds.locationId, creds.token, "[social-comments]");
  if (!contactId) return { ok: false, error: "El CRM no aceptó el contacto. Intenta otra vez o créalo allá." };
  await recordContact(c.id, contactId);
  const tags = ["social_comment", ...(businessOf(c) === "legal_shield" ? ["social_comment_legal_shield"] : [])];
  const body = [`💬 Comentó en ${network}${c.author ? ` como ${c.author}` : ""}:`, `"${c.body.slice(0, 1500)}"`, "", c.source === "ad" ? `📣 Anuncio: ${c.adName ?? ""}${c.campaign ? ` (${c.campaign})` : ""}` : `Publicación: ${c.postTitle ?? "sin título"}`, ...(c.replyText ? ["", `Le respondiste: "${c.replyText}"`] : []), ...(c.permalink ? ["", c.permalink] : [])].join("\n");
  const [tagged, note] = await Promise.all([agentCrmAddContactTags(contactId, tags, creds.token, "[social-comments]"), createContactNote({ contactId, token: creds.token, title: `Comentario en ${network}`, body }).catch(() => null)]);
  revalidatePath(PAGE, "page");
  return { ok: true, message: tagged && note ? "Listo: está en tu CRM con una nota." : "Está en tu CRM, pero no se guardó la etiqueta o la nota.", url: agentCrmContactUrl(creds.locationId, contactId) };
}
