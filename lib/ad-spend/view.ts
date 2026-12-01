/**
 * Everything the "Gastos de anuncios" page shows, from what is stored (no Meta call here: the
 * page asks for a sync separately, so it never waits on Meta to show the last known numbers).
 *
 * Server-only.
 */

import "server-only";
import {
  DEFAULT_TIME_ZONE,
  ledgerLines,
  needsFirstRead,
  monthOf,
  monthlyStatements,
  summarize,
  todayIn,
} from "./core";
import type { AdSpendAccount } from "./accounts";
import { metaAdsConfig } from "./meta";
import { getSyncState, listEntries, listSpendDays, listTrackedCampaigns } from "./store";
import { SYNC_FRESH_MS } from "./sync";
import type { AdSpendView } from "./view-types";

export async function loadAdSpendView(
  account: AdSpendAccount,
  viewer: { userId: string; isAdmin: boolean },
  requestedMonth?: string | null
): Promise<AdSpendView> {
  const [campaigns, days, entries, state] = await Promise.all([
    listTrackedCampaigns(account.key),
    listSpendDays(account.key),
    listEntries(account.key),
    getSyncState(account.key),
  ]);
  const timezone = state.timezone ?? DEFAULT_TIME_ZONE;
  const today = todayIn(timezone);
  const month = requestedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : monthOf(today);

  const lastError = state.lastError
    ? viewer.isAdmin
      ? state.lastError
      : "No se pudo actualizar desde Meta. Se muestran los últimos datos guardados."
    : null;

  return {
    account: account.key,
    advertiserName: account.advertiserName,
    homePath: account.homePath,
    today,
    summary: summarize(days, entries, campaigns, today),
    statements: monthlyStatements(days, entries, campaigns, today),
    month,
    lines: ledgerLines(days, entries, campaigns).filter((line) => monthOf(line.date) === month),
    campaigns,
    pending: entries.filter((e) => e.kind === "payment" && e.status === "pending"),
    sync: {
      lastSuccessAt: state.lastSuccessAt?.toISOString() ?? null,
      lastError,
      stale:
        campaigns.length > 0 &&
        (!state.lastSuccessAt || Date.now() - state.lastSuccessAt.getTime() > SYNC_FRESH_MS || needsFirstRead(campaigns, today)),
      configured: Boolean(metaAdsConfig().token),
      adAccountName: viewer.isAdmin ? state.adAccountName : null,
      timezone,
    },
    viewer,
  };
}

/** The balance alone, for the advertiser's dashboard (stored numbers only). Null when not set up. */
export async function loadAdSpendBalance(account: AdSpendAccount): Promise<{ balanceCents: number; pendingCount: number } | null> {
  try {
    const [campaigns, days, entries, state] = await Promise.all([
      listTrackedCampaigns(account.key),
      listSpendDays(account.key),
      listEntries(account.key),
      getSyncState(account.key),
    ]);
    if (!campaigns.length && !entries.length) return null;
    const s = summarize(days, entries, campaigns, todayIn(state.timezone ?? DEFAULT_TIME_ZONE));
    return { balanceCents: s.balanceCents, pendingCount: s.pendingCount };
  } catch {
    // Not migrated yet, or the database is down: the dashboard just shows no balance.
    return null;
  }
}
