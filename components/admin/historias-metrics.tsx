import { Bookmark, Eye, Heart, MessageCircle, Share2, Timer } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { MetricRow } from "@/lib/historias/metrics";
import type { PlatformResult } from "@/lib/historias/store";
import { averageBy, platformTotals, usable, type RankBy, type Ranked } from "@/lib/historias/ranking";
import { RefreshButton, StatsButton } from "./historias-buttons";

export const PLATFORM_NAMES: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", youtube: "YouTube", threads: "Threads", google_business: "Google" };
const ORDER = ["tiktok", "instagram", "facebook", "youtube", "threads", "google_business"];
const PILLARS: Record<string, string> = { retiro: "Retiro", proteccion: "Protección", gastos_finales: "Gastos finales", legado: "Legado", beneficios_en_vida: "Beneficios en vida", sacrificio: "Sacrificio", otro: "Otro" };
const FORMATS: Record<string, string> = { drama: "Drama", confesion: "Confesión", dialogo: "Diálogo", voz_en_off: "Voz en off", pov: "POV", carta: "Carta", otro: "Otro" };

const CARD = "rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700/70 dark:bg-slate-900/60 dark:shadow-none";
const MUTED = "text-slate-500 dark:text-slate-400";
const STRONG = "text-slate-900 dark:text-slate-100";
const LINK = "text-[#0077B6] underline dark:text-sky-400";
const OUTLINE = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800";

const n = (v: number) => (v >= 10000 ? new Intl.NumberFormat("es-US", { notation: "compact", maximumFractionDigits: 1 }).format(v) : Math.round(v).toLocaleString("es-US"));
const name = (map: Record<string, string>, k: string | null) => (k ? map[k] ?? k : "—");

function Num({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: number | string | null | undefined }) {
  if (value === null || value === undefined) return null;
  return (
    <span className="inline-flex items-center gap-1 tabular-nums" title={label}>
      <Icon className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
      <span className="sr-only">{label}: </span>{typeof value === "number" ? n(value) : value}
    </span>
  );
}

