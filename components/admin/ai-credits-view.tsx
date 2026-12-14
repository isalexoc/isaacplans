import type { CreditReport, CreditStatus } from "@/lib/ai-credits/providers";
import type { LiveSessionHealth, LiveSessionVerdict } from "@/lib/live-objections/health";

// Light: pale chip + tinted border. Dark: deep translucent chip, dim border, so a card never glows on the dark page.
const STATUS: Record<CreditStatus, { label: string; chip: string; ring: string; bar: string }> = {
  ok: {
    label: "Bien",
    chip: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
    ring: "border-emerald-200 dark:border-emerald-500/25",
    bar: "bg-emerald-500",
  },
  low: {
    label: "Recarga pronto",
    chip: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
    ring: "border-amber-300 dark:border-amber-500/40",
    bar: "bg-amber-500",
  },
  empty: {
    label: "Sin créditos",
    chip: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
    ring: "border-red-300 dark:border-red-500/45",
    bar: "bg-red-500",
  },
  error: {
    label: "No se pudo revisar",
    chip: "bg-slate-200 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
    ring: "border-slate-200 dark:border-slate-600/50",
    bar: "bg-slate-400",
  },
  manual: {
    label: "Revisar en su página",
    chip: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
    ring: "border-sky-200 dark:border-sky-500/25",
    bar: "bg-sky-500",
  },
  not_configured: {
    label: "Sin conectar",
    chip: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-400",
    ring: "border-slate-200 dark:border-slate-700/60",
    bar: "bg-slate-300 dark:bg-slate-500",
  },
};
/** Secondary button (outline) in both themes. */
const OUTLINE = "border border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800";
const ORDER: CreditStatus[] = ["empty", "low", "error", "manual", "ok", "not_configured"];

function Card({ r }: { r: CreditReport }) {
  const s = STATUS[r.status];
  const pct = r.meter && r.meter.limit > 0 ? Math.min(100, Math.round((r.meter.used / r.meter.limit) * 100)) : null;
  return (
    <div className={`flex flex-col rounded-xl border-2 bg-white p-5 shadow-sm dark:bg-slate-900/60 dark:shadow-none ${s.ring}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{r.name}</h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{r.usedFor}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${s.chip}`}>{s.label}</span>
      </div>
      <p className="mt-4 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">{r.headline}</p>
      {pct !== null && (
        <div className="mt-3">
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div className={`h-full ${s.bar}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{pct}% usado</p>
        </div>
      )}
      {r.detail && <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{r.detail}</p>}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        {r.topUpUrl && (
          <a href={r.topUpUrl} target="_blank" rel="noopener noreferrer"
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${r.status === "empty" || r.status === "low" ? "bg-[#0077B6] text-white hover:bg-[#00639a]" : OUTLINE}`}>
            Recargar
          </a>
        )}
        {r.consoleUrl && r.consoleUrl !== r.topUpUrl && (
          <a href={r.consoleUrl} target="_blank" rel="noopener noreferrer" className={`rounded-lg px-3 py-2 text-sm ${OUTLINE}`}>
            Ver uso
          </a>
        )}
      </div>
    </div>
  );
}

/** The credits dashboard body. `refresh` is the server action behind «Revisar ahora» (omitted in previews). */
export function AiCreditsView({ reports: raw, live, refresh }: { reports: CreditReport[]; live?: LiveSessionHealth; refresh?: () => Promise<void> }) {
  const reports = [...raw].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const needs = reports.filter((r) => r.status === "empty" || r.status === "low");
  const checked = reports.reduce((m, r) => (r.checkedAt > m ? r.checkedAt : m), "");
  const when = checked ? new Date(checked).toLocaleString("es-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", day: "numeric", month: "short" }) : "";

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Créditos de IA</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Saldo de cada herramienta y cuándo recargar. Revisado {when} (hora del Este).</p>
        </div>
        <form action={refresh}>
          <button type="submit" className={`rounded-lg bg-white px-4 py-2 text-sm font-semibold dark:bg-transparent ${OUTLINE}`}>
            Revisar ahora
          </button>
        </form>
      </div>

      <div className={`mt-6 rounded-xl px-5 py-4 text-sm font-medium ${needs.length
        ? "bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-1 dark:ring-amber-500/25"
        : "bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-1 dark:ring-emerald-500/25"}`}>
        {needs.length
          ? `${needs.length === 1 ? "Una herramienta necesita" : `${needs.length} herramientas necesitan`} recarga: ${needs.map((r) => r.name).join(", ")}.`
          : "Todas las herramientas tienen saldo."}
      </div>

      <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">
        ¿Hasta cuándo alcanzan Gemini y Claude para la serie diaria? La proyección por episodio está en{" "}
        <a href="/es/admin/historias" className="font-semibold text-[#0077B6] underline dark:text-sky-400">Historias IUL</a>.
      </p>

      <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {reports.map((r) => <Card key={r.id} r={r} />)}
      </div>

      {live && <LiveListeningSection live={live} />}

      <p className="mt-8 text-xs text-slate-500 dark:text-slate-400">
        Gemini, OpenAI y Anthropic no dan el saldo exacto por su API: aquí se comprueba que la cuenta todavía funcione con una
        llamada mínima (cuesta una fracción de centavo) y el botón «Recargar» lleva a la página donde se ve el número.
      </p>
    </main>
  );
}

