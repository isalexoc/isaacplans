/**
 * Sends the ad-spend notices (words in ./notice-text.ts). Best-effort: a notice that can't go out
 * never undoes the payment or decision it reports. Call inside `after()`.
 *
 * - To Isaac: a Telegram line (TELEGRAM_ADMIN_CHAT_ID, as Lead Guard does); if Telegram can't send,
 *   the same text by email to the site inbox (EMAIL_USER_INFO).
 * - To the advertiser: an email to his Clerk address (the account's advertiserUserEnv).
 *
 * Server-only.
 */

import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { sendStaffNotice } from "@/lib/email/notifications";
import { sendTelegramMessage } from "@/lib/telegram/api";
import { getTelegramLeadsConfig } from "@/lib/telegram/config";
import { resolveAdminChatId } from "@/lib/telegram/notify";
import type { AdSpendAccount } from "./accounts";
import { advertiserNotice, noticeEmail, paymentReportedTelegram, type AdvertiserEvent } from "./notice-text";
import type { LedgerEntry } from "./core";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "https://www.isaacplans.com";
const SEND_TIMEOUT_MS = 8_000;
const FROM_NAME = "Avisos de anuncios";

const pageUrl = (account: AdSpendAccount) => `${SITE_URL}${account.pagePath}`;

async function telegramToIsaac(text: string): Promise<boolean> {
  const config = getTelegramLeadsConfig();
  if (!config.botToken) return false;
  const chatId = await resolveAdminChatId(config);
  if (!chatId) return false;
  return Promise.race([
    sendTelegramMessage(chatId, text, config),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), SEND_TIMEOUT_MS)),
  ]);
}

/** A payment is waiting for Isaac. */
export async function notifyPaymentReported(
  account: AdSpendAccount,
  entry: LedgerEntry,
  balance: { balanceCents: number; balanceIfConfirmedCents: number }
): Promise<void> {
  try {
    const text = paymentReportedTelegram({ advertiserName: account.advertiserName, entry, ...balance, url: pageUrl(account) });
    if (await telegramToIsaac(text)) return;
    const inbox = process.env.EMAIL_USER_INFO?.trim();
    if (!inbox) {
      console.warn("[ad-spend] payment notice skipped: no Telegram and no EMAIL_USER_INFO");
      return;
    }
    const lines = text.split("\n").filter((l) => !l.startsWith("Para confirmarlo:"));
    const email = noticeEmail(`${account.advertiserName} reportó un pago de anuncios`, lines, pageUrl(account));
    await sendStaffNotice({ to: inbox, fromName: FROM_NAME, ...email });
  } catch (error) {
    console.error("[ad-spend] payment notice failed:", error);
  }
}

/** What Isaac did, to the advertiser, with the new balance. */
export async function notifyAdvertiser(account: AdSpendAccount, event: AdvertiserEvent, balanceCents: number): Promise<void> {
  try {
    const userId = process.env[account.advertiserUserEnv]?.trim();
    if (!userId) {
      console.warn(`[ad-spend] advertiser notice skipped: ${account.advertiserUserEnv} not set`);
      return;
    }
    const clerk = await clerkClient();
    const user = await clerk.users.getUser(userId);
    const to = user.primaryEmailAddress?.emailAddress ?? user.emailAddresses?.[0]?.emailAddress;
    if (!to) return;
    const { subject, lines } = advertiserNotice(event, balanceCents);
    await sendStaffNotice({ to, fromName: FROM_NAME, ...noticeEmail(subject, lines, pageUrl(account)) });
  } catch (error) {
    console.error("[ad-spend] advertiser notice failed:", error);
  }
}
