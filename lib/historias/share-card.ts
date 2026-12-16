/**
 * The card Isaac gets on Telegram right under each finished episode: the caption for his WhatsApp Status (WhatsApp has
 * no official way to post a Status from a program, so he shares it himself), "Ya lo subí", and "No publicar", because
 * that early message is his last look before the episode goes out.
 *
 * Pure: the engine on his PC sends it and the website redraws it after a tap, and both must look the same.
 */
import type { TelegramButton } from "@/lib/telegram/api";

/** WhatsApp cuts a Status video here. */
export const STATUS_MAX_SECONDS = 90;
/** Telegram's copy button holds 256 characters. */
export const COPY_MAX = 256;
export const MAX_REMINDERS = 3;
const REMIND_AFTER_MS = 6 * 36e5;
const STOP_REMINDING_AFTER_MS = 4 * 864e5;

export type ShareState = {
  number: number; title: string; status: string; whatsappText: string | null; whatsappAt: Date | null; stoppedAt: Date | null;
  durationMs: number | null; results: Record<string, { status?: string }> | null;
};
export const tagOf = (n: number) => `Ep${String(n).padStart(2, "0")}`;

/** What a tap does: "his:<action>:<episode number>". */
export type ShareAction = "wa" | "stop" | "go";
export function parseShareCallback(data: string): { action: ShareAction; number: number } | null {
  const m = /^his:(wa|stop|go):(\d{1,5})$/.exec(data);
  return m ? { action: m[1] as ShareAction, number: Number(m[2]) } : null;
}

export function shareCard(e: ShareState, opts: { reminder?: boolean } = {}): { text: string; rows: TelegramButton[][] } {
  const name = `${tagOf(e.number)} «${e.title}»`, allOut = e.status === "published", someOut = Object.values(e.results ?? {}).some((r) => r?.status === "published");
  const long = e.durationMs !== null && e.durationMs > STATUS_MAX_SECONDS * 1000;
  const lines = e.whatsappAt
    ? [`📲 ${name}`, "", "✅ Ya está en tu estado de WhatsApp."]
    : [opts.reminder ? `⏰ Te falta subir ${name} a tu estado de WhatsApp.` : `📲 ${name} para tu estado de WhatsApp`, "",
      `${opts.reminder ? "Abre el video de arriba" : "Abre el video"} → Compartir → WhatsApp → Mi estado. Luego pega este texto:`, "", e.whatsappText ?? "",
      ...(long ? ["", `⚠️ Dura ${Math.round(e.durationMs! / 1000)} segundos y WhatsApp corta los estados a los ${STATUS_MAX_SECONDS}.`] : [])];
  if (e.stoppedAt && !allOut) lines.push("", someOut ? "⛔ Detenido: no sale en las redes que faltan. Lo que ya se publicó sigue ahí." : "⛔ Detenido: no se publica en ninguna red.", "Dile a Claude qué cambiar, o presiona «Sí, publicar».");
  const rows: TelegramButton[][] = [];
  if (!e.whatsappAt) rows.push([...(e.whatsappText ? [{ text: "📋 Copiar texto", copyText: e.whatsappText }] : []), { text: "✅ Ya lo subí", callbackData: `his:wa:${e.number}` }]);
  if (!allOut) rows.push([e.stoppedAt ? { text: "▶️ Sí, publicar", callbackData: `his:go:${e.number}` } : { text: "⛔ No publicar", callbackData: `his:stop:${e.number}` }]);
  return { text: lines.join("\n"), rows };
}

/** Time to nudge him? Never right after the video arrived, never for ever, and not about an episode he stopped. */
export function reminderDue(e: { whatsappText: string | null; whatsappAt: Date | null; stoppedAt: Date | null; sharedCardAt: Date | null; reminders: number; lastReminderAt: Date | null }, now = new Date()): boolean {
  if (!e.sharedCardAt || !e.whatsappText || e.whatsappAt || e.stoppedAt || e.reminders >= MAX_REMINDERS) return false;
  if (now.getTime() - e.sharedCardAt.getTime() > STOP_REMINDING_AFTER_MS) return false;
  return now.getTime() - (e.lastReminderAt ?? e.sharedCardAt).getTime() >= REMIND_AFTER_MS;
}
