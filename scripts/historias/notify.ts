/** Telegram lines to Isaac (same bot and admin chat as Lead Guard and the AI credits alert). Never throws. */
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { log } from "./util";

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

/** The phone-size copy, so Isaac can forward it to his WhatsApp Status in two taps. */
export async function telegramVideo(path: string, caption: string): Promise<void> {
  if (!token() || !chat()) return;
  try {
    if (statSync(path).size > 49 * 1024 * 1024) { await telegram(caption + "\n(El video es muy grande para Telegram.)"); return; }
    const fd = new FormData();
    fd.append("chat_id", String(chat()));
    fd.append("caption", caption.slice(0, 1000));
    fd.append("supports_streaming", "true");
    fd.append("video", new Blob([readFileSync(path)], { type: "video/mp4" }), basename(path));
    const r = await fetch(`https://api.telegram.org/bot${token()}/sendVideo`, { method: "POST", body: fd, signal: AbortSignal.timeout(300000) });
    if (!r.ok) { log(`  telegram sendVideo HTTP ${r.status}`); await telegram(caption); }
  } catch (e) { log(`  telegram video failed: ${(e as Error).message}`); await telegram(caption); }
}
