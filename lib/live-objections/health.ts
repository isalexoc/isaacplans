import "server-only";
import { desc, gte } from "drizzle-orm";
import { db } from "@/lib/db";
import { liveListenSessions } from "@/lib/db/schema";
import type { CreditReport } from "@/lib/ai-credits/providers";
import {
  getLiveObjectionsConfig,
  isLiveObjectionsConfigured,
  LIVE_SCRIBE_USD_PER_HOUR,
  mintRealtimeToken,
} from "./config";
import { LIVE_FAILURE_REASONS, type LiveStopReason } from "./session-types";

/**
 * Is live objection listening going to work on the next call, and has it been working on real ones?
 *
 * Two answers for /admin/ai-credits:
 *  - probeLiveListening(): a real end-to-end check, run with the other credit checks (and so by the
 *    daily Telegram alert). It mints a token AND opens a Scribe socket, because the failures that
 *    matter — terms not accepted, account out of credit — only show up at the socket, never at the
 *    token. No audio is sent, so it costs nothing.
 *  - getLiveSessionHealth(): the last 30 days of sessions from live_listen_sessions.
 */

/**
 * ElevenLabs credits one hour of Scribe v2 Realtime draws on Isaac's payg plan, MEASURED on
 * 2026-12-14 from the usage API's `scribe_v2_realtime` series: 556 credits for ~51 min streamed by
 * the soak and harness tests (≈650/h), then 112 credits for 10.2 min of the soak alone (≈660/h).
 * The vendor does not publish a credits-per-hour figure ("self-serve plans deduct credits at a
 * plan-specific rate"), so re-measure if the plan changes.
 */
export const SCRIBE_REALTIME_CREDITS_PER_HOUR = 660;
/** Fewer hours of listening left than this, and the card asks for a top-up. Five long IUL calls. */
const LOW_HOURS = 10;
const PROBE_TIMEOUT_MS = 10_000;

type ProbeResult = { ok: true; socketTested: boolean } | { ok: false; type: string; message: string };

async function probeSocket(): Promise<ProbeResult> {
  const config = getLiveObjectionsConfig();
  const token = await mintRealtimeToken(config);
  const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (!WS) return { ok: true, socketTested: false };

  const params = new URLSearchParams({
    model_id: config.model,
    token,
    audio_format: "pcm_16000",
    commit_strategy: "vad",
    language_code: "es",
  });

  return new Promise<ProbeResult>((resolve) => {
    let settled = false;
    let ws: WebSocket;
    const done = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      resolve(result);
    };
    const timer = setTimeout(
      () => done({ ok: false, type: "timeout", message: "ElevenLabs did not answer within 10 s" }),
      PROBE_TIMEOUT_MS
    );
    try {
      ws = new WS(`${config.wsUrl}?${params.toString()}`);
    } catch (err) {
      clearTimeout(timer);
      resolve({ ok: false, type: "socket", message: err instanceof Error ? err.message : "socket error" });
      return;
    }
    ws.onmessage = (event) => {
      let data: { message_type?: string; error?: string };
      try {
        data = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (data.message_type === "session_started") done({ ok: true, socketTested: true });
      else if (data.error) done({ ok: false, type: data.message_type ?? "error", message: data.error });
    };
    ws.onerror = () => done({ ok: false, type: "socket", message: "could not connect" });
    ws.onclose = (event) => done({ ok: false, type: "closed", message: `closed (${event.code})` });
  });
}

/** ElevenLabs credit left on the plan, or null when it cannot be read. */
async function elevenLabsCreditsLeft(): Promise<number | null> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.elevenlabs.io/v1/user/subscription", {
      headers: { "xi-api-key": key },
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const d = (await res.json()) as { character_count?: number; character_limit?: number };
    if (!res.ok || typeof d.character_limit !== "number") return null;
    return Math.max(0, d.character_limit - (d.character_count ?? 0));
  } catch {
    return null;
  }
}

/**
 * Credits Scribe v2 Realtime has drawn since the 1st of the month, straight from ElevenLabs
 * (`/v1/usage/character-stats`, broken down by model — verified to list `scribe_v2_realtime`).
 */
