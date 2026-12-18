"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { LiveProfileController } from "@/lib/live-profile/controller";
import { CallerWatcher } from "@/lib/live-profile/caller-watch";

/**
 * One live client profile controller for the presentations page (lib/live-profile/controller.ts).
 * Its state is a store the panel subscribes to, so a new fact re-renders the card, not the scripts.
 */
export function useLiveClientProfile({ language, lob }: { language: "en" | "es"; lob: string }): LiveProfileController {
  const { getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  const contextRef = useRef({ language, lob });
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);
  useEffect(() => {
    contextRef.current = { language, lob };
  }, [language, lob]);

  const [controller] = useState(
    () =>
      new LiveProfileController({
        getAuthToken: async () => {
          try {
            return (await getTokenRef.current()) ?? null;
          } catch {
            return null;
          }
        },
        getContext: () => contextRef.current,
      })
  );

  useEffect(() => {
    // Last chance to save what was learned if the tab is closed mid-call.
    const onPageHide = () => void controller.saveNow();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      void controller.saveNow();
    };
  }, [controller]);

  return controller;
}

/** The screen watcher that finds who is on the call (lib/live-profile/caller-watch.ts). */
export function useCallerWatcher(controller: LiveProfileController): CallerWatcher {
  const { getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);
  const [watcher] = useState(
    () =>
      new CallerWatcher(controller, async () => {
        try {
          return (await getTokenRef.current()) ?? null;
        } catch {
          return null;
        }
      })
  );
  useEffect(() => () => watcher.stop(), [watcher]);
  return watcher;
}
