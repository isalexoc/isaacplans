/**
 * Meta → Neon: each billable campaign's daily spend, for the ad account's days.
 *
 * Runs when the page is opened (if the stored numbers are over 10 minutes old) and once a day from
 * the reconcile cron, so the history fills in even when nobody looks. Each run re-reads the last
 * 35 days (Meta corrects recent spend) and the whole billable range the first time.
 *
 * Never throws: the outcome is recorded in `ad_spend_sync` and shown on the page, which keeps
 * showing the last numbers it had.
 *
 * Server-only.
 */

import "server-only";
import { DEFAULT_TIME_ZONE, needsFirstRead, syncWindow, todayIn } from "./core";
import { fetchDailySpend, getAdAccount, metaAdsConfig } from "./meta";
import { getSyncState, listTrackedCampaigns, replaceSpendWindow, saveSyncState, setSyncedThrough } from "./store";

/** Numbers younger than this are fresh enough for a page view. */
export const SYNC_FRESH_MS = 10 * 60_000;
/** Never two syncs this close together (a reload loop, two tabs, a double tap). */
export const SYNC_MIN_GAP_MS = 15_000;

export type SyncOutcome =
  | { status: "synced"; campaigns: number }
  | { status: "fresh" | "busy" | "no_campaigns" }
  | { status: "error"; error: string };

export async function syncAdSpend(account: string, opts: { force?: boolean } = {}): Promise<SyncOutcome> {
  try {
    const [state, campaigns] = await Promise.all([getSyncState(account), listTrackedCampaigns(account)]);
    if (!campaigns.length) return { status: "no_campaigns" };
    const now = Date.now();
    // Fresh numbers are reused, unless a campaign was never read (just added, or its first day moved).
    const firstRead = needsFirstRead(campaigns, todayIn(state.timezone ?? DEFAULT_TIME_ZONE));
    if (!opts.force && !firstRead && state.lastSuccessAt && now - state.lastSuccessAt.getTime() < SYNC_FRESH_MS) {
      return { status: "fresh" };
    }
    if (state.lastAttemptAt && now - state.lastAttemptAt.getTime() < SYNC_MIN_GAP_MS) return { status: "busy" };

    await saveSyncState(account, { lastAttemptAt: new Date() });
    if (!metaAdsConfig().token) {
      const error = "Falta META_ADS_READ_TOKEN (el token de Meta para leer los gastos).";
      await saveSyncState(account, { lastError: error });
      return { status: "error", error };
    }

    const adAccount = await getAdAccount();
    if (!adAccount.ok) {
      await saveSyncState(account, { lastError: adAccount.error });
      return { status: "error", error: adAccount.error };
    }
    const { id, name, timezone, currency } = adAccount.data;
    const today = todayIn(timezone);

    const errors: string[] = [];
    for (const campaign of campaigns) {
      const window = syncWindow(campaign, today);
      if (!window) continue;
      const spend = await fetchDailySpend(campaign.metaCampaignId, window.since, window.until);
      if (!spend.ok) {
        errors.push(`${campaign.name}: ${spend.error}`);
        continue;
      }
      await replaceSpendWindow(account, campaign.metaCampaignId, window.since, window.until, spend.data, currency);
      await setSyncedThrough(campaign.id, window.until, campaign.billableFrom);
    }

    if (errors.length) {
      const error = errors.join(" · ").slice(0, 1000);
      await saveSyncState(account, { adAccountId: id, adAccountName: name, timezone, currency, lastError: error });
      return { status: "error", error };
    }
    await saveSyncState(account, {
      adAccountId: id,
      adAccountName: name,
      timezone,
      currency,
      lastSuccessAt: new Date(),
      lastError: null,
    });
    return { status: "synced", campaigns: campaigns.length };
  } catch (error) {
    console.error(`[ad-spend] sync ${account} failed:`, error);
    const message = "No se pudo guardar lo que respondió Meta.";
    try {
      await saveSyncState(account, { lastError: message });
    } catch {
      /* the database itself is the problem: nothing more to record */
    }
    return { status: "error", error: message };
  }
}
