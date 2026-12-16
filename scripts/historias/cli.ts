/**
 * Historias IUL — daily AI story videos, made and published from this machine.
 *
 *   pnpm historias producir [--forzar] [--max=N]   plan + make episodes until BUFFER_TARGET are ready ahead
 *   pnpm historias publicar                       post whatever is due now (Threads/Google at noon, the rest at 9 PM ET)
 *   pnpm historias planear                        write a plan only (prints it; nothing is generated or posted)
 *   pnpm historias estado                         the series at a glance
 *   pnpm historias avisar <n>                     send an episode to Isaac's Telegram again (video + WhatsApp card)
 *
 * Windows Task Scheduler runs `producir` early each morning and `publicar` at noon and 9 PM.
 * A file named PAUSA.txt in the _motor folder pauses both. Private files: HISTORIAS_DIR (see config.ts).
 */
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import {
  BUFFER_TARGET, EARLY_PLATFORMS, EARLY_POST_TIME, IDEAS_FILE, LOCK_FILE, MAX_USD_PER_EPISODE, MOTOR, PAUSE_FILE, POST_TIME, ROOT, TZ, CAST_DIR,
} from "./config";
import { planEpisode, estimateSeconds, type Plan } from "./planner";
import { BudgetError, HoldError, produceEpisode } from "./producer";
import { GeminiCreditsError } from "./gemini";
import { coverCard, writeManifest } from "./package";
import { telegram, telegramVideo } from "./notify";
import { castIndex, loadState, nextNumber, saveCastIndex, upsertEpisode, type EpisodeRecord } from "./state";
import { ensureDir, folderName, log, readJson, Spend, todayNY, writeJson } from "./util";
import { postManifest } from "../social-post";
import cloudinary from "@/config/cloudinary";
import { heartbeat, recordSpend, remotePaused, runwayAlert, syncEpisode } from "./sync";
import { remindShares, sendShareCard, stoppedEpisodes } from "./share";
import { addSpendRows, spendByEpisode } from "@/lib/historias/store";
import type { SocialPlatform } from "@/lib/social-publishing/types";

