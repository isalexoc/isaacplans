import type { CreditReport, CreditStatus } from "@/lib/ai-credits/providers";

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
export function AiCreditsView({ reports: raw, refresh }: { reports: CreditReport[]; refresh?: () => Promise<void> }) {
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

      <p className="mt-8 text-xs text-slate-500 dark:text-slate-400">
        Gemini, OpenAI y Anthropic no dan el saldo exacto por su API: aquí se comprueba que la cuenta todavía funcione con una
        llamada mínima (cuesta una fracción de centavo) y el botón «Recargar» lleva a la página donde se ve el número.
      </p>
    </main>
  );
}
