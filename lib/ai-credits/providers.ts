/**
 * How much credit is left in each paid AI / media API the business runs on.
 *
 * Two kinds of check:
 *  - "balance": the provider has an API that reports the balance or quota (ElevenLabs, HeyGen, Cloudinary…).
 *  - "probe": the provider has no balance API for a normal key (Gemini, OpenAI, Anthropic), so the cheapest
 *    possible real call tells whether the account still works or is out of credit. Each probe costs a tiny
 *    fraction of a cent; results are cached (see page) so visiting the page doesn't repeat them.
 *
 * Never logs or returns a key. Every call has a timeout and turns failures into a report instead of throwing.
 * Server-only.
 */
import "server-only";
import { probeLiveListening } from "@/lib/live-objections/health";

export type CreditStatus = "ok" | "low" | "empty" | "error" | "manual" | "not_configured";

export type CreditReport = {
  id: string;
  name: string;
  /** What the business uses it for, in plain Spanish. */
  usedFor: string;
  status: CreditStatus;
  /** The main number, already formatted ("$4.47", "42,748 caracteres"), or a short state ("Funciona"). */
  headline: string;
  detail?: string;
  /** Used/limit for a progress bar, when the provider reports both. */
  meter?: { used: number; limit: number; unit: string };
  /** Where to add credit. */
  topUpUrl?: string;
  /** Where to see usage in the provider's own dashboard. */
  consoleUrl?: string;
  kind: "balance" | "probe" | "manual";
  checkedAt: string;
};

