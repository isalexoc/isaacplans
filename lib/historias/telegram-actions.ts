/**
 * Isaac tapped a button on an episode's Telegram card. The webhook already checked that it was him
 * (TELEGRAM_ADMIN_CHAT_ID). Each tap sets a state, never toggles it, so tapping an old copy of the card is harmless.
 */
import { episodeByNumber, setEpisodeShare } from "./store";
import { parseShareCallback, shareCard, tagOf, type ShareState } from "./share-card";
import type { TelegramButton } from "@/lib/telegram/api";

export async function handleHistoriasCallback(data: string): Promise<{ toast: string; editText?: string; rows?: TelegramButton[][] }> {
  const p = parseShareCallback(data);
  const e = p ? await episodeByNumber(p.number) : null;
  if (!p || !e) return { toast: "No encuentro ese episodio" };
  const now = new Date();
  let toast: string;
  if (p.action === "wa") { if (!e.whatsappAt) await setEpisodeShare(e.id, { whatsappAt: now }); toast = "✅ Anotado. No te lo recuerdo más."; }
  else if (e.status === "published") toast = "Ya se publicó en todas las redes: si quieres quitarlo, bórralo en cada una.";
  else if (p.action === "stop") { if (!e.stoppedAt) await setEpisodeShare(e.id, { stoppedAt: now }); toast = `⛔ ${tagOf(e.number)} detenido`; }
  else { await setEpisodeShare(e.id, { stoppedAt: null }); toast = `▶️ ${tagOf(e.number)} sale a su hora`; }
  const card = shareCard((await episodeByNumber(p.number)) as ShareState);
  return { toast, editText: card.text, rows: card.rows };
}
