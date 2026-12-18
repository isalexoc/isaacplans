"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, CircleAlert, Link2Off, Search, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { PRODUCT_LABELS } from "@/lib/live-profile/profile";
import type { ProfileSummary } from "@/lib/live-profile/store";

/**
 * /admin/client-profiles — every client profile learned on calls, newest first, searchable by name,
 * state, condition or medication. A row opens the full profile, where it can be edited, linked to a
 * CRM contact, written to the CRM as a note, or deleted.
 */

function when(iso: string): string {
  return new Date(iso).toLocaleString("es-US", {
    timeZone: "America/New_York",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function CrmBadge({ p }: { p: ProfileSummary }) {
  if (!p.contactId) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
        <Link2Off className="h-3.5 w-3.5" /> Sin vincular
      </span>
    );
  }
  if (!p.crmSyncedAt) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
        <CircleAlert className="h-3.5 w-3.5" /> Vinculado, sin nota
      </span>
    );
  }
  if (p.crmOutdated) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
        <CircleAlert className="h-3.5 w-3.5" /> Cambios sin guardar en el CRM
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
      <CheckCircle2 className="h-3.5 w-3.5" /> En el CRM
    </span>
  );
}

export default function ClientProfilesList({ profiles, error }: { profiles: ProfileSummary[]; error: string | null }) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
    if (!q) return profiles;
    return profiles.filter((p) =>
      [p.name, p.state ?? "", ...p.conditions, ...p.medications]
        .join(" ")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .includes(q)
    );
  }, [profiles, query]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Perfiles de clientes</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500 dark:text-slate-400">
            Lo que se aprendió de cada cliente en las llamadas (edad, estado, salud, estatus, lo que busca). Se guarda
            cifrado y solo tú lo ves. Abre uno para corregirlo, vincularlo a un contacto o guardarlo en el CRM como nota.
          </p>
        </div>
        <label className="flex w-full max-w-xs items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-900">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nombre, estado, condición o medicamento"
            className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
        </label>
      </div>

      {error && (
        <p className="mt-6 rounded-xl bg-red-50 px-5 py-4 text-sm text-red-900 dark:bg-red-500/10 dark:text-red-200">{error}</p>
      )}

      {!error && profiles.length === 0 && (
        <p className="mt-6 rounded-xl bg-slate-100 px-5 py-4 text-sm text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
          Todavía no hay perfiles. Se crean solos en /presentations cuando el cliente empieza a dar datos con «Escuchar
          objeciones» activado, o cuando agregas un dato a mano en «Perfil del cliente».
        </p>
      )}

      {shown.length > 0 && (
        <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2 font-semibold">Cliente</th>
                <th className="px-4 py-2 font-semibold">Edad</th>
                <th className="px-4 py-2 font-semibold">Estado</th>
                <th className="px-4 py-2 font-semibold">Busca</th>
                <th className="px-4 py-2 font-semibold">Salud</th>
                <th className="px-4 py-2 font-semibold">CRM</th>
                <th className="px-4 py-2 font-semibold">Actualizado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {shown.map((p) => (
                <tr key={p.id} className="bg-white transition-colors hover:bg-slate-50 dark:bg-slate-900/40 dark:hover:bg-slate-800/60">
                  <td className="px-4 py-2">
                    <Link
                      href={`/es/admin/client-profiles/${p.id}`}
                      className="inline-flex items-center gap-1.5 font-semibold text-[#0077B6] hover:underline dark:text-[#4FC3E8]"
                    >
                      <UserRound className="h-3.5 w-3.5" />
                      {p.name || "Sin nombre"}
                    </Link>
                    <span className="ml-2 text-xs text-slate-400">{p.facts} datos</span>
                  </td>
                  <td className="px-4 py-2 tabular-nums text-slate-700 dark:text-slate-300">{p.age ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-700 dark:text-slate-300">{p.state ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-700 dark:text-slate-300">
                    {p.products.length ? p.products.map((x) => PRODUCT_LABELS[x].es).join(", ") : "—"}
                  </td>
                  <td className={cn("max-w-[16rem] truncate px-4 py-2 text-slate-700 dark:text-slate-300")} title={p.conditions.join(", ")}>
                    {p.conditions.length ? p.conditions.join(", ") : "—"}
                  </td>
                  <td className="px-4 py-2">
                    <CrmBadge p={p} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-slate-500 dark:text-slate-400">{when(p.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {profiles.length > 0 && shown.length === 0 && (
        <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">Ningún perfil coincide con «{query}».</p>
      )}
    </main>
  );
}
