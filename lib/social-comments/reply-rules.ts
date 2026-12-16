/**
 * Answering a comment: how long each platform lets it be, whose business it is about, and wording to look at twice.
 * Pure and safe for the browser: the reply box shows the same warnings while Isaac types.
 */
import { LS_PHONE_DISPLAY } from "@/lib/legal-shield/constants";
import type { CommentPlatform } from "./core";

export const REPLY_MAX: Record<CommentPlatform, number> = { instagram: 300, threads: 500, facebook: 2000, youtube: 2000 };

/** Isaac's page also runs his father's LegalShield ads: those people want Ysmael, not life insurance. */
export type Business = "insurance" | "legal_shield";
export const businessOf = (c: { campaign: string | null; adName: string | null; postTitle: string | null }): Business => (/legal\s*shield/i.test(`${c.campaign ?? ""} ${c.adName ?? ""} ${c.postTitle ?? ""}`) ? "legal_shield" : "insurance");
export const WHATSAPP: Record<Business, string> = { insurance: "(540) 681-3507", legal_shield: LS_PHONE_DISPLAY };

/** A reply under an ad is advertising too. These don't block anything: Isaac decides. */
const CHECKS: { re: RegExp; why: string }[] = [
  { re: /garantiz|garantía|guarantee/i, why: "suena a garantía" },
  { re: /\binver(sión|sion|tir|tiendo)\b|\binvierte|\binvestment|plan de ahorro|savings plan/i, why: "llama al seguro inversión o ahorro" },
  { re: /sin riesgo|no pierde|nunca pierde|risk[- ]free/i, why: "promete que no hay riesgo" },
  { re: /libre de impuestos|sin impuestos|tax[- ]free/i, why: "habla de impuestos" },
  { re: /\d+([.,]\d+)?\s?(%|por ciento|percent)/i, why: "da una tasa o un porcentaje" },
  { re: /\$\s?\d|\d+\s?(dólares|dolares|dollars)/i, why: "da un precio en público" },
  { re: /(aprobad[oa]|aprobación) (segur|inmediat)|califica segur|sin importar (tu|su) salud|guaranteed approval/i, why: "promete que lo van a aprobar" },
  { re: /(ganar|ganamos|gane) (el|su|tu) caso|win your case/i, why: "promete un resultado legal" },
  { re: /(mándame|mandame|envíame|enviame|mándeme|mandeme|envíeme|envieme|escríbe(me)? aquí|déjame|dejame|déjeme|dejeme|pon(ga)?|comparte|comparta)\b[^.!?]{0,40}\b(teléfono|telefono|número|numero|seguro social|fecha de nacimiento|dirección|direccion|email|correo)/i, why: "le pide datos personales en público" },
];
export const replyWarnings = (text: string): string[] => CHECKS.filter((c) => c.re.test(text)).map((c) => c.why);

/** What can't be posted at all. Null = fine. */
export function replyProblem(platform: CommentPlatform, text: string): string | null {
  const t = text.trim(), max = REPLY_MAX[platform];
  if (!t) return "Escribe la respuesta primero.";
  if ([...t].length > max) return `Es muy larga: el máximo son ${max} caracteres.`;
  if (platform === "instagram" && (t.match(/https?:\/\//g) ?? []).length > 1) return "Instagram solo permite un enlace por comentario.";
  if (platform === "instagram" && (t.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > 4) return "Instagram solo permite 4 hashtags por comentario.";
  return null;
}

/**
 * Where the reply goes. Instagram and YouTube only take replies to the first comment of a thread, so an answer to
 * somebody's reply goes there too, naming the person it is for.
 */
export function replyTarget(c: { platform: string; externalId: string; parentKey: string | null; author: string | null }, text: string): { id: string; text: string } {
  const t = text.trim();
  if ((c.platform !== "instagram" && c.platform !== "youtube") || !c.parentKey) return { id: c.externalId, text: t };
  const id = c.platform === "youtube" ? c.externalId.split(".")[0] : c.parentKey.slice("instagram:".length);
  const tag = c.author ? `@${c.author.replace(/^@/, "")}` : "";
  return { id, text: tag && !t.toLowerCase().includes(tag.toLowerCase()) ? `${tag} ${t}` : t };
}
