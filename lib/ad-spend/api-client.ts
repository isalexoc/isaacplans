/**
 * Browser calls for the "Gastos de anuncios" page (`/api/ad-spend/<account>/**`). Each throws an
 * Error carrying the server's message (already in Spanish) so the page can show it as is.
 */

import type { LedgerEntry, MetaCampaign, TrackedCampaign } from "./core";
import type { AdSpendView } from "./view-types";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const json = (await res.json().catch(() => null)) as ({ success?: boolean; error?: string } & T) | null;
  if (!res.ok || !json?.success) throw new Error(json?.error || "No se pudo completar. Inténtelo de nuevo.");
  return json;
}

const base = (account: string) => `/api/ad-spend/${encodeURIComponent(account)}`;

export async function fetchAdSpendView(account: string, month?: string): Promise<AdSpendView> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : "";
  return (await call<{ view: AdSpendView }>(`${base(account)}${qs}`)).view;
}

export type SyncOutcomeView = { status: string; error?: string };

export async function syncAdSpendNow(account: string, force = false): Promise<SyncOutcomeView> {
  return (await call<{ outcome: SyncOutcomeView }>(`${base(account)}/sync`, { method: "POST", body: JSON.stringify({ force }) })).outcome;
}

export async function createAdSpendEntry(account: string, body: Record<string, unknown>): Promise<LedgerEntry> {
  return (await call<{ entry: LedgerEntry }>(`${base(account)}/entries`, { method: "POST", body: JSON.stringify(body) })).entry;
}

export async function updateAdSpendEntry(
  account: string,
  id: string,
  body: { action: "confirm" | "reject" | "cancel" | "void"; amount?: string; note?: string }
): Promise<LedgerEntry> {
  return (
    await call<{ entry: LedgerEntry }>(`${base(account)}/entries/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    })
  ).entry;
}

export type MetaCampaignOption = MetaCampaign & { tracked: boolean };

export async function listMetaCampaignOptions(
  account: string
): Promise<{ adAccount: { name: string; timezone: string; currency: string }; campaigns: MetaCampaignOption[] }> {
  return call(`${base(account)}/campaigns`);
}

export async function addBillableCampaign(
  account: string,
  body: { metaCampaignId: string; name: string; billableFrom: string; billableUntil?: string | null }
): Promise<TrackedCampaign> {
  return (await call<{ campaign: TrackedCampaign }>(`${base(account)}/campaigns`, { method: "POST", body: JSON.stringify(body) })).campaign;
}

export async function updateBillableCampaign(
  account: string,
  id: string,
  body: { billableFrom?: string; billableUntil?: string | null }
): Promise<TrackedCampaign> {
  return (
    await call<{ campaign: TrackedCampaign }>(`${base(account)}/campaigns/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    })
  ).campaign;
}

export async function removeBillableCampaign(account: string, id: string): Promise<void> {
  await call(`${base(account)}/campaigns/${encodeURIComponent(id)}`, { method: "DELETE" });
}
