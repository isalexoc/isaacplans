/**
 * What the "Gastos de anuncios" page receives from `GET /api/ad-spend/<account>`. Pure types,
 * shared by the route and the browser.
 */

import type { AdSpendSummary, LedgerEntry, LedgerLine, MonthStatement, TrackedCampaign } from "./core";

export type AdSpendSyncView = {
  lastSuccessAt: string | null;
  /** The last problem with Meta (detailed for Isaac, a plain sentence for the advertiser). */
  lastError: string | null;
  /** Older than the page's freshness window: the page asks for a sync. */
  stale: boolean;
  /** The Meta token is set on the server. */
  configured: boolean;
  adAccountName: string | null;
  timezone: string;
};

export type AdSpendView = {
  account: string;
  advertiserName: string;
  homePath: string;
  /** Today in the ad account's time zone. */
  today: string;
  summary: AdSpendSummary;
  /** Newest first. */
  statements: MonthStatement[];
  /** The month shown (YYYY-MM) and its lines, oldest first, with the running balance. */
  month: string;
  lines: LedgerLine[];
  campaigns: TrackedCampaign[];
  /** Payments waiting for Isaac, oldest first. */
  pending: LedgerEntry[];
  sync: AdSpendSyncView;
  viewer: { userId: string; isAdmin: boolean };
};