/** The numbers of one episode, one tile per platform, next to the link to the post. */
export function PlatformTiles({ episodeId, results, latest, previous }: { episodeId: string; results: Record<string, PlatformResult>; latest: MetricRow[]; previous: MetricRow[] }) {
  const shown = ORDER.filter((k) => results[k]);
  if (!shown.length) return null;
  return (
    <div className="grid max-w-[calc(100vw-7rem)] grid-cols-2 gap-2 md:max-w-none md:grid-cols-3 xl:grid-cols-6">
      {shown.map((k) => {
        const r = results[k];
        const l = latest.find((m) => m.episodeId === episodeId && m.platform === k);
        const m = usable(l, previous.find((x) => x.episodeId === episodeId && x.platform === k));
        const href = m?.permalink ?? l?.permalink ?? r.permalink;
        const numbers = !!m && (m.views !== null || m.likes !== null);
        return (
          <div key={k} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700/60 dark:bg-slate-950/40">
            {r.status !== "published"
              ? <p className="text-sm font-semibold text-red-700 dark:text-red-300" title={r.error}>{PLATFORM_NAMES[k]} ✗</p>
              : href ? <a href={href} target="_blank" rel="noopener noreferrer" className={`text-sm font-semibold ${LINK}`}>{PLATFORM_NAMES[k]}</a>
                : <p className={`text-sm font-semibold ${STRONG}`}>{PLATFORM_NAMES[k]} ✓</p>}
            <div className={`mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs ${numbers ? STRONG : MUTED}`}>
              {numbers ? (
                <>
                  <Num icon={Eye} label="Vistas" value={m.views} />
                  <Num icon={Heart} label="Me gusta" value={m.likes} />
                  <Num icon={MessageCircle} label="Comentarios" value={m.comments} />
                  <Num icon={Share2} label="Compartidos" value={m.shares} />
                  <Num icon={Bookmark} label="Guardados" value={m.saves} />
                  <Num icon={Timer} label="Tiempo promedio visto" value={m.avgWatchMs ? `${(m.avgWatchMs / 1000).toFixed(1)} s` : null} />
                </>
              ) : r.status !== "published" ? <span>No se publicó</span>
                : k === "google_business" ? <span>No da números por publicación</span>
                : !l ? <span>Se leen una vez al día</span>
                : l.status === "no_permission" ? <span>Falta el permiso de estadísticas</span>
                : l.status === "reconnect" ? <span>Hay que reconectar la cuenta</span>
                : <span title={l.note ?? undefined}>Sin datos todavía</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const ORDERS: [RankBy, string, string][] = [
  ["puntos", "Popularidad", "vistas + 5 por me gusta + 10 por comentario + 15 por guardado + 20 por compartido"],
  ["vistas", "Vistas", "solo las vistas, sumando las plataformas que las informan"],
  ["ritmo", "Por día", "popularidad dividida entre los días que lleva publicado, para que los nuevos compitan parejo"],
];

/** Top 10, the button to read the numbers now, totals by platform and what topic works best. */
export function ResultsSection({ ranked, rankBy, latest, previous, refreshMetrics }: {
  ranked: Ranked[]; rankBy: RankBy; latest: MetricRow[]; previous: MetricRow[]; refreshMetrics?: () => Promise<void>;
}) {
  const top = ranked.slice(0, 10);
  const max = Math.max(1, ...top.map((r) => (rankBy === "vistas" ? r.counts.views : rankBy === "ritmo" ? r.pointsPerDay : r.points)));
  const totals = platformTotals(latest, previous);
  const checked = latest.reduce<Date | null>((d, m) => (!d || m.fetchedAt > d ? m.fetchedAt : d), null);
  const sum = totals.reduce((t, p) => ({ views: t.views + p.counts.views, likes: t.likes + p.counts.likes, comments: t.comments + p.counts.comments }), { views: 0, likes: 0, comments: 0 });
  const missing = [...new Set(latest.filter((m) => m.status === "no_permission" || (m.status === "partial" && m.platform === "instagram")).map((m) => m.platform))];
  const dead = [...new Set(latest.filter((m) => m.status === "reconnect").map((m) => m.platform))];
  const topics = averageBy(ranked, "pillar"), formats = averageBy(ranked, "format");

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className={`text-lg font-semibold ${STRONG}`}>Top 10 de la serie</h2>
          <p className={`mt-1 text-sm ${MUTED}`}>
            {checked ? `${n(sum.views)} vistas, ${n(sum.likes)} me gusta y ${n(sum.comments)} comentarios en total · leídos el ${checked.toLocaleString("es-US", { timeZone: "America/New_York", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : "Todavía no se han leído los números de las redes."}
          </p>
        </div>
        <form action={refreshMetrics}><RefreshButton className={OUTLINE} /></form>
      </div>

      <div className={`mt-4 ${CARD}`}>
        <nav className="flex flex-wrap gap-2" aria-label="Ordenar el ranking">
          {ORDERS.map(([k, label]) => (
            <a key={k} href={k === "puntos" ? "?" : `?orden=${k}`} aria-current={k === rankBy ? "true" : undefined}
              className={`rounded-full px-3 py-1 text-sm font-semibold ${k === rankBy ? "bg-[#0077B6] text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"}`}>{label}</a>
          ))}
        </nav>
        <p className={`mt-2 text-xs ${MUTED}`}>{ORDERS.find(([k]) => k === rankBy)![1]}: {ORDERS.find(([k]) => k === rankBy)![2]}.</p>

        {top.length ? (
          <ol className="mt-4 space-y-3">
            {top.map((r, i) => {
              const value = rankBy === "vistas" ? r.counts.views : rankBy === "ritmo" ? r.pointsPerDay : r.points;
              return (
                <li key={r.id} className="flex items-start gap-3">
                  <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${i === 0 ? "bg-amber-400 text-amber-950" : i === 1 ? "bg-slate-300 text-slate-900" : i === 2 ? "bg-orange-300 text-orange-950" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <p className={`font-medium ${STRONG}`}>{r.title} <span className={`text-xs font-normal ${MUTED}`}>Ep{String(r.number).padStart(2, "0")} · {name(PILLARS, r.pillar)}</span></p>
                      <p className={`text-sm font-bold tabular-nums ${STRONG}`}>{n(value)} <span className={`text-xs font-normal ${MUTED}`}>{rankBy === "vistas" ? "vistas" : rankBy === "ritmo" ? "puntos por día" : "puntos"}</span></p>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-[#00B4D8]" style={{ width: `${Math.max(2, (value / max) * 100)}%` }} /></div>
                    <div className={`mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs ${MUTED}`}>
                      <Num icon={Eye} label="Vistas" value={r.counts.views} />
                      <Num icon={Heart} label="Me gusta" value={r.counts.likes} />
                      <Num icon={MessageCircle} label="Comentarios" value={r.counts.comments} />
                      <Num icon={Share2} label="Compartidos" value={r.counts.shares || null} />
                      {r.gainedViews !== null && <span>+{n(r.gainedViews)} vistas desde la lectura anterior</span>}
                      {r.best && <span>Mejor en {PLATFORM_NAMES[r.best]}</span>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : <p className={`mt-4 text-sm ${MUTED}`}>El ranking aparece con la primera lectura. Presiona «Actualizar números».</p>}
      </div>

      {(missing.length > 0 || dead.length > 0) && (
        <div className={`mt-4 ${CARD}`}>
          <h3 className={`text-sm font-semibold ${STRONG}`}>Números que todavía no puedo leer</h3>
          <ul className={`mt-2 space-y-2 text-sm ${MUTED}`}>
            {missing.map((k) => (
              <li key={k} className="flex flex-wrap items-center justify-between gap-2">
                <span><strong className={STRONG}>{PLATFORM_NAMES[k]}:</strong> {k === "instagram" ? "veo me gusta y comentarios; para ver vistas, alcance, compartidos y guardados falta un permiso." : k === "tiktok" ? "publica bien; para ver sus números, conecta tu cuenta una vez más con la app de estadísticas." : "publica bien, pero la conexión no incluye las estadísticas."}</span>
                <StatsButton platform={k} label={k === "tiktok" ? "Conectar estadísticas" : "Activar estadísticas"} className={OUTLINE} />
              </li>
            ))}
            {dead.filter((k) => !missing.includes(k)).map((k) => <li key={k}><strong className={STRONG}>{PLATFORM_NAMES[k]}:</strong> la sesión caducó. <a className={LINK} href="/es/admin/social-publishing/connections">Reconectar</a></li>)}
          </ul>
          <p className={`mt-3 text-xs ${MUTED}`}>Antes de activarlas, el permiso tiene que estar agregado en la app de desarrollador de cada red (Meta: instagram_basic, instagram_manage_insights y read_insights; Threads: threads_manage_insights; TikTok: video.list en el sandbox, con tu cuenta como usuario de prueba). Si no está, la red muestra un error y la conexión actual sigue publicando igual.</p>
        </div>
      )}

      {ranked.length > 0 && (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className={CARD}>
            <h3 className={`text-sm font-semibold ${STRONG}`}>Por plataforma</h3>
            <table className="mt-2 w-full text-sm">
              <thead><tr className={`text-left text-xs ${MUTED}`}><th className="py-1 font-medium">Red</th><th className="py-1 text-right font-medium">Vistas</th><th className="py-1 text-right font-medium">Me gusta</th><th className="py-1 text-right font-medium">Coment.</th></tr></thead>
              <tbody>{totals.map((t) => (
                <tr key={t.platform} className={`border-t border-slate-100 dark:border-slate-800 ${STRONG}`}>
                  <td className="py-1.5">{PLATFORM_NAMES[t.platform]}</td>
                  <td className="py-1.5 text-right tabular-nums">{latest.some((m) => m.platform === t.platform && m.views !== null) ? n(t.counts.views) : "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{n(t.counts.likes)}</td><td className="py-1.5 text-right tabular-nums">{n(t.counts.comments)}</td>
                </tr>))}</tbody>
            </table>
          </div>
          {([["Qué temas gustan más", topics, PILLARS], ["Qué formatos gustan más", formats, FORMATS]] as const).map(([title, list, map]) => (
            <div key={title} className={CARD}>
              <h3 className={`text-sm font-semibold ${STRONG}`}>{title}</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {list.map((t) => (
                  <li key={t.name}>
                    <div className={`flex justify-between gap-2 ${STRONG}`}><span>{name(map, t.name)} <span className={`text-xs ${MUTED}`}>({t.episodes})</span></span><span className="tabular-nums">{n(t.average)}</span></div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-[#00B4D8]" style={{ width: `${Math.max(2, (t.average / Math.max(1, list[0].average)) * 100)}%` }} /></div>
                  </li>
                ))}
              </ul>
              <p className={`mt-3 text-xs ${MUTED}`}>Promedio de puntos por episodio.{ranked.length < 10 ? " Con menos de 10 episodios es solo una pista." : ""}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
