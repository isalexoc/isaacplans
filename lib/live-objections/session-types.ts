/**
 * The health report a live-listening session sends to the server: shared by the browser engine
 * (lib/live-objections/engine.ts) and the route that stores it. Numbers and reason codes only —
 * never transcript text, never anything the client said.
 */

/** Why a session ended. "user" is the only one that is not worth a second look. */
export const LIVE_STOP_REASONS = [
  "user", // he pressed Stop
  "share_ended", // Chrome's "Stop sharing", or the call tab was closed or navigated away
  "session_cap", // ran the maximum hours (LIVE_OBJECTIONS_MAX_SESSION_HOURS)
  "silence", // no sound at all for an hour: the call was over and the session forgotten
  "config", // switched off on the server, not configured, or the Scribe terms not accepted
  "audio_failed", // the browser's audio engine would not start or died
  "no_audio", // the share carried no audio (a Window share, or "share tab audio" unticked)
  "picker_failed", // Chrome would not open the share picker
  "unsupported", // not Chrome/Edge desktop over HTTPS
  "page_closed", // the presentations tab was closed or reloaded mid-session
  "unmount", // navigated away from /presentations inside the app
] as const;
export type LiveStopReason = (typeof LIVE_STOP_REASONS)[number];

/** Ends that mean the tool failed him, as opposed to him (or the call) ending it. */
export const LIVE_FAILURE_REASONS: ReadonlySet<LiveStopReason> = new Set([
  "config",
  "audio_failed",
  "no_audio",
  "picker_failed",
  "unsupported",
]);

export interface LiveSessionReport {
  /** Random per session, made in the browser. */
  id: string;
  event: "start" | "heartbeat" | "end";
  lob: string;
  language: "en" | "es";
  /** What was shared: "browser" (a tab), "monitor" (entire screen) or "window". */
  surface: string | null;
  /** Wall-clock since he armed it. */
  listenedMs: number;
  /** How much of that the transcription socket was actually open. */
  connectedMs: number;
  /** Longest single stretch it was deaf (reconnecting). */
  longestDeafMs: number;
  /** Times it had to open a new socket after the first one. */
  reconnects: number;
  /** Times a socket died under it (vendor close, dead network, no reply). */
  drops: number;
  objectionsFired: number;
  /** Any sound at all came through the share. False on a long session = wrong thing shared. */
  heardAudio: boolean;
  /** Last problem in plain words (vendor error type, HTTP status) — never transcript text. */
  lastError: string | null;
  endReason: LiveStopReason | null;
}