const PLATFORMS: SocialPlatform[] = ["youtube", "facebook", "instagram", "tiktok", "threads", "google_business"];
const NAMES: Record<string, string> = { youtube: "YouTube", facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", threads: "Threads", google_business: "Google" };

/** "2026-12-14" + "21:00" in New York → the UTC instant. */
export function nyToUtc(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number), [h, mi] = time.split(":").map(Number);
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  for (const off of [4, 5]) {
    const cand = new Date(Date.UTC(y, m - 1, d, h + off, mi));
    const parts = Object.fromEntries(fmt.formatToParts(cand).map((p) => [p.type, p.value]));
    if (`${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}` === `${date} ${time}`) return cand;
  }
  return new Date(Date.UTC(y, m - 1, d, h + 5, mi));
}
const timeFor = (p: string) => ((EARLY_PLATFORMS as readonly string[]).includes(p) ? EARLY_POST_TIME : POST_TIME);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const prettyDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("es-US", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** First free day: today if the evening slot is still 20+ minutes away, else tomorrow; skipping taken days. */
function nextAirDate(): string {
  const taken = new Set(loadState().episodes.filter((e) => ["ready", "published", "producing"].includes(e.status)).map((e) => e.airDate));
  let d = todayNY();
  if (Date.now() > nyToUtc(d, POST_TIME).getTime() - 20 * 60e3) d = addDays(d, 1);
  while (taken.has(d)) d = addDays(d, 1);
  return d;
}

function withLock<T>(file: string, fn: () => Promise<T>): Promise<T | null> {
  ensureDir(MOTOR);
  if (existsSync(file)) {
    const age = Date.now() - Number(readFileSync(file, "utf8") || 0);
    if (age < 6 * 3600e3) { log(`another run is in progress (${file}); stopping`); return Promise.resolve(null); }
  }
  writeFileSync(file, String(Date.now()));
  return fn().finally(() => { try { unlinkSync(file); } catch { /* gone */ } });
}

async function makeOne(force: boolean, resume?: EpisodeRecord): Promise<boolean> {
  const st = loadState();
  const number = resume?.number ?? nextNumber(st);
  const airDate = resume?.airDate && resume.airDate >= todayNY() ? resume.airDate : nextAirDate();
  const spend = new Spend(MAX_USD_PER_EPISODE);
  if (resume?.costUsd) spend.add("earlier runs of this episode", resume.costUsd); // cumulative, and counts toward the cap
  log(`Ep${String(number).padStart(2, "0")}: ${resume ? "resuming" : "planning"} for ${airDate}`);
  let rec: EpisodeRecord | null = null;
  try {
    let plan: Plan;
    if (resume) plan = readJson<Plan>(`${resume.folder}/plan.json`, null as unknown as Plan);
    else {
      const p = await planEpisode(st.episodes, number, airDate);
      plan = p.plan;
      spend.add("claude plan + review", p.usd);
    }
    const tag = `Ep${String(number).padStart(2, "0")}`;
    const id = `${tag.toLowerCase()}-${plan.slug}`.slice(0, 60);
    const folder = resume?.folder ?? ensureDir(`${ROOT}/${tag} - ${folderName(plan.title)}`);
    writeJson(`${folder}/plan.json`, plan);
    rec = { number, id, title: plan.title, format: plan.format, pillar: plan.pillar, hook: plan.captions.hook_quote, folder, status: "producing", createdAt: new Date().toISOString(), airDate };
    upsertEpisode(rec);
    await syncEpisode(rec);
    log(`${tag} «${plan.title}» (~${estimateSeconds(plan).toFixed(0)}s planned): producing`);

    const made = await produceEpisode(plan, folder, spend);
    const cover = await coverCard(plan, `${folder}/${plan.slug}-google.jpg`);
    writeManifest(folder, id, `Historias IUL · ${tag} · ${plan.title}`, plan, made.video, cover);
    rec = { ...rec, status: "ready", costUsd: Math.round(spend.total * 100) / 100 };
    upsertEpisode(rec);
    await preUpload(folder, made.video, cover);
    await syncEpisode(rec, { durationMs: Math.round(made.seconds * 1000) });
    markIdeaUsed(plan, tag);
    rememberCast(plan, folder, tag);
    writeJson(`${folder}/costos.json`, { total: spend.total, items: spend.items });
    log(`${tag} ready: ${made.seconds.toFixed(1)}s, $${spend.total.toFixed(2)}, airs ${airDate}`);
    await tellIsaac(rec, plan, made.phone, Math.round(made.seconds));
    return true;
  } catch (e) {
    const msg = (e as Error).message;
    if (rec) { rec = { ...rec, status: "held", note: msg, costUsd: Math.round(spend.total * 100) / 100 }; upsertEpisode(rec); writeJson(`${rec.folder}/costos.json`, { total: spend.total, items: spend.items }); await syncEpisode(rec); }
    if (e instanceof GeminiCreditsError) {
      await telegram(`⚠️ Historias IUL: Gemini se quedó sin créditos y no pude hacer el episodio de hoy. Recarga en https://aistudio.google.com/billing y mañana sigo solo. (No cambio a una herramienta peor.)`);
    } else if (e instanceof HoldError || e instanceof BudgetError) {
      await telegram(`⚠️ Historias IUL: retuve un episodio${rec ? ` («${rec.title}»)` : ""} porque no pasó la revisión: ${msg.slice(0, 600)}\nNo se publicó nada. Gasto: $${spend.total.toFixed(2)}. Lo intento otra vez con otra historia.`);
    } else {
      await telegram(`⚠️ Historias IUL: falló la producción${rec ? ` de «${rec.title}»` : ""}: ${msg.slice(0, 600)}\nNo se publicó nada.`);
    }
    log(`production stopped: ${msg}`);
    if (e instanceof GeminiCreditsError) throw e;
    return false;
  } finally {
    await recordSpend(rec?.id ?? null, spend.items);
  }
}

/** His last look before it goes out: the video, and under it the card with the WhatsApp caption and the stop button. */
async function tellIsaac(rec: EpisodeRecord, plan: Plan, phone: string, seconds: number): Promise<void> {
  const id = await telegramVideo(phone,
    `🎬 Historias IUL · Ep${String(rec.number).padStart(2, "0")} «${rec.title}» está lista (${seconds} s).\n` +
    `Sale el ${prettyDate(rec.airDate!)}: 12:00 PM (Nueva York) en Threads y Google; 9:00 PM en TikTok, Instagram, Facebook y YouTube.\n` +
    `Si algo no te gusta, presiona «No publicar» en el mensaje de abajo.${rec.costUsd ? `\nCosto: $${rec.costUsd.toFixed(2)}.` : ""}`);
  await sendShareCard(rec, plan, id);
}

async function avisar(n: number): Promise<void> {
  const rec = loadState().episodes.find((e) => e.number === n);
  const plan = rec && readJson<Plan | null>(`${rec.folder}/plan.json`, null), phone = plan && `${rec.folder}/${plan.slug}-telefono.mp4`;
  if (!rec || !plan || !phone || !existsSync(phone)) throw new Error(`episode ${n} has no phone copy to send`);
  await tellIsaac(rec, plan, phone, Math.round(readJson<{ seconds?: number }>(`${rec.folder}/qa.json`, {}).seconds ?? 0));
}

/** Upload the finished video and card now (not at publish time) so /admin/historias can play them. */
async function preUpload(folder: string, video: string, cover: string): Promise<void> {
  const resultsPath = `${folder}/publicacion.results.json`;
  try {
    // Forget the hosted copy of an earlier edit first: if this upload fails, publishing must not use the old video.
    const { _media: _old, ...results } = readJson<Record<string, unknown>>(resultsPath, {});
    if (_old) writeJson(resultsPath, results);
    const v = await cloudinary.uploader.upload(video, { resource_type: "video", folder: "social-media/organic", overwrite: false });
    const c = await cloudinary.uploader.upload(cover, { resource_type: "image", folder: "social-media/organic", overwrite: false });
    writeJson(resultsPath, { ...results, _media: { video: v.secure_url, cover: c.secure_url } });
  } catch (e) { log(`  (pre-upload failed, publishing will upload instead: ${(e as Error).message.slice(0, 160)})`); }
}

function markIdeaUsed(plan: Plan, tag: string) {
  const ideas = readJson<{ id: number; used: boolean; usedIn?: string }[]>(IDEAS_FILE, []);
  const i = ideas.find((x) => x.id === plan.idea_id);
  if (i) { i.used = true; i.usedIn = tag; writeJson(IDEAS_FILE, ideas); }
}

/** Adults of an episode become reusable (same face) when the writer marked the story as a series. */
function rememberCast(plan: Plan, folder: string, tag: string) {
  const idx = castIndex();
  for (const c of plan.cast.filter((x) => x.kind === "adult")) {
    const known = idx.find((x) => x.key === c.key);
    if (known) { if (c.recurring && !known.episodes.includes(tag)) known.episodes.push(tag); continue; }
    if (!/parte\s*(1|uno)\b|compadres/i.test(`${plan.title} ${plan.logline}`)) continue;
    const src = `${folder}/_trabajo/cast/${c.key}.png`;
    if (!existsSync(src)) continue;
    const dest = `${ensureDir(CAST_DIR)}/${c.key}.png`;
    writeFileSync(dest, readFileSync(src));
    idx.push({ key: c.key, name: c.name, age: c.age, gender: c.gender, description: c.look, portrait: dest, episodes: [tag] });
  }
  saveCastIndex(idx);
}

async function producir(args: string[]) {
  const force = args.includes("--forzar");
  const max = Number(args.find((a) => a.startsWith("--max="))?.slice(6) ?? 2);
  if (existsSync(PAUSE_FILE) && !force) { log("paused (PAUSA.txt)"); return; }
  if (!force && (await remotePaused())) { log("paused from the dashboard"); await heartbeat({ cmd: "producir", startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), ok: true, message: "en pausa" }); return; }
  const startedAt = new Date().toISOString();
  await heartbeat({ cmd: "producir", startedAt });
  let ok = true, message = "";
  await withLock(LOCK_FILE, async () => {
    for (let made = 0; made < max; made++) {
      const today = todayNY();
      const ahead = loadState().episodes.filter((e) => e.status === "ready" && (e.airDate ?? "") >= today).length;
      if (ahead >= BUFFER_TARGET && !(force && made === 0)) { log(`${ahead} episode(s) ready ahead; nothing to make`); break; }
      const done = await makeOne(force).catch((e) => { ok = false; message = (e as Error).message.slice(0, 200); return false; });
      if (!done) { if (ok) message = "un episodio quedó retenido"; break; } // a held episode stops the run: no money burned on repeats
      message = `hizo Ep${String(loadState().episodes.at(-1)?.number ?? 0).padStart(2, "0")}`;
    }
  });
  await heartbeat({ cmd: "producir", startedAt, endedAt: new Date().toISOString(), ok, message: message || "nada que hacer" });
  await runwayAlert();
}

