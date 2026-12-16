import { Megaphone } from "lucide-react";
import { PLATFORM_LABEL, type CommentPlatform, type SourceKey } from "@/lib/social-comments/core";
import { REPLY_TURN_MS, type Answer, type CommentRow, type InboxFilter, type SourceRow } from "@/lib/social-comments/store";
import { CommentActions, type CommentActionsApi } from "./comment-actions";
import { RefreshButton, StatsButton } from "./historias-buttons";

const CARD = "rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700/70 dark:bg-slate-900/60 dark:shadow-none sm:p-5";
const MUTED = "text-slate-500 dark:text-slate-400";
const STRONG = "text-slate-900 dark:text-slate-100";
const OUTLINE = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800";
const CHIP = (on: boolean) => `rounded-full px-3 py-1 text-sm font-semibold ${on ? "bg-[#0077B6] text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"}`;
const BADGE: Record<string, string> = {
  facebook: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300", instagram: "bg-pink-100 text-pink-800 dark:bg-pink-500/15 dark:text-pink-300",
  youtube: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300", threads: "bg-slate-200 text-slate-800 dark:bg-slate-600/40 dark:text-slate-200",
};
const STATUS: Record<string, string> = { answered: "Respondido", ignored: "Ignorado" };
const NETWORKS: [string, string][] = [["facebook", "Facebook"], ["instagram", "Instagram"], ["youtube", "YouTube"], ["threads", "Threads"]];
/** Reconnecting Facebook covers Instagram and the ads too: one Meta permission screen. */
const BUTTON_FOR: Record<SourceKey, string> = { facebook: "facebook", instagram: "facebook", ads: "facebook", threads: "threads", youtube: "youtube" };
const STALE_MS = 30 * 36e5;

function ago(d: Date, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - d.getTime()) / 60e3));
  if (min < 60) return `hace ${min} min`;
  if (min < 48 * 60) return `hace ${Math.round(min / 60)} h`;
  return d.toLocaleDateString("es-US", { timeZone: "America/New_York", day: "numeric", month: "short" });
}

type Props = {
  rows: CommentRow[]; answers: Record<string, Answer[]>; waiting: { platform: string; source: string; n: number }[]; sources: SourceRow[]; filter: InboxFilter;
  changeStatus?: (fd: FormData) => Promise<void>; checkNow?: () => Promise<void>; api?: CommentActionsApi;
};

