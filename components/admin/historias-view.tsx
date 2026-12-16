import { Fragment } from "react";
import type { SeriesProjection, ProviderRunway } from "@/lib/historias/projection";
import type { MetricRow } from "@/lib/historias/metrics";
import { rankEpisodes, type RankBy } from "@/lib/historias/ranking";
import { PlatformTiles, ResultsSection } from "./historias-metrics";
import type { LastRun, LedgerEntry, PlatformResult } from "@/lib/historias/store";

type Control = { paused: boolean; pausedAt: Date | null; pausedBy: string | null; lastRun: LastRun | null };
type Props = {
  projection: SeriesProjection;
  control: Control;
  ledger: LedgerEntry[];
  metrics: { latest: MetricRow[]; previous: MetricRow[] };
  rankBy?: RankBy;
  refreshMetrics?: () => Promise<void>;
  togglePause?: (fd: FormData) => Promise<void>;
  recordCredit?: (fd: FormData) => Promise<void>;
};

const TZ = "America/New_York";
const money = (n: number) => n.toLocaleString("es-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (d: Date | string) => new Date(d).toLocaleString("es-US", { timeZone: TZ, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-US", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const todayNY = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const CARD = "rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700/70 dark:bg-slate-900/60 dark:shadow-none";
const MUTED = "text-slate-500 dark:text-slate-400";
const STRONG = "text-slate-900 dark:text-slate-100";
const INPUT = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100";

const STATUS: Record<string, { label: string; cls: string }> = {
  producing: { label: "En producción", cls: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" },
  ready: { label: "Lista", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  published: { label: "Publicada", cls: "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300" },
  held: { label: "Retenida", cls: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" },
  failed: { label: "Falló", cls: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" },
};
const RUNWAY: Record<ProviderRunway["status"], { label: string; ring: string; chip: string }> = {
  ok: { label: "Alcanza", ring: "border-emerald-200 dark:border-emerald-500/25", chip: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  low: { label: "Recarga pronto", ring: "border-amber-300 dark:border-amber-500/40", chip: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" },
  empty: { label: "Sin saldo", ring: "border-red-300 dark:border-red-500/45", chip: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" },
  unknown: { label: "Registra tu saldo", ring: "border-slate-200 dark:border-slate-700/60", chip: "bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-300" },
};

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className={CARD}>
      <p className={`text-xs font-semibold uppercase tracking-wide ${MUTED}`}>{label}</p>
      <p className={`mt-2 text-2xl font-bold tracking-tight ${STRONG}`}>{value}</p>
      {sub && <p className={`mt-1 text-sm ${MUTED}`}>{sub}</p>}
    </div>
  );
}

function RunwayCard({ r }: { r: ProviderRunway }) {
  const s = RUNWAY[r.status];
  return (
    <div className={`flex flex-col rounded-xl border-2 bg-white p-5 shadow-sm dark:bg-slate-900/60 dark:shadow-none ${s.ring}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className={`text-lg font-semibold ${STRONG}`}>{r.label}</h3>
          <p className={`text-sm ${MUTED}`}>{r.usedFor}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${s.chip}`}>{s.label}</span>
      </div>
      {r.balanceUsd === null ? (
        <p className={`mt-4 text-sm ${MUTED}`}>Todavía no sé cuánto saldo tiene. Mira el saldo en su página y regístralo abajo: desde ahí resto lo que gasta la serie.</p>
      ) : (
        <>
          <p className={`mt-4 text-3xl font-bold tracking-tight ${STRONG}`}>≈ {money(Math.max(0, r.balanceUsd))}</p>
          <p className={`mt-1 text-sm ${MUTED}`}>Estimado: saldo registrado {r.asOf ? when(r.asOf) : ""}, menos {money(r.spentSinceUsd)} gastados desde entonces.</p>
          <p className={`mt-3 text-base font-semibold ${STRONG}`}>
            Alcanza para ~{r.episodesLeft} episodio{r.episodesLeft === 1 ? "" : "s"}{r.lastsUntil ? ` (hasta el ${day(r.lastsUntil)})` : ""}
          </p>
        </>
      )}
      <p className={`mt-2 text-sm ${MUTED}`}>
        {money(r.perEpisodeUsd)} por episodio {r.perEpisodeFromData ? "(promedio real)" : "(estimado: todavía hay pocos datos)"}
      </p>
      <div className="mt-auto pt-4">
        <a href={r.topUpUrl} target="_blank" rel="noopener noreferrer" className="inline-block rounded-lg bg-[#0077B6] px-3 py-2 text-sm font-semibold text-white hover:bg-[#00639a]">
          Ver saldo / recargar
        </a>
      </div>
    </div>
  );
}

/** The Historias IUL dashboard body (server-rendered; the two forms post to server actions). */
export function HistoriasView({ projection: p, control, ledger, metrics, rankBy = "puntos", togglePause, recordCredit, refreshMetrics }: Props) {
  const today = todayNY();
  const ranked = rankEpisodes(p.episodes, metrics.latest, metrics.previous, today, rankBy);
  const byId = new Map(ranked.map((r) => [r.id, r]));
  const upcoming = p.episodes.filter((e) => e.status === "ready" && (e.airDate ?? "") >= today).sort((a, b) => (a.airDate ?? "").localeCompare(b.airDate ?? ""));
  const next = upcoming[0];
  const producing = p.episodes.find((e) => e.status === "producing");
  const last = control.lastRun;
  const stale = !!last && Date.now() - new Date(last.endedAt ?? last.startedAt).getTime() > 30 * 3600e3;
  const warn = p.runway.filter((r) => r.status === "low" || r.status === "empty");

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className={`text-2xl font-bold ${STRONG}`}>Historias IUL</h1>
          <p className={`mt-1 text-sm ${MUTED}`}>Un episodio nuevo cada día: se hace solo en tu computadora y se publica a las 9:00 PM (Threads y Google a las 12:00 PM), hora de Nueva York.</p>
        </div>
        <form action={togglePause} className="flex items-center gap-3">
          <span className={`rounded-full px-3 py-1 text-sm font-semibold ${control.paused ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" : "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"}`}>
            {control.paused ? "En pausa" : "Activa"}
          </span>
          <input type="hidden" name="paused" value={control.paused ? "false" : "true"} />
          <button type="submit" className={`rounded-lg px-4 py-2 text-sm font-semibold ${control.paused ? "bg-[#0077B6] text-white hover:bg-[#00639a]" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800"}`}>
            {control.paused ? "Continuar" : "Pausar"}
          </button>
        </form>
      </div>

      {control.paused && (
        <div className="mt-6 rounded-xl bg-amber-50 px-5 py-4 text-sm font-medium text-amber-900 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-1 dark:ring-amber-500/25">
          La serie está en pausa{control.pausedBy ? ` (la pausó ${control.pausedBy}${control.pausedAt ? ` el ${when(control.pausedAt)}` : ""})` : ""}: no se hacen ni se publican episodios hasta que presiones «Continuar». Los episodios listos esperan.
        </div>
      )}
      {(!last || stale || last?.ok === false || warn.length > 0) && (
        <div className="mt-4 space-y-2">
          {!last && <p className={`rounded-xl bg-slate-50 px-5 py-3 text-sm dark:bg-slate-800/60 ${MUTED}`}>La computadora todavía no ha enviado su primer reporte: aparece aquí después de su próxima ejecución (producción a las 3:30 AM y 2:00 PM, publicación a las 12:00 PM y 9:00 PM).</p>}
          {stale && <p className="rounded-xl bg-red-50 px-5 py-3 text-sm text-red-900 dark:bg-red-500/10 dark:text-red-200 dark:ring-1 dark:ring-red-500/25">La computadora no ha reportado en más de 30 horas{last ? ` (último reporte: ${when(last.endedAt ?? last.startedAt)})` : ""}. ¿Está apagada o con la sesión cerrada?</p>}
          {last?.ok === false && <p className="rounded-xl bg-amber-50 px-5 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-1 dark:ring-amber-500/25">La última ejecución ({last.cmd}) no terminó bien: {last.message}</p>}
          {warn.map((r) => <p key={r.provider} className="rounded-xl bg-amber-50 px-5 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-1 dark:ring-amber-500/25">{r.label}: {r.status === "empty" ? "sin saldo, recarga para que la serie siga" : `alcanza para ~${r.episodesLeft} episodios; recarga pronto`}.</p>)}
        </div>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Próxima publicación" value={next ? `Ep${String(next.number).padStart(2, "0")}` : "—"} sub={next ? `${next.title} · ${next.airDate ? `${day(next.airDate)}, 9:00 PM` : ""}` : producing ? `En producción: ${producing.title}` : "Nada listo todavía"} />
        <Stat label="En reserva" value={String(upcoming.length)} sub={`${upcoming.length === 1 ? "episodio listo" : "episodios listos"}${producing ? " y 1 en producción" : ""}`} />
        <Stat label="Gastado este mes" value={money(p.spentThisMonthUsd)} sub={`${money(p.spentLast30Usd)} en 30 días`} />
        <Stat label="Por episodio" value={money(p.avgEpisodeUsd)} sub={p.episodesCounted ? `promedio de ${p.episodesCounted} episodio${p.episodesCounted === 1 ? "" : "s"}` : "estimado"} />
        <Stat label="Proyección" value={money(p.next30Usd)} sub={`próximos 30 días · ${money(p.next7Usd)} en 7`} />
      </div>

      <ResultsSection ranked={ranked} rankBy={rankBy} latest={metrics.latest} previous={metrics.previous} refreshMetrics={refreshMetrics} />

      <h2 className={`mt-10 text-lg font-semibold ${STRONG}`}>¿Alcanzan los créditos?</h2>
      <p className={`mt-1 text-sm ${MUTED}`}>Gemini y Claude no dan su saldo por API. Cuando recargues o mires tu saldo, regístralo aquí; el panel resta lo que gasta cada episodio y te avisa por Telegram antes de que se acabe. ElevenLabs y Cloudinary se ven en <a className="underline" href="/es/admin/ai-credits">Créditos de IA</a>.</p>
      <div className="mt-4 grid gap-5 md:grid-cols-2">
        {p.runway.map((r) => <RunwayCard key={r.provider} r={r} />)}
      </div>

      <div className={`mt-5 ${CARD}`}>
        <form action={recordCredit} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className={MUTED}>Herramienta</span>
            <select name="provider" className={INPUT} defaultValue="gemini">
              <option value="gemini">Gemini</option>
              <option value="anthropic">Claude (Anthropic)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className={MUTED}>Qué es</span>
            <select name="kind" className={INPUT} defaultValue="balance">
              <option value="balance">Saldo actual (lo que dice su página)</option>
              <option value="topup">Recarga que acabo de hacer</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className={MUTED}>Monto (USD)</span>
            <input name="amount" inputMode="decimal" required placeholder="100.00" className={`${INPUT} w-32`} />
          </label>
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
            <span className={MUTED}>Nota (opcional)</span>
            <input name="note" maxLength={200} className={INPUT} />
          </label>
          <button type="submit" className="rounded-lg bg-[#0077B6] px-4 py-2 text-sm font-semibold text-white hover:bg-[#00639a]">Guardar</button>
        </form>
        {ledger.length > 0 && (
          <ul className={`mt-4 space-y-1 text-sm ${MUTED}`}>
            {ledger.map((l) => (
              <li key={l.id}>{when(l.createdAt)} · {l.provider === "gemini" ? "Gemini" : "Claude"} · {l.kind === "topup" ? "recarga" : "saldo"} {money(l.amountMicros / 1e6)}{l.note ? ` · ${l.note}` : ""}{l.createdBy ? ` (${l.createdBy})` : ""}</li>
            ))}
          </ul>
        )}
      </div>

      <h2 className={`mt-10 text-lg font-semibold ${STRONG}`}>Episodios</h2>
      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/70">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-900 dark:text-slate-400">
            <tr><th className="px-4 py-3">#</th><th className="px-4 py-3">Historia</th><th className="px-4 py-3">Estado</th><th className="px-4 py-3">Sale</th><th className="px-4 py-3">Costo</th><th className="px-4 py-3">Resultado</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900/40">
            {p.episodes.map((e) => {
              const st = e.stoppedAt && e.status !== "published" ? { label: "Detenida por ti", cls: STATUS.held.cls } : STATUS[e.status] ?? { label: e.status, cls: "bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-300" };
              const res = (e.results ?? {}) as Record<string, PlatformResult>;
              const c = e.costByProvider;
              const pop = byId.get(e.id);
              return (
                <Fragment key={e.id}>
                <tr className="align-top">
                  <td className={`px-4 py-3 font-semibold ${STRONG}`}>{String(e.number).padStart(2, "0")}</td>
                  <td className="px-4 py-3">
                    <p className={`font-medium ${STRONG}`}>{e.title}</p>
                    <p className={`text-xs ${MUTED}`}>{[e.format, e.pillar, e.durationMs ? `${Math.round(e.durationMs / 1000)} s` : null].filter(Boolean).join(" · ")}</p>
                    {e.hook && <p className={`mt-1 text-xs italic ${MUTED}`}>«{e.hook}»</p>}
                    {e.note && (e.status === "held" || e.status === "failed") && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{e.note.slice(0, 220)}</p>}
                  </td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${st.cls}`}>{st.label}</span>{e.whatsappAt && <p className={`mt-1 text-xs ${MUTED}`}>En tu WhatsApp ✓</p>}</td>
                  <td className={`px-4 py-3 ${STRONG}`}>{e.airDate ? day(e.airDate) : "—"}</td>
                  <td className="px-4 py-3">
                    <p className={STRONG}>{e.costMicros ? money(e.costMicros / 1e6) : "—"}</p>
                    {c && <p className={`text-xs ${MUTED}`}>Gemini {money(c.gemini)} · Claude {money(c.anthropic)}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {pop && <p className={`font-semibold tabular-nums ${STRONG}`}>{pop.counts.views.toLocaleString("es-US")} vistas</p>}
                    {pop && <p className={`text-xs ${MUTED}`}>{pop.counts.likes} me gusta · {pop.counts.comments} coment.{pop.engagement !== null ? ` · ${pop.engagement.toFixed(1)}% reacciona` : ""}</p>}
                    {e.videoUrl && <a className="text-sm text-[#0077B6] underline dark:text-sky-400" href={e.videoUrl} target="_blank" rel="noopener noreferrer">Ver video</a>}
                  </td>
                </tr>
                {Object.keys(res).length > 0 && (
                  <tr className="!border-t-0"><td /><td colSpan={5} className="px-4 pb-4"><PlatformTiles episodeId={e.id} results={res} latest={metrics.latest} previous={metrics.previous} /></td></tr>
                )}
                </Fragment>
              );
            })}
            {!p.episodes.length && <tr><td colSpan={6} className={`px-4 py-6 text-center ${MUTED}`}>La computadora todavía no ha reportado episodios.</td></tr>}
          </tbody>
        </table>
      </div>

      <p className={`mt-8 text-xs ${MUTED}`}>
        {last ? `Último reporte de la computadora: ${last.cmd} · ${when(last.endedAt ?? last.startedAt)}${last.ok === false ? " (con error)" : ""} — ` : ""}
        «Pausar» detiene la producción y las publicaciones desde la siguiente ejecución; un episodio que ya se está haciendo termina. Los costos de Claude solo cuentan esta serie (el AI Setter también usa Claude).
      </p>
    </main>
  );
}
