/**
 * Under each finished episode Isaac gets a card on Telegram: the caption for his WhatsApp Status with a copy button,
 * "Ya lo subí" and "No publicar" (lib/historias/share-card.ts; the website handles the taps). Best effort: a Telegram
 * or database hiccup never stops a production.
 */
import { AGENT_LINE } from "./config";
import { askOnce } from "./claude";
import { telegramCard } from "./notify";
import type { Plan } from "./planner";
import { COMPLIANCE_RULES, complianceProblems } from "./rules";
import type { EpisodeRecord } from "./state";
import { log } from "./util";
import { COPY_MAX, reminderDue, shareCard, type ShareState } from "@/lib/historias/share-card";
import { episodeByNumber, listEpisodes, setEpisodeShare, type EpisodeRow } from "@/lib/historias/store";

/** What the writer is asked for; the licensed-agent line is added after it. */
export const WHATSAPP_MAX = 180;
export const WHATSAPP_BRIEF = `whatsapp_text ≤ ${WHATSAPP_MAX} characters = what Isaac writes over this video in his own WhatsApp Status, seen only by people who already have his number (clients, friends, family): first person, warm, like a person and not like an ad, about the story or the question it leaves, ending with an invitation to answer him right there; at most two emojis; no hashtags, links, phone numbers or product claims`;

/** "Isaac Orraiz, agente de seguros de vida con licencia · NPN …", without the rest of the long footer. */
export const SIGNATURE = AGENT_LINE.split(" · ").filter((p) => !/^Isaac Plans/i.test(p)).map((p) => p.replace(/\. Solo para.*$/, "")).filter((p) => /^Isaac|^NPN/.test(p)).join(" · ");

export function whatsappProblems(t: string): string[] {
  const n = [...t].length;
  return [...(n < 20 ? ["whatsapp_text is empty"] : []), ...(n > WHATSAPP_MAX ? [`whatsapp_text over ${WHATSAPP_MAX} characters`] : []), ...(/#\p{L}|https?:|www\.|\(\d{3}\)/u.test(t) ? ["whatsapp_text: no hashtags, links or phone numbers"] : []), ...complianceProblems("captions.whatsapp_text", t)];
}

/** The text ready to paste. Episodes planned before this existed get theirs written now. */
export async function whatsappCaption(plan: Plan): Promise<string> {
  let t = plan.captions.whatsapp_text?.trim() ?? "";
  if (!t || whatsappProblems(t).length) {
    const ask = (extra: string) => askOnce<{ whatsapp_text: string }>(`You write in Spanish for Isaac Orraiz, a licensed life insurance agent who shares short fictional family stories. ${COMPLIANCE_RULES}`,
      { type: "object", additionalProperties: false, required: ["whatsapp_text"], properties: { whatsapp_text: { type: "string" } } },
      `Story: «${plan.title}». ${plan.captions.story}\nLine it opens on: «${plan.captions.hook_quote}»\nWrite ${WHATSAPP_BRIEF}.${extra}`, "low");
    t = (await ask("")).data.whatsapp_text.trim();
    const bad = whatsappProblems(t);
    if (bad.length) t = (await ask(` Avoid: ${bad.join("; ")}.`)).data.whatsapp_text.trim();
    if (whatsappProblems(t).length) t = `${plan.captions.share_line.trim()} ¿A quién te recuerda? Respóndeme por aquí 👇`;
  }
  const full = `${t}\n\n${SIGNATURE}`;
  return full.length <= COPY_MAX ? full : t.slice(0, COPY_MAX);
}

const stateOf = (e: EpisodeRow): ShareState => ({ ...e, results: e.results as ShareState["results"] });

export async function sendShareCard(rec: EpisodeRecord, plan: Plan, videoMessageId: number | null): Promise<void> {
  try {
    const whatsappText = await whatsappCaption(plan);
    const e = await episodeByNumber(rec.number);
    if (!e) throw new Error("the dashboard doesn't have the episode yet");
    await setEpisodeShare(e.id, { whatsappText, telegramVideoId: videoMessageId });
    const card = shareCard(stateOf({ ...e, whatsappText }));
    if ((await telegramCard(card.text, card.rows, videoMessageId)) !== null) await setEpisodeShare(e.id, { sharedCardAt: new Date(), reminders: 0, lastReminderAt: null });
  } catch (e) { log(`  (WhatsApp card failed: ${(e as Error).message.slice(0, 160)})`); }
}

/** Runs with every publishing slot (noon and 9 PM): nudges about the episodes he hasn't shared yet, three times at most. */
export async function remindShares(): Promise<void> {
  try {
    for (const e of (await listEpisodes(12)).filter((x) => reminderDue(x)).reverse()) {
      const card = shareCard(stateOf(e), { reminder: true });
      if ((await telegramCard(card.text, card.rows, e.telegramVideoId)) === null) continue;
      await setEpisodeShare(e.id, { reminders: e.reminders + 1, lastReminderAt: new Date() });
      log(`Ep${String(e.number).padStart(2, "0")}: WhatsApp reminder ${e.reminders + 1}`);
    }
  } catch (e) { log(`  (WhatsApp reminders failed: ${(e as Error).message.slice(0, 160)})`); }
}

/** Episodes Isaac stopped from Telegram. Throws when it can't be known: then nothing is published on that run. */
export async function stoppedEpisodes(): Promise<Set<number>> {
  return new Set((await listEpisodes(60)).filter((e) => e.stoppedAt).map((e) => e.number));
}