async function publicar() {
  if (existsSync(PAUSE_FILE)) { log("paused (PAUSA.txt)"); return; }
  if (await remotePaused()) { log("paused from the dashboard"); return; }
  const startedAt = new Date().toISOString();
  let ok = true, message = "nada para publicar";
  await withLock(`${MOTOR}/.publicando.lock`, async () => {
    const today = todayNY();
    let stopped: Set<number>;
    try { stopped = await stoppedEpisodes(); } catch (e) {
      // Publishing what he stopped is worse than publishing late (and without the database nothing can be posted anyway).
      ok = false; message = "no pude revisar si detuviste algún episodio"; log(`nothing published: ${message} (${(e as Error).message.slice(0, 120)})`); return;
    }
    for (const e of loadState().episodes.filter((x) => x.status === "ready" && (x.airDate ?? "9999") <= today)) {
      if (stopped.has(e.number)) { log(`Ep${String(e.number).padStart(2, "0")}: stopped by Isaac, not published`); message = `Ep${String(e.number).padStart(2, "0")} detenido por ti`; continue; }
      const manifest = `${e.folder}/publicacion.json`;
      const resultsPath = `${e.folder}/publicacion.results.json`;
      const prev = readJson<Record<string, { status: string }>>(resultsPath, {});
      const due = PLATFORMS.filter((p) => prev[p]?.status !== "published" && Date.now() >= nyToUtc(e.airDate!, timeFor(p)).getTime());
      if (!due.length) continue;
      log(`Ep${String(e.number).padStart(2, "0")}: publishing ${due.join(", ")}`);
      const results = await postManifest(manifest, { publish: true, only: due });
      const { _media, ...byPlatform } = results as Record<string, any>;
      const failed = due.filter((p) => byPlatform[p]?.status !== "published");
      const allDone = PLATFORMS.every((p) => byPlatform[p]?.status === "published");
      const updated: EpisodeRecord = { ...e, results: byPlatform, status: allDone ? "published" : "ready" };
      upsertEpisode(updated);
      await syncEpisode(updated);
      message = `Ep${String(e.number).padStart(2, "0")}: ${due.length - failed.length}/${due.length} publicado(s)`;
      if (failed.length) ok = false;
      if (failed.length) {
        await telegram(`⚠️ Historias IUL · «${e.title}»: no se pudo publicar en ${failed.map((p) => NAMES[p]).join(", ")}: ${failed.map((p) => `${NAMES[p]}: ${byPlatform[p]?.error ?? "?"}`).join(" | ").slice(0, 700)}\nLo reintento en la próxima publicación. Si dice token o permiso, reconecta la cuenta en isaacplans.com/es/admin/social-publishing/connections.`);
      }
      if (due.some((p) => !(EARLY_PLATFORMS as readonly string[]).includes(p)) && !failed.length) {
        const links = PLATFORMS.filter((p) => byPlatform[p]?.status === "published").map((p) => `${NAMES[p]}: ${byPlatform[p]?.permalink ?? "publicado"}`).join("\n");
        await telegram(`✅ Historias IUL · Ep${String(e.number).padStart(2, "0")} «${e.title}» ya está publicado.\n${links}`);
      }
    }
  });
  await remindShares();
  await heartbeat({ cmd: "publicar", startedAt, endedAt: new Date().toISOString(), ok, message });
}

