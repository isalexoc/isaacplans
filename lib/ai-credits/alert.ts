/**
 * The daily nudge: if any AI tool is low on credit, out of credit or failing its check, Isaac gets one
 * Telegram line (TELEGRAM_ADMIN_CHAT_ID, like Lead Guard). Nothing is sent when everything is fine.
 * Server-only.
 */
import "server-only";
import { sendTelegramMessage } from "@/lib/telegram/api";
import { getTelegramLeadsConfig } from "@/lib/telegram/config";
import { resolveAdminChatId } from "@/lib/telegram/notify";
import { checkAll, type CreditReport } from "./providers";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "https://www.isaacplans.com";
const LABEL = { empty: "SIN CRÉDITOS", low: "recarga pronto", error: "no se pudo revisar" } as const;

export function alertText(reports: CreditReport[]): string | null {
  const bad = reports.filter((r): r is CreditReport & { status: keyof typeof LABEL } => r.status in LABEL);
  if (!bad.length) return null;
  const order = { empty: 0, low: 1, error: 2 };
  const lines = bad.sort((a, b) => order[a.status] - order[b.status])
    .map((r) => `• ${r.name}: ${LABEL[r.status]}${r.status === "error" ? "" : ` (${r.headline})`}${r.topUpUrl ? `\n  Recargar: ${r.topUpUrl}` : ""}`);
  return [`⚠️ Créditos de IA: ${bad.length === 1 ? "1 herramienta necesita" : `${bad.length} herramientas necesitan`} atención`, ...lines, "", `Ver todo: ${SITE_URL}/es/admin/ai-credits`].join("\n");
}

/** Runs every check and sends the Telegram line if needed. Returns what was found and whether a message went out. */
export async function runCreditsAlert(): Promise<{ sent: boolean; text: string | null; reports: CreditReport[] }> {
  const reports = await checkAll();
  const text = alertText(reports);
  if (!text) return { sent: false, text, reports };
  const config = getTelegramLeadsConfig();
  if (!config.botToken) return { sent: false, text, reports };
  const chatId = await resolveAdminChatId(config);
  if (!chatId) return { sent: false, text, reports };
  return { sent: await sendTelegramMessage(chatId, text, config), text, reports };
}