// ─── live objection listening: how it held up on real calls ──────────────────

const VERDICT: Record<LiveSessionVerdict, { label: string; chip: string }> = {
  ok: { label: "Bien", chip: STATUS.ok.chip },
  ongoing: { label: "En curso", chip: STATUS.manual.chip },
  warning: { label: "Revisar", chip: STATUS.low.chip },
  failed: { label: "Falló", chip: STATUS.empty.chip },
};
const SURFACE: Record<string, string> = { browser: "Pestaña", monitor: "Pantalla completa", window: "Ventana" };
const LOB: Record<string, string> = {
  iul: "IUL", finalExpense: "Gastos finales", aca: "ACA", dentalVision: "Dental/visión",
  hospitalIndemnity: "Indemnización hosp.", shortTermMedical: "Corto plazo",
};

function duration(minutes: number): string {
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

/** Whether live listening has lasted whole calls: the answer to "will it work on the next one?". */
function LiveListeningSection({ live }: { live: LiveSessionHealth }) {
  const banner = !live.available
    ? { tone: "amber", text: live.error ?? "No se pudo leer el historial." }
    : live.sessions === 0
      ? { tone: "slate", text: `Todavía no hay llamadas escuchadas en los últimos ${live.days} días con esta versión.` }
      : live.failed > 0
        ? { tone: "red", text: `${live.failed === 1 ? "1 sesión falló" : `${live.failed} sesiones fallaron`} en los últimos ${live.days} días. Mira la columna «Qué pasó».` }
        : live.warnings > 0
          ? { tone: "amber", text: `Ninguna falló, pero ${live.warnings === 1 ? "1 sesión necesita" : `${live.warnings} sesiones necesitan`} revisión.` }
          : { tone: "green", text: `Las ${live.sessions} sesiones de los últimos ${live.days} días aguantaron la llamada completa.` };
  const tone = {
    amber: "bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-1 dark:ring-amber-500/25",
    red: "bg-red-50 text-red-900 dark:bg-red-500/10 dark:text-red-200 dark:ring-1 dark:ring-red-500/25",
    green: "bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-1 dark:ring-emerald-500/25",
    slate: "bg-slate-100 text-slate-700 dark:bg-slate-800/60 dark:text-slate-300",
  }[banner.tone];

  const tiles = [
    { label: "Sesiones", value: live.sessions.toLocaleString("es-US") },
    { label: "Horas escuchadas", value: live.hours.toLocaleString("es-US", { maximumFractionDigits: 1 }) },
    { label: "Costo aproximado", value: `$${live.costUsd.toFixed(2)}` },
    { label: "Sesión más larga", value: duration(live.longestMinutes) },
    { label: "Reconexiones", value: live.reconnects.toLocaleString("es-US") },
  ];

  return (
    <section className="mt-10">
      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">Escucha en vivo: cómo le ha ido en las llamadas</h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        Cada vez que activas «Escuchar objeciones» en /presentations queda aquí cuánto duró, si se tuvo que reconectar y por
        qué terminó. No se guarda nada de lo que dijo el cliente.
      </p>
      <div className={`mt-4 rounded-xl px-5 py-4 text-sm font-medium ${tone}`}>{banner.text}</div>

      {live.available && live.sessions > 0 && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {tiles.map((t) => (
              <div key={t.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-700/60 dark:bg-slate-900/60">
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.label}</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">{t.value}</p>
              </div>
            ))}
          </div>

          <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2 font-semibold">Cuándo</th>
                  <th className="px-4 py-2 font-semibold">Duró</th>
                  <th className="px-4 py-2 font-semibold">Guion</th>
                  <th className="px-4 py-2 font-semibold">Compartió</th>
                  <th className="px-4 py-2 font-semibold">Tarjetas</th>
                  <th className="px-4 py-2 font-semibold">Qué pasó</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {live.rows.slice(0, 20).map((r) => (
                  <tr key={r.id} className="bg-white dark:bg-slate-900/40">
                    <td className="whitespace-nowrap px-4 py-2 text-slate-700 dark:text-slate-300">
                      {new Date(r.startedAt).toLocaleString("es-US", { timeZone: "America/New_York", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums text-slate-900 dark:text-slate-100">{duration(r.minutes)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-slate-700 dark:text-slate-300">
                      {(r.lob && LOB[r.lob]) || r.lob || "—"} {r.language ? `· ${r.language.toUpperCase()}` : ""}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-slate-700 dark:text-slate-300">{(r.surface && SURFACE[r.surface]) || "—"}</td>
                    <td className="px-4 py-2 tabular-nums text-slate-700 dark:text-slate-300">{r.objectionsFired}</td>
                    <td className="px-4 py-2">
                      <span className={`mr-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${VERDICT[r.verdict].chip}`}>{VERDICT[r.verdict].label}</span>
                      <span className="text-slate-700 dark:text-slate-300">{r.note}</span>
                      {r.lastError && r.verdict !== "ok" && (
                        <span className="mt-0.5 block font-mono text-[11px] text-slate-500 dark:text-slate-400">{r.lastError}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