/** Push every local episode to the dashboard (first setup, or after working offline). */
async function sincronizar() {
  for (const e of loadState().episodes) {
    const qa = readJson<{ seconds?: number }>(`${e.folder}/qa.json`, {});
    const results = readJson<{ _media?: unknown }>(`${e.folder}/publicacion.results.json`, {});
    if (e.status === "ready" && !results._media) {
      const m = readJson<{ video?: string; cover?: string }>(`${e.folder}/publicacion.json`, {});
      if (m.video && m.cover) await preUpload(e.folder, `${e.folder}/${m.video}`, `${e.folder}/${m.cover}`);
    }
    await syncEpisode(e, { durationMs: qa.seconds ? Math.round(qa.seconds * 1000) : undefined });
    if (!(await spendByEpisode([e.id])).has(e.id)) {
      const c = readJson<{ items?: { what: string; usd: number }[] }>(`${e.folder}/costos.json`, {});
      if (c.items?.length) await recordSpend(e.id, c.items);
    }
    log(`synced Ep${String(e.number).padStart(2, "0")} (${e.status})`);
  }
}

async function planear() {
  const st = loadState();
  const { plan, usd } = await planEpisode(st.episodes, nextNumber(st), nextAirDate());
  console.log(JSON.stringify(plan, null, 2));
  const omni = plan.scenes.reduce((n, s) => n + s.duration + (s.extension.used ? s.extension.duration : 0), 0);
  console.log(`\n~${estimateSeconds(plan).toFixed(0)}s · ${omni}s of video to generate (~$${(omni * 0.104).toFixed(2)} + retries) · writing cost $${usd.toFixed(2)}`);
}

