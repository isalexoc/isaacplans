/** Telegram lines to Isaac (same bot and admin chat as Lead Guard and the AI credits alert). Never throws. */
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { log } from "./util";
import { toInlineKeyboard, type TelegramButton } from "@/lib/telegram/api";

const token = () => process.env.TELEGRAM_BOT_TOKEN;
const chat = () => process.env.TELEGRAM_ADMIN_CHAT_ID;

export async function telegram(text: string): Promise<void> {
  if (!token() || !chat()) { log("  (telegram not configured) " + text); return; }
  try {
    const r = await fetch(`https://api.telegram.org/bot${token()}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat(), text: text.slice(0, 4000), disable_web_page_preview: true }),
    });
    if (!r.ok) log(`  telegram sendMessage HTTP ${r.status}`);
  } catch (e) { log(`  telegram failed: ${(e as Error).message}`); }
}

/** A message with buttons, answering to `replyTo` (the video it is about). Returns its id, or null if it didn't go. */
export async function telegramCard(text: string, rows: TelegramButton[][], replyTo: number | null): Promise<number | null> {
  if (!token() || !chat()) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token()}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ chat_id: chat(), text: text.slice(0, 4000), disable_web_page_preview: true, reply_markup: { inline_keyboard: toInlineKeyboard(rows) },
        ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}) }),
    });
    const d = await r.json().catch(() => null);
    if (!d?.ok) { log(`  telegram card HTTP ${r.status} ${d?.description ?? ""}`); return null; }
    return d.result.message_id as number;
  } catch (e) { log(`  telegram card failed: ${(e as Error).message}`); return null; }
}

/** The phone-size copy: Isaac's last look before it goes out, and the file he shares in his WhatsApp Status. Returns the message id. */
export async function telegramVideo(path: string, caption: string): Promise<number | null> {
  if (!token() || !chat()) return null;
  try {
    if (statSync(path).size > 49 * 1024 * 1024) { await telegram(caption + "\n(El video es muy grande para Telegram.)"); return null; }
    const fd = new FormData();
    fd.append("chat_id", String(chat()));
    fd.append("caption", caption.slice(0, 1000));
    fd.append("supports_streaming", "true");
    fd.append("video", new Blob([readFileSync(path)], { type: "video/mp4" }), basename(path));
    const r = await fetch(`https://api.telegram.org/bot${token()}/sendVideo`, { method: "POST", body: fd, signal: AbortSignal.timeout(300000) });
    if (!r.ok) { log(`  telegram sendVideo HTTP ${r.status}`); await telegram(caption); return null; }
    return ((await r.json().catch(() => null))?.result?.message_id as number | undefined) ?? null;
  } catch (e) { log(`  telegram video failed: ${(e as Error).message}`); await telegram(caption); return null; }
}
