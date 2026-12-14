import "server-only";

/**
 * Settings for live objection detection (ElevenLabs Scribe v2 Realtime speech-to-text).
 *
 * Sibling of lib/call-study/config.ts, which owns the BATCH side of the same vendor. They share
 * one API key and nothing else: the model ids are different and NOT interchangeable
 * (`scribe_v2` batch vs `scribe_v2_realtime` live), call-study owns a duration cost-guard that is
 * meaningless for a socket, and this module is the only one that mints browser-facing tokens.
 *
 * The key never reaches the browser. The browser gets a 15-minute single-use token instead,
 * exactly as it gets a short-lived Cloudinary signature in app/api/admin/call-study/sign/route.ts.
 */

export type LiveObjectionsConfig = {
  apiKey: string | null;
  /** Off unless explicitly switched on: this one opens a live audio stream to a paid vendor. */
  enabled: boolean;
  model: string;
  /** Verified: POST https://api.elevenlabs.io/v1/single-use-token/{token_type}. */
  tokenUrl: string;
  wsUrl: string;
  /**
   * Ceiling on one listening session, so a session left on overnight eventually ends. It is NOT a
   * cost guard any more: an IUL sale runs up to two hours, and Isaac's rule is that the listener must
   * last the whole call whatever it costs (Scribe realtime is $0.22 an hour, silence included).
   *
   * Hours, and a different variable from the old LIVE_OBJECTIONS_MAX_SESSION_MINUTES on purpose:
   * that one was set to 60 in Vercel and cut every long call at the hour. Renaming retires that value
   * without anyone having to remember to change it.
   */
  maxSessionMinutes: number;
};

const DEFAULT_MODEL = "scribe_v2_realtime";
const DEFAULT_TOKEN_URL = "https://api.elevenlabs.io/v1/single-use-token/realtime_scribe";
const DEFAULT_WS_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const DEFAULT_MAX_SESSION_HOURS = 6;
/** Never below this, whatever the env says: a two-hour IUL sale plus a long warm-up. */
const MIN_MAX_SESSION_HOURS = 3;

/** Scribe v2 Realtime list price, per hour of audio sent (silence counts). For estimates only. */
export const LIVE_SCRIBE_USD_PER_HOUR = 0.22;

export function getLiveObjectionsConfig(): LiveObjectionsConfig {
  const parsedHours = Number(process.env.LIVE_OBJECTIONS_MAX_SESSION_HOURS);
  const hours =
    Number.isFinite(parsedHours) && parsedHours > 0
      ? Math.max(MIN_MAX_SESSION_HOURS, parsedHours)
      : DEFAULT_MAX_SESSION_HOURS;
  return {
    apiKey: process.env.ELEVENLABS_API_KEY?.trim() || null,
    enabled: process.env.LIVE_OBJECTIONS_ENABLED === "true",
    model: process.env.ELEVENLABS_REALTIME_STT_MODEL?.trim() || DEFAULT_MODEL,
    tokenUrl: process.env.ELEVENLABS_REALTIME_TOKEN_URL?.trim() || DEFAULT_TOKEN_URL,
    wsUrl: process.env.ELEVENLABS_REALTIME_STT_URL?.trim() || DEFAULT_WS_URL,
    maxSessionMinutes: Math.round(hours * 60),
  };
}

/** Both must hold: a key to mint tokens with, and the flag deliberately switched on. */
export function isLiveObjectionsConfigured(
  config: LiveObjectionsConfig = getLiveObjectionsConfig()
): boolean {
  return Boolean(config.apiKey) && config.enabled;
}

/**
 * Mints one single-use realtime token. Shared by the browser's token route and the AI credits
 * probe, so both prove exactly the same thing. Throws a short, key-free message on failure.
 */
export async function mintRealtimeToken(config: LiveObjectionsConfig): Promise<string> {
  if (!config.apiKey) throw new Error("ELEVENLABS_API_KEY is not set");
  const res = await fetch(config.tokenUrl, {
    method: "POST",
    headers: { "xi-api-key": config.apiKey },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) {
    // A 401 means the key is wrong; a 403 usually means the Scribe terms are not accepted.
    console.error(`[live-objections] token rejected (${res.status}):`, text.slice(0, 300));
    throw new Error(`ElevenLabs refused the token request (${res.status}).`);
  }
  let token: unknown = null;
  try {
    token = (JSON.parse(text) as { token?: unknown }).token;
  } catch {
    /* fall through */
  }
  if (typeof token !== "string" || !token) throw new Error("ElevenLabs returned no token.");
  return token;
}
