"use client";

import { useState, useTransition } from "react";
import type { Draft } from "@/lib/social-comments/draft";
import type { CommentPlatform } from "@/lib/social-comments/core";
import { REPLY_MAX, replyWarnings } from "@/lib/social-comments/reply-rules";

type Result = { ok: true; message?: string; url?: string } | { ok: false; error: string };
export type CommentActionsApi = {
  suggestReply: (id: string) => Promise<{ ok: true; draft: Draft } | { ok: false; error: string }>;
  publishReply: (id: string, text: string) => Promise<Result>;
  hideComment: (id: string, hidden: boolean) => Promise<Result>;
  sendToCrm: (id: string, input: { name: string; phone: string }) => Promise<Result>;
};
type Props = {
  id: string; platform: CommentPlatform; network: string; author: string | null; hidden: boolean; inCrm: boolean; /** Answered from here: no second one. */ replied: boolean; /** It already has an answer of Isaac's, written anywhere. */ answered: boolean; permalink: string | null;
  api?: CommentActionsApi; /** "Ya respondí", "Ignorar"…: plain server forms. */ children: React.ReactNode;
};

const PRIMARY = "rounded-lg bg-[#0077B6] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#006399] disabled:opacity-60";
const OUTLINE = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-600 dark:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800";
const FIELD = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100 sm:text-sm";
const KIND: Record<Draft["kind"], string> = { lead: "Parece un cliente interesado", question: "Pregunta", thanks: "Agradecimiento", complaint: "Queja", spam: "Parece spam", other: "Comentario" };
const LOST = "Se cortó la conexión. Recarga la página para ver si se hizo antes de intentar otra vez.";

export function CommentActions({ id, platform, network, author, hidden, inCrm, replied, answered, permalink, api, children }: Props) {
  const [open, setOpen] = useState<"reply" | "crm" | null>(null);
  const [text, setText] = useState("");
  const [hint, setHint] = useState<{ kind: string; tip: string } | null>(null);
  const [name, setName] = useState(author && !author.startsWith("@") && author.includes(" ") ? author : "");
  const [phone, setPhone] = useState("");
  const [done, setDone] = useState<Result | null>(null);
  const [busy, setBusy] = useState<"suggest" | "publish" | "hide" | "crm" | null>(null);
  const [, start] = useTransition();

  const run = (what: NonNullable<typeof busy>, fn: () => Promise<void>) => { setBusy(what); setDone(null); start(async () => { try { await fn(); } catch { setDone({ ok: false, error: LOST }); } finally { setBusy(null); } }); };
  const length = [...text.trim()].length, max = REPLY_MAX[platform], warnings = replyWarnings(text);

  const suggest = () => run("suggest", async () => {
    const r = await api!.suggestReply(id);
    if (!r.ok) return setDone(r);
    setText(r.draft.reply);
    setHint({ kind: KIND[r.draft.kind] ?? KIND.other, tip: r.draft.tip });
  });
  const publish = () => answered && !window.confirm(`Este comentario ya tiene una respuesta tuya en ${network}. ¿Publicar otra?`) ? undefined : run("publish", async () => { const r = await api!.publishReply(id, text); setDone(r); if (r.ok) setOpen(null); });
  const hide = () => { if (!hidden && !window.confirm(`¿Ocultar este comentario en ${network}? El público deja de verlo; puedes mostrarlo otra vez.`)) return; run("hide", async () => setDone(await api!.hideComment(id, !hidden))); };
  const crm = () => run("crm", async () => { const r = await api!.sendToCrm(id, { name, phone }); setDone(r); if (r.ok) setOpen(null); });

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {!replied && !hidden && <button type="button" className={answered ? OUTLINE : PRIMARY} aria-expanded={open === "reply"} onClick={() => setOpen(open === "reply" ? null : "reply")}>{answered ? "Responder otra vez" : "Responder"}</button>}
        <button type="button" className={OUTLINE} aria-expanded={open === "crm"} onClick={() => setOpen(open === "crm" ? null : "crm")}>{inCrm ? "En tu CRM ✓" : "Enviar al CRM"}</button>
        {children}
        <button type="button" className={OUTLINE} disabled={busy !== null} onClick={hide}>{busy === "hide" ? "Un momento…" : hidden ? "Mostrar otra vez" : "Ocultar"}</button>
        {permalink && <a href={permalink} target="_blank" rel="noopener noreferrer" className="self-center text-sm text-[#0077B6] underline dark:text-sky-400">Ver en {network}</a>}
      </div>

      {open === "reply" && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700/60 dark:bg-slate-950/40">
          <label htmlFor={`r-${id}`} className="text-sm font-semibold text-slate-900 dark:text-slate-100">Tu respuesta pública en {network}</label>
          <textarea id={`r-${id}`} rows={3} value={text} onChange={(e) => setText(e.target.value)} className={`mt-1 ${FIELD}`} placeholder="Escríbela, o pide una sugerencia y ajústala." />
          <div className="mt-1 flex flex-wrap justify-between gap-x-4 text-xs text-slate-500 dark:text-slate-400">
            <span>{hint ? <><strong>{hint.kind}.</strong> {hint.tip}</> : null}</span>
            <span className={length > max ? "font-semibold text-red-700 dark:text-red-300" : ""}>{length}/{max}</span>
          </div>
          {warnings.length > 0 && <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">Ojo antes de publicar: {warnings.join("; ")}.</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} disabled={busy !== null || !length || length > max} onClick={publish}>{busy === "publish" ? "Publicando…" : `Publicar en ${network}`}</button>
            <button type="button" className={OUTLINE} disabled={busy !== null} onClick={suggest}>{busy === "suggest" ? "Pensando…" : hint ? "Otra sugerencia" : "Sugerir respuesta"}</button>
          </div>
        </div>
      )}

      {open === "crm" && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700/60 dark:bg-slate-950/40">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold text-slate-900 dark:text-slate-100">Nombre<input value={name} onChange={(e) => setName(e.target.value)} className={`mt-1 font-normal ${FIELD}`} placeholder={author ?? "Nombre y apellido"} /></label>
            <label className="text-sm font-semibold text-slate-900 dark:text-slate-100">Teléfono (si lo tienes)<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" className={`mt-1 font-normal ${FIELD}`} placeholder="(555) 123-4567" /></label>
          </div>
          <button type="button" className={`mt-3 ${PRIMARY}`} disabled={busy !== null || !name.trim()} onClick={crm}>{busy === "crm" ? "Guardando…" : "Guardar en el CRM"}</button>
        </div>
      )}

      <div aria-live="polite">
        {done && (done.ok
          ? <p className="mt-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">{done.message} {done.url && <a className="underline" href={done.url} target="_blank" rel="noopener noreferrer">Abrir contacto</a>}</p>
          : <p className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300">{done.error}</p>)}
      </div>
    </div>
  );
}
