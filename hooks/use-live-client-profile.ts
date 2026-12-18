"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { LiveProfileController } from "@/lib/live-profile/controller";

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
