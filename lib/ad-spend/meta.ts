/**
 * Read-only Meta Marketing API client for ad spend: which ad account, its campaigns, and each
 * campaign's "amount spent" per day. Nothing here can change an ad.
 *
 * Auth: META_ADS_READ_TOKEN, a system-user token from Isaac's Business Settings with only
 * `ads_read` on the ad account. META_AD_ACCOUNT_ID (act_…) is optional: without it, the one ad
 * account the token can see is used. META_GRAPH_API_VERSION overrides the API version.
 *
 * Never logs the token, and never logs a paging URL (Meta puts the token in it). Every call has a
 * timeout and returns a result instead of throwing.
 *
 * Server-only.
 */

import "server-only";
import { parseCampaignsPage, parseInsightsPage, type MetaCampaign } from "./core";

const GRAPH = "https://graph.facebook.com";
const DEFAULT_VERSION = "v24.0";
const TIMEOUT_MS = 15_000;
/** Pages of insights per campaign per sync (500 days each): years of daily rows. */
const MAX_PAGES = 20;

export type MetaResult<T> = { ok: true; data: T } | { ok: false; error: string; code: number | null };

export function metaAdsConfig(): { token: string | null; version: string; adAccountId: string | null } {
  const raw = process.env.META_AD_ACCOUNT_ID?.trim() || "";
  const digits = raw.replace(/^act_/, "");
  return {
    token: process.env.META_ADS_READ_TOKEN?.trim() || null,
    version: process.env.META_GRAPH_API_VERSION?.trim() || DEFAULT_VERSION,
    adAccountId: /^\d+$/.test(digits) ? `act_${digits}` : null,
  };
}