async function realtimeCreditsThisMonth(): Promise<number | null> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return null;
  const now = new Date();
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/usage/character-stats?start_unix=${start}&end_unix=${now.getTime()}&breakdown_type=model&aggregation_interval=month`,
      { headers: { "xi-api-key": key }, cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { usage?: Record<string, number[]> };
    const series = body.usage?.[getLiveObjectionsConfig().model];
    return Array.isArray(series) ? series.reduce((sum, x) => sum + (Number(x) || 0), 0) : 0;
  } catch {
    return null;
  }
}

export async function probeLiveListening(): Promise<CreditReport> {
  const b = {
    id: "live-objections",
    name: "Escucha en vivo (objeciones)",
    usedFor: "Escucha al cliente durante la llamada y te sugiere la respuesta a cada objeción en /presentations",
    kind: "probe" as const,
    topUpUrl: "https://elevenlabs.io/app/subscription",
    consoleUrl: "https://elevenlabs.io/app/usage",
    checkedAt: new Date().toISOString(),
  };
  const config = getLiveObjectionsConfig();
  if (!config.apiKey) return { ...b, status: "not_configured", headline: "Sin clave de ElevenLabs" };
  if (!isLiveObjectionsConfigured(config)) {
    return {
      ...b,
      status: "error",
      headline: "Apagada",
      detail: "LIVE_OBJECTIONS_ENABLED no está en \"true\" en este servidor: el botón «Escuchar objeciones» no aparece.",
    };
  }

  let probe: ProbeResult;
  try {
    probe = await probeSocket();
  } catch (err) {
    probe = { ok: false, type: "token", message: err instanceof Error ? err.message : String(err) };
  }

  const [left, usedThisMonth] = await Promise.all([elevenLabsCreditsLeft(), realtimeCreditsThisMonth()]);
  const hours = left === null ? null : left / SCRIBE_REALTIME_CREDITS_PER_HOUR;
  const monthText =
    usedThisMonth === null
      ? ""
      : ` Este mes la escucha en vivo ha usado ${Math.round(usedThisMonth).toLocaleString("es-US")} créditos de ElevenLabs (≈ ${(usedThisMonth / SCRIBE_REALTIME_CREDITS_PER_HOUR).toLocaleString("es-US", { maximumFractionDigits: 1 })} h).`;
  const hoursText =
    hours === null
      ? ""
      : ` Con el crédito de ElevenLabs que queda alcanzan unas ${Math.floor(hours).toLocaleString("es-US")} horas de escucha (cuesta unos $${LIVE_SCRIBE_USD_PER_HOUR.toFixed(2)} por hora; una llamada de IUL de 2 horas ≈ $${(2 * LIVE_SCRIBE_USD_PER_HOUR).toFixed(2)}). Ese crédito también lo usan las voces de los videos.`;

  if (!probe.ok) {
    const outOfCredit = probe.type === "quota_exceeded";
    const terms = probe.type === "unaccepted_terms";
    return {
      ...b,
      status: outOfCredit ? "empty" : "error",
      headline: outOfCredit ? "Sin crédito" : "No conecta",
      detail: outOfCredit
        ? "ElevenLabs se quedó sin crédito: la escucha no puede transcribir. Recarga y vuelve a funcionar sola."
        : terms
          ? "Falta aceptar los términos de Speech to Text en ElevenLabs (entra a elevenlabs.io → Speech to Text una vez)."
          : `La prueba de conexión falló: ${probe.type} — ${probe.message}`.slice(0, 240),
    };
  }

  const low = hours !== null && hours < LOW_HOURS;
  return {
    ...b,
    status: low ? "low" : "ok",
    headline: hours === null ? "Lista" : `Lista · ~${Math.floor(hours).toLocaleString("es-US")} h`,
    detail: `${probe.socketTested ? "Prueba real de conexión a ElevenLabs: OK." : "Permiso de ElevenLabs: OK (la conexión de audio no se pudo probar desde este servidor)."}${hoursText}${monthText}`,
  };
}

// ─── session history ────────────────────────────────────────────────────────

export type LiveSessionVerdict = "ok" | "ongoing" | "warning" | "failed";

export interface LiveSessionRow {
  id: string;
  startedAt: string;
  minutes: number;
  lob: string | null;
  language: string | null;
  surface: string | null;
  endReason: LiveStopReason | null;
  reconnects: number;
  drops: number;
  longestDeafSec: number;
  objectionsFired: number;
  heardAudio: boolean;
  lastError: string | null;
  verdict: LiveSessionVerdict;
  /** Plain Spanish: what happened, for the table. */
  note: string;
}

export interface LiveSessionHealth {
  /** False when the table does not exist yet (migration 0051 not applied). */
  available: boolean;
  error?: string;
  days: number;
  sessions: number;
  hours: number;
  costUsd: number;
  longestMinutes: number;
  failed: number;
  warnings: number;
  reconnects: number;
  rows: LiveSessionRow[];
}

const STALE_HEARTBEAT_MS = 12 * 60_000;
const LONG_DEAF_SEC = 60;

const END_NOTE: Record<LiveStopReason, string> = {
  user: "Terminó normal (la paraste tú)",
  share_ended: "Terminó al dejar de compartir / cerrar la pestaña de la llamada",
  session_cap: "Llegó al máximo de horas por sesión",
  silence: "Se paró sola: una hora sin sonido",
  config: "Falló: la escucha no estaba lista en el servidor",
  audio_failed: "Falló: el audio del navegador no arrancó",
  no_audio: "Falló: se compartió algo sin audio",
  picker_failed: "Falló: Chrome no abrió la pantalla compartida",
  unsupported: "Falló: navegador no compatible",
  page_closed: "Se cerró o recargó la página de guiones",
  unmount: "Saliste de la página de guiones",
};

function classify(row: typeof liveListenSessions.$inferSelect, now: number): Pick<LiveSessionRow, "verdict" | "note"> {
  const reason = row.endReason as LiveStopReason | null;
  const minutes = row.listenedMs / 60_000;
  if (!row.endedAt) {
    if (now - row.lastSeenAt.getTime() < STALE_HEARTBEAT_MS) return { verdict: "ongoing", note: "En curso" };
    return {
      verdict: "failed",
      note: "Se cortó sin avisar (el navegador se cerró o se colgó durante la llamada)",
    };
  }
  if (reason && LIVE_FAILURE_REASONS.has(reason)) return { verdict: "failed", note: END_NOTE[reason] };
  if (!row.heardAudio && minutes > 2) {
    return { verdict: "warning", note: "Nunca llegó sonido: probablemente se compartió la pestaña equivocada" };
  }
  if (Math.round(row.longestDeafMs / 1000) > LONG_DEAF_SEC) {
    return {
      verdict: "warning",
      note: `Estuvo sin escuchar ${Math.round(row.longestDeafMs / 1000)} s seguidos (reconectando)`,
    };
  }
  if (reason === "silence" || reason === "session_cap") return { verdict: "warning", note: END_NOTE[reason] };
  const base = reason ? END_NOTE[reason] : "Terminó";
  return { verdict: "ok", note: row.reconnects > 0 ? `${base} · se reconectó ${row.reconnects} vez/veces sin perder la llamada` : base };
}

export async function getLiveSessionHealth(days = 30): Promise<LiveSessionHealth> {
  const empty: LiveSessionHealth = {
    available: true,
    days,
    sessions: 0,
    hours: 0,
    costUsd: 0,
    longestMinutes: 0,
    failed: 0,
    warnings: 0,
    reconnects: 0,
    rows: [],
  };
  let rows: (typeof liveListenSessions.$inferSelect)[];
  try {
    rows = await db
      .select()
      .from(liveListenSessions)
      .where(gte(liveListenSessions.startedAt, new Date(Date.now() - days * 24 * 60 * 60_000)))
      .orderBy(desc(liveListenSessions.startedAt))
      .limit(200);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const missing = /live_listen_sessions/.test(message) && /does not exist/.test(message);
    return {
      ...empty,
      available: false,
      error: missing
        ? "Falta crear la tabla: corre `pnpm db:migrate 0051` una vez."
        : `No se pudo leer el historial: ${message.slice(0, 160)}`,
    };
  }

  const now = Date.now();
  const out: LiveSessionRow[] = rows.map((row) => ({
    id: row.id,
    startedAt: row.startedAt.toISOString(),
    minutes: Math.round(row.listenedMs / 60_000),
    lob: row.lob,
    language: row.language,
    surface: row.surface,
    endReason: row.endReason as LiveStopReason | null,
    reconnects: row.reconnects,
    drops: row.drops,
    longestDeafSec: Math.round(row.longestDeafMs / 1000),
    objectionsFired: row.objectionsFired,
    heardAudio: row.heardAudio,
    lastError: row.lastError,
    ...classify(row, now),
  }));

  const hours = rows.reduce((sum, r) => sum + r.listenedMs, 0) / 3_600_000;
  return {
    ...empty,
    sessions: out.length,
    hours,
    costUsd: hours * LIVE_SCRIBE_USD_PER_HOUR,
    longestMinutes: out.reduce((m, r) => Math.max(m, r.minutes), 0),
    failed: out.filter((r) => r.verdict === "failed").length,
    warnings: out.filter((r) => r.verdict === "warning").length,
    reconnects: out.reduce((sum, r) => sum + r.reconnects, 0),
    rows: out,
  };
}
