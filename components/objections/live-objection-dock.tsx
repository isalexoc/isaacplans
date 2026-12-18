"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Headphones, MessageCircleQuestion, Mic, MicOff, Square, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  OBJECTION_TYPE_BADGE,
  OBJECTION_TYPE_LABELS,
  objectionTitle,
  type Objection,
} from "@/lib/objections/types";
import type { ScriptLang } from "@/components/presentation-scripts/script-portable-text";
import type { ListenEnded, ListenHealth, ListenStatus } from "@/hooks/use-live-objection-listener";
import type { LiveStore } from "@/lib/live-objections/store";
import { ELEVENLABS_TOP_UP_URL, END_COPY } from "@/components/objections/live-listen-copy";

/**
 * Where a live suggestion appears, and the proof that listening is actually working.
 *
 * Bottom-right, fixed, ~22rem: out of the reading column entirely, so it can never cover the
 * sentence being read aloud. It is a polite live region, NOT a dialog — no focus trap, no
 * autofocus, nothing that steals the caret. A wrong suggestion costs exactly one glance.
 *
 * z-40 keeps it under ObjectionAnswerDialog (z-50), so opening the answer covers the dock.
 *
 * The pill is mounted for the whole session and says, at a glance, which of three states it is in
 * — listening (with a meter that moves when the client talks), reconnecting, or stopped — because
 * "it sometimes doesn't work" was mostly a session that had ended or gone deaf with nothing on
 * screen saying so. A session that ends mid-call leaves a red notice here until he dismisses it.
 */

export const SUGGESTION_TTL_MS = 12_000;
/** After this long with no sound at all, suggest the share may be the wrong thing. */
const NO_SOUND_HINT_MS = 45_000;