const TIMEOUT_MS = 12_000;
const n = (x: number) => x.toLocaleString("es-US");
const usd = (x: number) => `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function getJson(url: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, body };
}

function base(id: string, name: string, usedFor: string, kind: CreditReport["kind"], links: Pick<CreditReport, "topUpUrl" | "consoleUrl">) {
  return { id, name, usedFor, kind, ...links, checkedAt: new Date().toISOString() };
}

function errorReport(b: ReturnType<typeof base>, err: unknown): CreditReport {
  const msg = err instanceof Error ? (err.name === "TimeoutError" ? "No respondió a tiempo" : err.message) : String(err);
  return { ...b, status: "error", headline: "No se pudo revisar", detail: msg.slice(0, 200) };
}

// ─── balance checks ──────────────────────────────────────────────────────────

async function elevenlabs(): Promise<CreditReport> {
  const b = base("elevenlabs", "ElevenLabs", "Voces en español de los videos, transcripción (Scribe), música y la escucha en vivo de objeciones",
    "balance", { topUpUrl: "https://elevenlabs.io/app/subscription", consoleUrl: "https://elevenlabs.io/app/usage" });
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return { ...b, status: "not_configured", headline: "Sin clave" };
  try {
    const { status, body } = await getJson("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": key } });
    const d = body as { character_count?: number; character_limit?: number; next_character_count_reset_unix?: number; tier?: string; status?: string };
    if (status !== 200 || typeof d.character_limit !== "number") throw new Error(`HTTP ${status}`);
    const used = d.character_count ?? 0, limit = d.character_limit, left = Math.max(0, limit - used);
    const reset = d.next_character_count_reset_unix ? new Date(d.next_character_count_reset_unix * 1000).toLocaleDateString("es-US", { day: "numeric", month: "long" }) : null;
    return {
      ...b,
      status: left === 0 ? "empty" : left < limit * 0.15 ? "low" : "ok",
      headline: `${n(left)} caracteres`,
      detail: `Usados ${n(used)} de ${n(limit)}${reset ? ` · se renuevan el ${reset}` : ""} · plan ${d.tier ?? "?"}${d.tier === "payg" ? " (el saldo en dólares del plan pay-as-you-go se ve en su página)" : ""}`,
      meter: { used, limit, unit: "caracteres" },
    };
  } catch (e) { return errorReport(b, e); }
}

async function heygen(): Promise<CreditReport> {
  const b = base("heygen", "HeyGen", "Avatares que hablan (presentador de Social Media Studio)",
    "balance", { topUpUrl: "https://app.heygen.com/settings/api", consoleUrl: "https://app.heygen.com/settings/api" });
  const key = process.env.HEYGEN_API_KEY;
  if (!key) return { ...b, status: "not_configured", headline: "Sin clave" };
  try {
    const { status, body } = await getJson("https://api.heygen.com/v3/users/me", { headers: { "x-api-key": key } });
    const data = (body as { data?: { billing_type?: string; wallet?: { remaining_balance?: number; currency?: string };
      subscription?: { credits?: { premium_credits?: { remaining?: number } } }; usage_based?: { spending_current_usd?: number; spending_cap_usd?: number } } })?.data;
    if (status === 200 && data?.billing_type === "subscription" && typeof data.subscription?.credits?.premium_credits?.remaining === "number") {
      const left = data.subscription.credits.premium_credits.remaining;
      return { ...b, status: left <= 0 ? "empty" : left < 10 ? "low" : "ok", headline: `${n(left)} créditos`, detail: "Créditos premium del plan" };
    }
    if (status === 200 && data?.billing_type === "usage_based" && typeof data.usage_based?.spending_current_usd === "number") {
      const cur = data.usage_based.spending_current_usd, cap = data.usage_based.spending_cap_usd ?? 0;
      return { ...b, status: cap && cur >= cap ? "empty" : cap && cur >= cap * 0.85 ? "low" : "ok", headline: `${usd(cur)} gastado`,
        detail: cap ? `Límite de gasto ${usd(cap)}` : "Sin límite de gasto", meter: cap ? { used: cur, limit: cap, unit: "USD" } : undefined };
    }
    const w = data?.wallet;
    if (status !== 200 || typeof w?.remaining_balance !== "number") throw new Error(`HTTP ${status}`);
    const bal = w.remaining_balance;
    return { ...b, status: bal <= 0.5 ? "empty" : bal < 5 ? "low" : "ok", headline: usd(bal),
      detail: "Saldo prepagado de la API (un video de avatar cuesta unos $0.06–0.08 por segundo)" };
  } catch (e) { return errorReport(b, e); }
}

async function cloudinary(): Promise<CreditReport> {
  const b = base("cloudinary", "Cloudinary", "Donde se guardan y se sirven las fotos y videos del sitio y de las redes",
    "balance", { topUpUrl: "https://console.cloudinary.com/settings/billing", consoleUrl: "https://console.cloudinary.com/console" });
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, key = process.env.CLOUDINARY_API_KEY ?? process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY, secret = process.env.CLOUDINARY_API_SECRET;
  if (!cloud || !key || !secret) return { ...b, status: "not_configured", headline: "Sin clave" };
  try {
    const { status, body } = await getJson(`https://api.cloudinary.com/v1_1/${cloud}/usage`, {
      headers: { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}` },
    });
    const d = body as { plan?: string; credits?: { usage?: number; limit?: number; used_percent?: number } };
    if (status !== 200 || !d.credits) throw new Error(`HTTP ${status}`);
    const used = d.credits.usage ?? 0, limit = d.credits.limit ?? 0, pct = d.credits.used_percent ?? (limit ? (used / limit) * 100 : 0);
    return { ...b, status: pct >= 100 ? "empty" : pct >= 80 ? "low" : "ok",
      headline: limit ? `${n(Math.max(0, Math.round((limit - used) * 100) / 100))} créditos libres` : `${n(used)} créditos usados`,
      detail: `Plan ${d.plan ?? "?"} · usados ${n(Math.round(used * 100) / 100)} de ${n(limit)} (${pct.toFixed(0)}%) este ciclo`,
      meter: limit ? { used, limit, unit: "créditos" } : undefined };
  } catch (e) { return errorReport(b, e); }
}

async function json2video(): Promise<CreditReport> {
  const b = base("json2video", "JSON2Video", "Armado de videos de Social Media Studio (escenas + voz)",
    "balance", { topUpUrl: "https://json2video.com/dashboard/credits", consoleUrl: "https://json2video.com/dashboard/credits" });
  const key = process.env.JSON2VIDEO_API_KEY;
  if (!key) return { ...b, status: "not_configured", headline: "Sin clave" };
  try {
    const { status, body } = await getJson("https://api.json2video.com/v2/movies", { headers: { "x-api-key": key } });
    const q = (body as { remaining_quota?: { time?: number } })?.remaining_quota?.time;
    if (status !== 200 || typeof q !== "number") throw new Error(`HTTP ${status}`);
    const min = q / 60;
    return { ...b, status: q <= 0 ? "empty" : min < 5 ? "low" : "ok", headline: `${n(Math.round(min * 10) / 10)} min de video`,
      detail: `${n(q)} segundos de render disponibles (1 crédito = 1 segundo)` };
  } catch (e) { return errorReport(b, e); }
}

function manual(id: string, name: string, usedFor: string, detail: string, url: string, configured: boolean): CreditReport {
  const b = base(id, name, usedFor, "manual", { topUpUrl: url });
  return configured ? { ...b, status: "manual", headline: "Ver en su página", detail } : { ...b, status: "not_configured", headline: "Sin clave" };
}

// ─── probes (no balance API with a normal key) ───────────────────────────────

async function gemini(): Promise<CreditReport> {
  const b = base("gemini", "Google Gemini (AI Studio)", "Generación de videos con personas (Gemini Omni) y revisión de audio",
    "probe", { topUpUrl: "https://aistudio.google.com/billing", consoleUrl: "https://aistudio.google.com/billing" });
  const key = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
  if (!key) return { ...b, status: "not_configured", headline: "Sin clave" };
  try {
    const { status, body } = await getJson("https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent", {
      method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: "ok" }] }], generationConfig: { maxOutputTokens: 1 } }),
    });
    if (status === 200) return { ...b, status: "ok", headline: "Funciona", detail: "Google no muestra el saldo por la API: el número exacto está en AI Studio → Billing." };
    if (status === 402) return { ...b, status: "empty", headline: "Sin créditos", detail: "Los créditos prepagados se acabaron. Recarga en AI Studio → Billing (mínimo $5)." };
    const msg = (body as { error?: { message?: string } })?.error?.message ?? `HTTP ${status}`;
    return { ...b, status: "error", headline: "No se pudo revisar", detail: msg.slice(0, 200) };
  } catch (e) { return errorReport(b, e); }
}

async function openai(): Promise<CreditReport> {
  const b = base("openai", "OpenAI", "Resúmenes de llamadas, transcripción (Whisper), textos del blog e imágenes",
    "probe", { topUpUrl: "https://platform.openai.com/settings/organization/billing/overview", consoleUrl: "https://platform.openai.com/usage" });
  const key = process.env.OPENAI_API_KEY;
  if (!key) return { ...b, status: "not_configured", headline: "Sin clave" };
  try {
    // An embedding of one word costs a millionth of a dollar and fails with insufficient_quota when the balance is gone.
    const { status, body } = await getJson("https://api.openai.com/v1/embeddings", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "text-embedding-3-small", input: "ok" }),
    });
    const err = (body as { error?: { code?: string; type?: string; message?: string } })?.error;
    let spend: string | undefined;
    const admin = process.env.OPENAI_ADMIN_KEY;
    if (admin) {
      try {
        const start = Math.floor(new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime() / 1000);
        const c = await getJson(`https://api.openai.com/v1/organization/costs?start_time=${start}&limit=31`, { headers: { Authorization: `Bearer ${admin}` } });
        const buckets = (c.body as { data?: { results?: { amount?: { value?: number } }[] }[] })?.data ?? [];
        const total = buckets.flatMap((x) => x.results ?? []).reduce((s, r) => s + (r.amount?.value ?? 0), 0);
        if (c.status === 200) spend = `Gastado este mes: ${usd(total)}`;
      } catch { /* optional */ }
    }
    if (status === 200) return { ...b, status: "ok", headline: "Funciona", detail: spend ?? "OpenAI no muestra el saldo prepagado por la API: el número está en Billing." };
    if (status === 429 && /credit_balance_exhausted|insufficient_quota/.test(`${err?.code} ${err?.type}`))
      return { ...b, status: "empty", headline: "Sin créditos", detail: "Se acabó el saldo de la API. Recarga en Billing." };
    if (status === 429 && /spend_limit_exceeded/.test(String(err?.code)))
      return { ...b, status: "empty", headline: "Límite de gasto", detail: "Se llegó al límite de gasto que pusiste en OpenAI. Súbelo en Billing → Limits." };
    return { ...b, status: "error", headline: "No se pudo revisar", detail: (err?.message ?? `HTTP ${status}`).slice(0, 200) };
  } catch (e) { return errorReport(b, e); }
}