function estado() {
  const st = loadState();
  for (const e of st.episodes) {
    const r = e.results ? Object.entries(e.results).map(([p, v]) => `${p}:${v.status === "published" ? "✓" : "✗"}`).join(" ") : "";
    console.log(`Ep${String(e.number).padStart(2, "0")}  ${e.status.padEnd(9)} ${e.airDate ?? "          "}  «${e.title}» [${e.format}/${e.pillar}] ${e.costUsd ? `$${e.costUsd}` : ""} ${r}${e.note ? `\n      note: ${e.note.slice(0, 200)}` : ""}`);
  }
  console.log(`\npaused: ${existsSync(PAUSE_FILE)} · next free air date: ${nextAirDate()} · posts at ${EARLY_POST_TIME} (Threads, Google) and ${POST_TIME} ET`);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === "producir") await producir(args);
  else if (cmd === "publicar") await publicar();
  else if (cmd === "planear") await planear();
  else if (cmd === "estado") estado();
  else if (cmd === "sincronizar") await sincronizar();
  else if (cmd === "avisar") await avisar(Number(args[0]));
  else if (cmd === "costo-estimado") {
    // pnpm historias costo-estimado <episodeId> <geminiUsd> <anthropicUsd>: for episodes made before spend tracking
    const [id, g, a] = args;
    if ((await spendByEpisode([id])).has(id)) throw new Error(`${id} already has spend recorded`);
    await addSpendRows([{ episodeId: id, provider: "gemini", what: "estimated (made before spend tracking)", usd: Number(g) },
      { episodeId: id, provider: "anthropic", what: "estimated claude (made before spend tracking)", usd: Number(a) }]);
  }
  else if (cmd === "reanudar") {
    const n = Number(args[0]);
    const rec = loadState().episodes.find((e) => e.number === n);
    if (!rec || rec.status === "published" || !existsSync(`${rec.folder}/plan.json`)) throw new Error(`episode ${n} cannot be resumed`);
    await withLock(LOCK_FILE, () => makeOne(true, rec));
  }
  else if (cmd === "diario") { await publicar(); await producir(args); }
  else throw new Error("usage: pnpm historias producir|publicar|planear|estado|diario|reanudar <n>|sincronizar|avisar <n>");
}

main().then(() => process.exit(0)).catch(async (e) => {
  log(`FATAL: ${(e as Error).stack ?? e}`);
  process.exit(1);
});