/** Meta's error, readable, with the hints that fix the usual ones. */
function describeError(error: { message?: unknown; code?: unknown; error_subcode?: unknown } | undefined, status: number): {
  error: string;
  code: number | null;
} {
  const code = typeof error?.code === "number" ? error.code : null;
  const message = typeof error?.message === "string" ? error.message : `HTTP ${status}`;
  const hint =
    code === 190
      ? " — el token de Meta venció o fue revocado: genere uno nuevo (META_ADS_READ_TOKEN)."
      : code === 200 || code === 10 || code === 294
        ? " — al token le falta el permiso ads_read o la cuenta publicitaria no está asignada al usuario del sistema."
        : code === 2635
          ? " — esa versión de la API de Meta ya no existe: actualice META_GRAPH_API_VERSION."
          : code === 17 || code === 4 || code === 80000
            ? " — Meta limitó las consultas por un rato; se reintenta solo."
            : "";
  return { error: `${message}${code !== null ? ` (#${code})` : ""}${hint}`, code };
}

async function metaGet(pathOrNext: string, params: Record<string, string> = {}): Promise<MetaResult<unknown>> {
  const { token, version } = metaAdsConfig();
  if (!token) return { ok: false, error: "Falta META_ADS_READ_TOKEN (el token de Meta para leer los gastos).", code: null };
  let url: string;
  if (pathOrNext.startsWith(`${GRAPH}/`)) {
    url = pathOrNext; // a paging.next link: it already carries every parameter, the token included
  } else {
    const qs = new URLSearchParams({ ...params, access_token: token });
    url = `${GRAPH}/${version}/${pathOrNext.replace(/^\//, "")}?${qs.toString()}`;
  }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    const json = (await res.json().catch(() => null)) as { error?: Record<string, unknown> } | null;
    if (!res.ok || !json || json.error) {
      const described = describeError(json?.error, res.status);
      console.warn(`[ad-spend] Meta ${pathOrNext.startsWith("http") ? "next page" : pathOrNext.split("?")[0]} failed:`, described.error);
      return { ok: false, ...described };
    }
    return { ok: true, data: json };
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { ok: false, error: timedOut ? "Meta no respondió a tiempo." : "No se pudo conectar con Meta.", code: null };
  }
}

export type MetaAdAccount = { id: string; name: string; timezone: string; currency: string };

function toAdAccount(raw: unknown): MetaAdAccount | null {
  const r = (raw ?? {}) as { id?: unknown; name?: unknown; timezone_name?: unknown; currency?: unknown };
  if (typeof r.id !== "string") return null;
  return {
    id: r.id.startsWith("act_") ? r.id : `act_${r.id}`,
    name: typeof r.name === "string" ? r.name : r.id,
    timezone: typeof r.timezone_name === "string" ? r.timezone_name : "America/New_York",
    currency: typeof r.currency === "string" ? r.currency : "USD",
  };
}

/** The ad account: META_AD_ACCOUNT_ID, else the only one the token can see. */
export async function getAdAccount(): Promise<MetaResult<MetaAdAccount>> {
  const { adAccountId } = metaAdsConfig();
  const fields = "id,name,timezone_name,currency";
  if (adAccountId) {
    const r = await metaGet(adAccountId, { fields });
    if (!r.ok) return r;
    const account = toAdAccount(r.data);
    return account ? { ok: true, data: account } : { ok: false, error: "Meta no devolvió la cuenta publicitaria.", code: null };
  }
  const r = await metaGet("me/adaccounts", { fields, limit: "50" });
  if (!r.ok) return r;
  const list = ((r.data as { data?: unknown[] }).data ?? []).map(toAdAccount).filter((a): a is MetaAdAccount => Boolean(a));
  if (list.length === 1) return { ok: true, data: list[0] };
  return {
    ok: false,
    error:
      list.length === 0
        ? "El token no ve ninguna cuenta publicitaria: asígnela al usuario del sistema en Business Settings."
        : `El token ve ${list.length} cuentas publicitarias: defina META_AD_ACCOUNT_ID (act_…) con la de los anuncios.`,
    code: null,
  };
}

/** Every campaign in the ad account (for Isaac's picker), newest first as Meta lists them. */
export async function listMetaCampaigns(adAccountId: string): Promise<MetaResult<MetaCampaign[]>> {
  const out: MetaCampaign[] = [];
  let r = await metaGet(`${adAccountId}/campaigns`, { fields: "id,name,status,effective_status", limit: "200" });
  for (let page = 0; page < 5; page++) {
    if (!r.ok) return r;
    const parsed = parseCampaignsPage(r.data);
    out.push(...parsed.campaigns);
    if (!parsed.next) break;
    r = await metaGet(parsed.next);
  }
  return { ok: true, data: out };
}

export type MetaAdPost = { adName: string; campaign: string | null; facebookPostId: string | null; instagramMediaId: string | null };

/** The Facebook post and the Instagram post behind every ad that is running, or was edited in the last `days` days. */
export async function listAdPosts(adAccountId: string, days = 45, now = Date.now()): Promise<MetaResult<MetaAdPost[]>> {
  const out: MetaAdPost[] = [];
  let r = await metaGet(`${adAccountId}/ads`, {
    fields: "name,effective_status,updated_time,campaign{name},creative{effective_object_story_id,effective_instagram_media_id}", limit: "200",
  });
  for (let page = 0; page < 5; page++) {
    if (!r.ok) return r;
    const d = r.data as { data?: Record<string, any>[]; paging?: { next?: string } };
    for (const a of d.data ?? []) {
      if (a.effective_status !== "ACTIVE" && !(Date.parse(a.updated_time) > now - days * 864e5)) continue;
      const facebookPostId = a.creative?.effective_object_story_id ?? null, instagramMediaId = a.creative?.effective_instagram_media_id ?? null;
      if (facebookPostId || instagramMediaId) out.push({ adName: String(a.name ?? "Anuncio"), campaign: a.campaign?.name ?? null, facebookPostId, instagramMediaId });
    }
    if (!d.paging?.next) break;
    r = await metaGet(d.paging.next);
  }
  return { ok: true, data: out };
}

/** A campaign's "amount spent" per day between two days (inclusive, ad-account time zone). */
export async function fetchDailySpend(
  campaignId: string,
  since: string,
  until: string
): Promise<MetaResult<{ day: string; spendCents: number }[]>> {
  const rows: { day: string; spendCents: number }[] = [];
  let r = await metaGet(`${campaignId}/insights`, {
    fields: "spend",
    time_increment: "1",
    time_range: JSON.stringify({ since, until }),
    limit: "500",
  });
  for (let page = 0; page < MAX_PAGES; page++) {
    if (!r.ok) return r;
    const parsed = parseInsightsPage(r.data);
    rows.push(...parsed.rows);
    if (!parsed.next) return { ok: true, data: rows };
    r = await metaGet(parsed.next);
  }
  return { ok: false, error: "Meta devolvió demasiadas páginas de gastos.", code: null };
}