interface LiveObjectionDockProps {
  status: ListenStatus;
  listening: boolean;
  startedAt: number | null;
  health: LiveStore<ListenHealth>;
  ended: ListenEnded | null;
  objection: Objection | null;
  suggestionKey: number | null;
  language: ScriptLang;
  onOpen: (id: string) => void;
  onDismiss: () => void;
  onStop: () => void;
  onRestart: () => void;
  onDismissEnded: () => void;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function formatElapsed(startedAt: number | null, now: number): string {
  if (!startedAt) return "0:00";
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const COPY = {
  en: {
    suggestion: "Sounds like an objection",
    dismiss: "Dismiss",
    open: "Open the rebuttal",
    listening: "Listening",
    connecting: "Connecting…",
    reconnecting: "Reconnecting…",
    stop: "Stop",
    hearing: "Hearing the client",
    micOn: "Your voice is included too (for short answers in the client profile)",
    micDenied: "Chrome did not allow the microphone: listening to the client only",
    quiet: "Client quiet",
    noSound:
      "No sound from what you shared yet. If the call has started, Stop and share again — CRM: the call tab with tab audio; Kixie or another dialer: Entire Screen with system audio.",
    noCredit: "ElevenLabs is out of credit. Top up and it reconnects by itself.",
    topUp: "Top up",
    restart: "Start again",
    stopped: "Listening stopped",
  },
  es: {
    suggestion: "Suena a una objeción",
    dismiss: "Descartar",
    open: "Abrir la respuesta",
    listening: "Escuchando",
    connecting: "Conectando…",
    reconnecting: "Reconectando…",
    stop: "Parar",
    hearing: "Oyendo al cliente",
    micOn: "También se escucha tu voz (para las respuestas cortas del perfil)",
    micDenied: "Chrome no permitió el micrófono: solo se escucha al cliente",
    quiet: "Cliente en silencio",
    noSound:
      "Todavía no llega sonido de lo que compartiste. Si la llamada ya empezó, para y comparte otra vez — CRM: la pestaña de la llamada con su audio; Kixie u otro marcador: Pantalla completa con audio del sistema.",
    noCredit: "ElevenLabs se quedó sin crédito. Recarga y se reconecta solo.",
    topUp: "Recargar",
    restart: "Empezar de nuevo",
    stopped: "Se dejó de escuchar",
  },
} as const;

export default function LiveObjectionDock({
  status,
  listening,
  startedAt,
  health,
  ended,
  objection,
  suggestionKey,
  language,
  onOpen,
  onDismiss,
  onStop,
  onRestart,
  onDismissEnded,
}: LiveObjectionDockProps) {
  const reduceMotion = useReducedMotion();
  const t = COPY[language];

  useEffect(() => {
    if (!objection) return;
    const id = setTimeout(onDismiss, SUGGESTION_TTL_MS);
    return () => clearTimeout(id);
  }, [objection, suggestionKey, onDismiss]);

  const showEnded = !listening && Boolean(ended?.midCall);
  if (!listening && !showEnded) return null;

  const title = objection ? objectionTitle(objection, language) : "";
  const typeLabel = objection
    ? (OBJECTION_TYPE_LABELS[objection.objectionType]?.[language] ?? "")
    : "";

  return (
    <div
      className="pointer-events-none fixed inset-x-3 bottom-3 z-40 flex flex-col items-end gap-2 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-[22rem]"
      role="status"
      aria-live="polite"
    >
      <AnimatePresence>
        {listening && objection && (
          <motion.div
            key={suggestionKey ?? "suggestion"}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className={cn(
              "pointer-events-auto w-full overflow-hidden rounded-xl border-2 shadow-lg",
              "border-[#0077B6] bg-white",
              "dark:border-[#00B4D8] dark:bg-slate-900"
            )}
          >
            <div className="flex items-start gap-2 px-4 pt-3">
              <span className="text-[11px] font-bold uppercase tracking-wide text-[#0077B6] dark:text-[#4FC3E8]">
                {t.suggestion}
              </span>
              <button
                type="button"
                onClick={onDismiss}
                aria-label={t.dismiss}
                className="-mr-1 -mt-1 ml-auto rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => onOpen(objection._id)}
              className="flex w-full flex-col items-start gap-2 px-4 pb-3 pt-1 text-left transition-colors hover:bg-[#0077B6]/[0.04] dark:hover:bg-[#00B4D8]/[0.08]"
            >
              <span className="text-base font-semibold leading-snug text-slate-900 dark:text-slate-50">
                &ldquo;{title}&rdquo;
              </span>
              <span className="flex items-center gap-2">
                <span
                  className={cn(
                    "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide",
                    OBJECTION_TYPE_BADGE[objection.objectionType]
                  )}
                >
                  {typeLabel}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0077B6] dark:text-[#4FC3E8]">
                  <MessageCircleQuestion className="h-3.5 w-3.5" />
                  {t.open}
                </span>
              </span>
            </button>

            {/* Time left, drawn rather than counted: he should never have to read a number. */}
            <motion.div
              key={`bar-${suggestionKey ?? 0}`}
              className="h-1 origin-left bg-[#00B4D8]"
              initial={{ scaleX: 1 }}
              animate={{ scaleX: 0 }}
              transition={{ duration: SUGGESTION_TTL_MS / 1000, ease: "linear" }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {listening ? (
        <ListeningPill
          status={status}
          startedAt={startedAt}
          health={health}
          language={language}
          onStop={onStop}
          reduceMotion={Boolean(reduceMotion)}
        />
      ) : (
        ended && (
          <div className="pointer-events-auto w-full rounded-xl border-2 border-rose-400 bg-rose-50 px-4 py-3 shadow-lg dark:border-rose-500/60 dark:bg-rose-950/80">
            <div className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700 dark:text-rose-300" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-wide text-rose-800 dark:text-rose-200">
                  {t.stopped}
                </p>
                <p className="mt-0.5 text-sm leading-snug text-rose-900 dark:text-rose-100">
                  {END_COPY[ended.reason][language]}
                </p>
                {ended.detail && (
                  <p className="mt-1 break-words font-mono text-[10px] text-rose-700/80 dark:text-rose-300/70">
                    {ended.detail}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onDismissEnded}
                aria-label={t.dismiss}
                className="-mr-1 -mt-1 rounded p-1 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {ended.reason !== "config" && (
              <button
                type="button"
                onClick={onRestart}
                className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 dark:bg-rose-500 dark:text-rose-950 dark:hover:bg-rose-400"
              >
                <Headphones className="h-3.5 w-3.5" />
                {t.restart}
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}

function ListeningPill({
  status,
  startedAt,
  health,
  language,
  onStop,
  reduceMotion,
}: {
  status: ListenStatus;
  startedAt: number | null;
  health: LiveStore<ListenHealth>;
  language: ScriptLang;
  onStop: () => void;
  reduceMotion: boolean;
}) {
  const t = COPY[language];
  const h = useSyncExternalStore(health.subscribe, health.get, health.get);
  const now = useNow(true);
  const elapsed = formatElapsed(startedAt, now);

  const live = status === "listening";
  const label = live ? t.listening : status === "connecting" ? t.connecting : t.reconnecting;
  const showNoSound =
    live && !h.heardAnything && startedAt !== null && now - startedAt > NO_SOUND_HINT_MS;

  return (
    <div className="pointer-events-auto flex w-full flex-col items-end gap-1.5">
      {h.outOfCredit && (
        <div className="w-full rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-500/50 dark:bg-rose-950/70 dark:text-rose-100">
          {t.noCredit}{" "}
          <a
            href={ELEVENLABS_TOP_UP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-bold underline"
          >
            {t.topUp}
          </a>
        </div>
      )}
      {showNoSound && (
        <div className="w-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-snug text-amber-900 dark:border-amber-500/50 dark:bg-amber-950/70 dark:text-amber-100">
          {t.noSound}
        </div>
      )}

      <div
        className={cn(
          "flex items-center gap-2 rounded-full border px-3 py-1.5 shadow-sm",
          live
            ? "border-rose-300 bg-rose-50 dark:border-rose-500/50 dark:bg-rose-950/60"
            : "border-amber-300 bg-amber-50 dark:border-amber-500/50 dark:bg-amber-950/60"
        )}
      >
        <motion.span
          aria-hidden
          className={cn(
            "h-2.5 w-2.5 shrink-0 rounded-full",
            live ? "bg-rose-600 dark:bg-rose-400" : "bg-amber-500 dark:bg-amber-400"
          )}
          animate={reduceMotion ? undefined : { opacity: [1, 0.25, 1] }}
          transition={{ duration: live ? 1.6 : 0.8, repeat: Infinity, ease: "easeInOut" }}
        />
        <span
          className={cn(
            "text-xs font-bold uppercase tracking-wide",
            live ? "text-rose-800 dark:text-rose-200" : "text-amber-800 dark:text-amber-200"
          )}
        >
          {label}
        </span>
        {live && <LevelMeter level={h.level} hearing={h.hearing} language={language} />}
        {h.mic === "on" && (
          <span title={t.micOn} aria-label={t.micOn} className="text-rose-700/70 dark:text-rose-300/70">
            <Mic className="h-3 w-3" />
          </span>
        )}
        {h.mic === "denied" && (
          <span title={t.micDenied} aria-label={t.micDenied} className="text-amber-600 dark:text-amber-400">
            <MicOff className="h-3 w-3" />
          </span>
        )}
        <span
          className={cn(
            "text-xs tabular-nums",
            live ? "text-rose-700/80 dark:text-rose-300/80" : "text-amber-700/80 dark:text-amber-300/80"
          )}
        >
          {elapsed}
        </span>
        <button
          type="button"
          onClick={onStop}
          className="ml-1 inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-1 text-xs font-bold text-white transition-colors hover:bg-rose-700 dark:bg-rose-500 dark:text-rose-950 dark:hover:bg-rose-400"
        >
          <Square className="h-3 w-3 fill-current" />
          {t.stop}
        </button>
      </div>

      {!live && h.problem && (
        <p className="max-w-full truncate font-mono text-[10px] text-amber-800/80 dark:text-amber-300/70">
          {h.problem}
        </p>
      )}
    </div>
  );
}

/** Five bars that move with the client's voice: proof the right audio is coming through. */
function LevelMeter({
  level,
  hearing,
  language,
}: {
  level: number;
  hearing: boolean;
  language: ScriptLang;
}) {
  // Speech peaks on a phone line sit around 0.05-0.5; a square root spreads that over the bars.
  const lit = Math.min(5, Math.ceil(Math.sqrt(Math.min(1, level * 2)) * 5));
  const label = hearing ? COPY[language].hearing : COPY[language].quiet;
  return (
    <span className="flex h-3 items-end gap-[2px]" title={label} aria-label={label}>
      {[1, 2, 3, 4, 5].map((bar) => (
        <span
          key={bar}
          className={cn(
            "w-[3px] rounded-sm transition-[height] duration-150",
            bar <= lit ? "bg-emerald-500 dark:bg-emerald-400" : "bg-rose-200 dark:bg-rose-800"
          )}
          style={{ height: `${bar * 20}%` }}
        />
      ))}
    </span>
  );
}