async function anthropic(): Promise<CreditReport> {
  const b = base("anthropic", "Anthropic (Claude)", "El asistente de citas por SMS/WhatsApp (AI Setter)",
    "probe", { topUpUrl: "https://console.anthropic.com/settings/billing", consoleUrl: "https://console.anthropic.com/usage" });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { ...b, status: "not_configured", headline: "Sin clave" };
  try {
    const { status, body } = await getJson("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 1, messages: [{ role: "user", content: "ok" }] }),
    });
    const msg = (body as { error?: { message?: string } })?.error?.message ?? "";
    if (status === 200) return { ...b, status: "ok", headline: "Funciona", detail: "Anthropic no muestra el saldo por la API: el número está en Console → Billing." };
    if (/credit balance is too low/i.test(msg)) return { ...b, status: "empty", headline: "Sin créditos", detail: "El saldo de la API se acabó. Recarga en Console → Billing." };
    return { ...b, status: "error", headline: "No se pudo revisar", detail: (msg || `HTTP ${status}`).slice(0, 200) };
  } catch (e) { return errorReport(b, e); }
}

export const PROVIDERS: { id: string; check: () => Promise<CreditReport> }[] = [
  { id: "gemini", check: gemini },
  { id: "elevenlabs", check: elevenlabs },
  // Not a balance of its own (it spends ElevenLabs credit): an end-to-end check that live objection
  // listening will work on the next call, plus how many hours of listening the credit covers.
  { id: "live-objections", check: probeLiveListening },
  { id: "heygen", check: heygen },
  { id: "openai", check: openai },
  { id: "anthropic", check: anthropic },
  { id: "cloudinary", check: cloudinary },
  { id: "json2video", check: json2video },
  { id: "shotstack", check: async () => manual("shotstack", "Shotstack", "Render final de los videos de Social Media Studio",
      "Shotstack no da el saldo por su API. Revisa los créditos en su panel.", "https://dashboard.shotstack.io/", !!process.env.SHOTSTACK_API_KEY) },
  { id: "trestle", check: async () => manual("trestle", "Trestle", "Validación de teléfonos de Phone Finder",
      "Trestle no da el saldo por su API. El saldo y el uso de cada clave están en su portal.", "https://portal.trestleiq.com", !!process.env.TRESTLE_API_KEY) },
  { id: "enformion", check: async () => manual("enformion", "EnformionGO", "Búsqueda de teléfonos adicionales de Phone Finder",
      "Se paga a fin de mes con tarjeta: no hay saldo que recargar. El uso está en su portal.", "https://api.enformion.com", !!process.env.ENFORMION_AP_NAME) },
];

export async function checkAll(): Promise<CreditReport[]> {
  return Promise.all(PROVIDERS.map((p) => p.check()));
}
