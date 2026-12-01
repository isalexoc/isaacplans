/**
 * Who may reach an ad-spend account's API: a signed-in operator of its line (Legal Shield: Ysmael's
 * `legal_shield` role, and Isaac as admin). Isaac-only actions check `access.isAdmin` on top.
 *
 * Writes must be `application/json`: a cross-site form can't send that without a CORS preflight
 * this API never answers (belt and braces over Clerk's SameSite session cookie).
 *
 * Server-only.
 */

import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { canOperateLine, getStaffAccess, type StaffAccess } from "@/lib/auth/access";
import { getAdSpendAccount, type AdSpendAccount } from "./accounts";
import { listEntries, listSpendDays, listTrackedCampaigns, getSyncState } from "./store";
import { DEFAULT_TIME_ZONE, summarize, todayIn, type AdSpendSummary } from "./core";

export type AdSpendCaller = StaffAccess & { userId: string };

const json = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

export async function adSpendGuard(
  accountKey: string,
  request?: NextRequest
): Promise<{ account: AdSpendAccount; access: AdSpendCaller } | { error: NextResponse }> {
  const account = getAdSpendAccount(accountKey);
  if (!account) return { error: json(404, "Not found") };
  // The media type exactly: "text/plain; application/json" (sendable cross-site with no preflight) fails.
  const mediaType = (request?.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (request && request.method !== "GET" && mediaType !== "application/json") {
    return { error: json(415, "Expected JSON") };
  }
  const access = await getStaffAccess();
  if (!access.userId) return { error: json(401, "Unauthorized") };
  if (!canOperateLine(access, account.line)) return { error: json(403, "Forbidden") };
  return { account, access: access as AdSpendCaller };
}

export const adminOnly = () => json(403, "Solo Isaac puede hacer esto.");

/** Today in the ad account's time zone, and the balance now (for validation and notices). */
export async function accountNow(account: AdSpendAccount): Promise<{ today: string; summary: AdSpendSummary }> {
  const [campaigns, days, entries, state] = await Promise.all([
    listTrackedCampaigns(account.key),
    listSpendDays(account.key),
    listEntries(account.key),
    getSyncState(account.key),
  ]);
  const today = todayIn(state.timezone ?? DEFAULT_TIME_ZONE);
  return { today, summary: summarize(days, entries, campaigns, today) };
}
