"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";

/** Submit button that says it's working: reading every platform takes a few seconds. */
export function RefreshButton({ className, label = "Actualizar números" }: { className: string; label?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className={`${className} disabled:opacity-60`}>{pending ? "Consultando las redes…" : label}</button>;
}

/** Reconnect one platform asking also for its statistics (or comments) permission. The current connection stays until Isaac accepts. */
export function StatsButton({ platform, label, className, ask = "stats" }: { platform: string; label: string; className: string; ask?: "stats" | "comments" }) {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  async function go() {
    setState("loading");
    try {
      const r = await fetch(`/api/admin/social-publishing/oauth/${platform}?${ask}=1`);
      const d = (await r.json()) as { url?: string };
      if (!r.ok || !d.url) throw new Error();
      window.location.href = d.url;
    } catch { setState("error"); }
  }
  return <button type="button" onClick={go} disabled={state === "loading"} className={`${className} disabled:opacity-60`}>{state === "loading" ? "Abriendo…" : state === "error" ? "No se pudo abrir: intenta otra vez" : label}</button>;
}