export function CommentsInbox({ rows, answers, waiting, sources, filter, changeStatus, checkNow, api }: Props) {
  const total = waiting.reduce((n, w) => n + w.n, 0), fromAds = waiting.filter((w) => w.source === "ad").reduce((n, w) => n + w.n, 0);
  const link = (next: Partial<InboxFilter>) => {
    const f = { ...filter, ...next }, p = new URLSearchParams();
    if (f.estado === "todos") p.set("estado", "todos");
    if (f.red) p.set("red", f.red);
    if (f.origen) p.set("origen", f.origen);
    return `?${p}`;
  };
  const asks = new Map<string, SourceKey[]>();
  for (const s of sources) if (s.status === "no_permission" || s.status === "reconnect") asks.set(BUTTON_FOR[s.source as SourceKey], [...(asks.get(BUTTON_FOR[s.source as SourceKey]) ?? []), s.source as SourceKey]);
  const failing = sources.filter((s) => s.status === "error");
  const checked = sources.reduce<Date | null>((d, s) => (!d || s.checkedAt > d ? s.checkedAt : d), null);
  const stale = checked && Date.now() - checked.getTime() > STALE_MS;

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className={`text-2xl font-bold ${STRONG}`}>Comentarios</h1>
          <p className={`mt-1 text-sm ${MUTED}`}>{total === 0 ? "No tienes comentarios pendientes." : `${total} ${total === 1 ? "pendiente" : "pendientes"}${fromAds ? `, ${fromAds} de anuncios` : ""}.`} Se revisan solos cada 15 minutos y los nuevos te llegan por Telegram.</p>
        </div>
        <form action={checkNow}><RefreshButton className={OUTLINE} label="Revisar ahora" /></form>
      </div>

      {(asks.size > 0 || failing.length > 0 || stale) && (
        <div className={`mt-5 ${CARD}`}>
          <h2 className={`text-sm font-semibold ${STRONG}`}>Lo que todavía no puedo leer</h2>
          <ul className={`mt-2 space-y-2 text-sm ${MUTED}`}>
            {stale && <li>La revisión automática no corre desde el {checked.toLocaleString("es-US", { timeZone: "America/New_York", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} — presiona «Revisar ahora» y, si sigue igual, avísale a Claude.</li>}
            {[...asks].map(([platform, list]) => (
              <li key={platform} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 basis-64"><strong className={STRONG}>{list.map((k) => PLATFORM_LABEL[k]).join(", ")}:</strong> falta que aceptes el permiso para leer y responder comentarios.</span>
                <StatsButton platform={platform} ask="comments" label="Activar comentarios" className={OUTLINE} />
              </li>
            ))}
            {failing.map((s) => <li key={s.source} title={s.note ?? undefined}><strong className={STRONG}>{PLATFORM_LABEL[s.source as SourceKey]}:</strong> no respondió en la última revisión; se intenta otra vez solo.</li>)}
          </ul>
        </div>
      )}

      <nav className="mt-6 flex flex-wrap gap-2" aria-label="Filtrar comentarios">
        <a href={link({ estado: "pendientes" })} className={CHIP(filter.estado === "pendientes")}>Pendientes</a>
        <a href={link({ estado: "todos" })} className={CHIP(filter.estado === "todos")}>Todos</a>
        <span className="mx-1 self-center text-slate-300 dark:text-slate-600" aria-hidden="true">|</span>
        <a href={link({ origen: filter.origen === "ad" ? undefined : "ad" })} className={CHIP(filter.origen === "ad")}>Anuncios</a>
        <a href={link({ origen: filter.origen === "organic" ? undefined : "organic" })} className={CHIP(filter.origen === "organic")}>Publicaciones</a>
        <span className="mx-1 self-center text-slate-300 dark:text-slate-600" aria-hidden="true">|</span>
        {NETWORKS.map(([k, name]) => <a key={k} href={link({ red: filter.red === k ? undefined : k })} className={CHIP(filter.red === k)}>{name}</a>)}
      </nav>

      <ul className="mt-4 space-y-3">
        {rows.map((c) => (
          <li key={c.id} className={`${CARD} ${c.status === "new" ? "" : "opacity-75"}`}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${BADGE[c.platform] ?? BADGE.threads}`}>{PLATFORM_LABEL[c.platform as SourceKey]}</span>
              <span className={`font-semibold ${STRONG}`}>{c.ours ? "Tú" : c.author ?? "Alguien"}</span>
              <span className={MUTED}>{ago(c.commentedAt)}</span>
              {!c.ours && (c.hidden || STATUS[c.status]) && <span className={`ml-auto text-xs font-semibold ${MUTED}`}>{c.hidden ? "Oculto" : STATUS[c.status]}</span>}
            </div>
            <p className={`mt-2 whitespace-pre-wrap break-words ${STRONG}`}>{c.body}</p>
            <p className={`mt-2 flex items-start gap-1.5 text-xs ${MUTED}`}>
              {c.source === "ad" ? <><Megaphone className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>Anuncio «{c.adName}»{c.campaign ? ` · ${c.campaign}` : ""}</span></> : <span>{c.postTitle ? `En: «${c.postTitle}»` : "En una publicación"}</span>}
            </p>
            {(answers[c.id] ?? []).map((a, i) => <p key={i} className={`mt-2 break-words border-l-2 pl-3 text-sm ${MUTED} ${a.auto ? "border-slate-300 dark:border-slate-600" : "border-[#00B4D8]"}`}><strong className={STRONG}>{a.auto ? "Respuesta automática" : "Ya respondiste"}</strong> ({ago(a.at)}): {a.body}</p>)}
            {!c.ours && (
              <CommentActions id={c.id} platform={c.platform as CommentPlatform} network={PLATFORM_LABEL[c.platform as SourceKey]} author={c.author} hidden={c.hidden} inCrm={!!c.contactId} answered={(answers[c.id] ?? []).some((a) => !a.auto)} replied={!!c.replyAt && (c.status === "answered" || Date.now() - c.replyAt.getTime() < REPLY_TURN_MS)} permalink={c.permalink} api={api}>
                {(c.status === "new" ? [["answered", "Ya respondí"], ["ignored", "Ignorar"]] : c.hidden ? [] : [["new", "Volver a pendientes"]]).map(([status, label]) => (
                  <form key={status} action={changeStatus}>
                    <input type="hidden" name="id" value={c.id} /><input type="hidden" name="status" value={status} />
                    <button type="submit" className={OUTLINE}>{label}</button>
                  </form>
                ))}
              </CommentActions>
            )}
          </li>
        ))}
        {!rows.length && <li className={`${CARD} text-center text-sm ${MUTED}`}>{sources.length === 0 ? "Todavía no se ha hecho la primera revisión. Presiona «Revisar ahora»." : filter.estado === "pendientes" ? "Nada pendiente aquí. 🎉" : "No hay comentarios con este filtro."}</li>}
      </ul>

      <p className={`mt-8 text-xs ${MUTED}`}>Se revisan tus últimas 40 publicaciones de cada red y los anuncios activos o editados en los últimos 45 días. TikTok no permite leer comentarios desde aquí: activa sus notificaciones en la app. Si respondes desde el teléfono, el comentario se marca solo como respondido.</p>
    </main>
  );
}
