"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import type { Objection } from "@/lib/objections/types";
import type { LiveStore } from "@/lib/live-objections/store";
import {
  LiveListenerEngine,
  type ListenDiagnostics,
  type ListenEnded,
  type ListenHealth,
  type ListenStatus,
} from "@/lib/live-objections/engine";

/**
 * React bridge for the live objection listener. All of the capture, socket and health logic lives
 * in lib/live-objections/engine.ts (read its header for why it is built the way it is); this hook
 * only turns the engine's callbacks into state for PresentationsDashboard.
 *
 * Fast-changing values (audio level, "what it's hearing") are NOT React state here — they are
 * stores the dock and the diagnostics panel subscribe to, so the dashboard and its scripts do not
 * re-render several times a second for two hours.
 */

export type { ListenDiagnostics, ListenEnded, ListenHealth, ListenStatus };

export interface LiveSuggestion {
  objectionId: string;
  /** Distinct per fire, so a re-suggestion restarts the exit timer cleanly. */
  key: number;
}

interface UseLiveObjectionListenerArgs {
  objections: Objection[];
  lob: string;
  language: "en" | "es";
  enabled: boolean;
  /** Each finished client sentence, for the live client profile. */
  onClientSpeech?: (text: string, at: number) => void;
  /** Each finished sentence of the agent (only when his microphone is on), as profile context. */
  onAgentSpeech?: (text: string, at: number) => void;
  /** The shared screen is live / stopped (the client profile reads who is on the call from it). */
  onShareStarted?: (stream: MediaStream) => void;
  onShareEnded?: () => void;
}

export interface LiveObjectionListener {
  status: ListenStatus;
  /** True from the moment the share is live until it ends (connecting and reconnecting included). */
  isListening: boolean;
  startedAt: number | null;
  suggestion: LiveSuggestion | null;
  /** Why the last session ended, when it was not his own Stop. Cleared on the next start. */
  ended: ListenEnded | null;
  health: LiveStore<ListenHealth>;
  diagnostics: LiveStore<ListenDiagnostics>;
  /** captureMic: also transcribe the agent's own voice (second channel). */
  arm: (options?: { captureMic?: boolean }) => Promise<void>;
  stop: () => void;
  dismissSuggestion: () => void;
  dismissEnded: () => void;
}

export function useLiveObjectionListener({
  objections,
  lob,
  language,
  enabled,
  onClientSpeech,
  onAgentSpeech,
  onShareStarted,
  onShareEnded,
}: UseLiveObjectionListenerArgs): LiveObjectionListener {
  const onClientSpeechRef = useRef(onClientSpeech);
  const onAgentSpeechRef = useRef(onAgentSpeech);
  const onShareStartedRef = useRef(onShareStarted);
  const onShareEndedRef = useRef(onShareEnded);
  useEffect(() => {
    onClientSpeechRef.current = onClientSpeech;
    onAgentSpeechRef.current = onAgentSpeech;
    onShareStartedRef.current = onShareStarted;
    onShareEndedRef.current = onShareEnded;
  }, [onClientSpeech, onAgentSpeech, onShareStarted, onShareEnded]);

  const { getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  // The engine's callbacks outlive any single render, so what they match against comes from a
  // ref — otherwise switching product tabs mid-call would keep scoring the previous product.
  const matchCtxRef = useRef({ objections, lob, language });
  useEffect(() => {
    matchCtxRef.current = { objections, lob, language };
  }, [objections, lob, language]);

  const [status, setStatus] = useState<ListenStatus>("idle");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [suggestion, setSuggestion] = useState<LiveSuggestion | null>(null);
  const [ended, setEnded] = useState<ListenEnded | null>(null);
  const fireKeyRef = useRef(0);

  const [engine] = useState(
    () =>
      new LiveListenerEngine({
        getMatchContext: () => matchCtxRef.current,
        getAuthToken: async () => {
          try {
            return (await getTokenRef.current()) ?? null;
          } catch {
            return null;
          }
        },
        onState: ({ status: next, startedAt: at }) => {
          setStatus(next);
          setStartedAt(at);
          if (next === "idle" || next === "error") setSuggestion(null);
        },
        onSuggestion: (objectionId) => {
          fireKeyRef.current += 1;
          setSuggestion({ objectionId, key: fireKeyRef.current });
        },
        onEnded: setEnded,
        onClientSpeech: (text, at) => onClientSpeechRef.current?.(text, at),
        onAgentSpeech: (text, at) => onAgentSpeechRef.current?.(text, at),
        onShareStarted: (stream) => onShareStartedRef.current?.(stream),
        onShareEnded: () => onShareEndedRef.current?.(),
      })
  );

  useEffect(() => {
    // pagehide covers a reload and a tab close. There is deliberately NO visibilitychange handler:
    // he WILL switch to the call tab, and stopping on hidden would disarm him every time.
    const onPageHide = () => engine.stop("page_closed");
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      // Client-side navigation off /presentations. A no-op when nothing is armed, so React's
      // StrictMode double-mount in dev is safe.
      engine.dispose();
    };
  }, [engine]);

  const arm = useCallback(
    async (options?: { captureMic?: boolean }) => {
      if (!enabled) return;
      await engine.arm(options);
    },
    [engine, enabled]
  );
  const stop = useCallback(() => engine.stop("user"), [engine]);
  const dismissSuggestion = useCallback(() => setSuggestion(null), []);
  const dismissEnded = useCallback(() => setEnded(null), []);

  const isListening =
    status === "connecting" || status === "listening" || status === "reconnecting";

  return useMemo(
    () => ({
      status,
      isListening,
      startedAt,
      suggestion,
      ended,
      health: engine.health,
      diagnostics: engine.diagnostics,
      arm,
      stop,
      dismissSuggestion,
      dismissEnded,
    }),
    [status, isListening, startedAt, suggestion, ended, engine, arm, stop, dismissSuggestion, dismissEnded]
  );
}
