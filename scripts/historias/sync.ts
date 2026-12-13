/**
 * What the engine tells the website (/admin/historias) and what it asks it: episodes, spend by provider, the
 * last run, the pause switch and the credit runway. Every call is best effort: a database hiccup is logged and
 * never stops a production or a publication.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { MOTOR } from "./config";
import { telegram } from "./notify";
import type { EpisodeRecord } from "./state";
import { log, readJson, todayNY } from "./util";
import { addSpendRows, getControl, setLastRun, upsertEpisodeRow, type LastRun, type PlatformResult, type SpendProvider } from "@/lib/historias/store";
import { seriesProjection } from "@/lib/historias/projection";

export function providerOf(what: string): SpendProvider {
  if (/^(omni|portrait|first frame)/i.test(what)) return "gemini";
  if (/claude/i.test(what)) return "anthropic";
  if (/eleven|music|scribe|tts/i.test(what)) return "elevenlabs";
  return "other";
}

export async function syncEpisode(rec: EpisodeRecord, extra: { durationMs?: number } = {}): Promise<void> {
  try {
    const results = readJson<Record<string, PlatformResult> & { _media?: { video?: string; cover?: string } }>(`${rec.folder}/publicacion.results.json`, {});
    const { _media, ...byPlatform } = results;
    await upsertEpisodeRow({
      id: rec.id, number: rec.number, title: rec.title, format: rec.format, pillar: rec.pillar, hook: rec.hook, status: rec.status,
      airDate: rec.airDate ?? null, durationMs: extra.durationMs ?? null, costUsd: rec.costUsd ?? 0,
      videoUrl: _media?.video ?? null, coverUrl: _media?.cover ?? null,
      results: Object.keys(byPlatform).length ? (byPlatform as Record<string, PlatformResult>) : (rec.results as Record<string, PlatformResult> | undefined) ?? null,
      note: rec.note ?? null,
    });
  } catch (e) { log(`  (dashboard sync failed: ${(e as Error).message.slice(0, 160)})`); }
}

export async function recordSpend(episodeId: string | null, items: { what: string; usd: number }[]): Promise<void> {
  try {
    await addSpendRows(items.filter((i) => !/^earlier runs/.test(i.what)).map((i) => ({ episodeId, provider: providerOf(i.what), what: i.what, usd: i.usd })));
  } catch (e) { log(`  (spend sync failed: ${(e as Error).message.slice(0, 160)})`); }
}

/** The dashboard's pause button. Unreachable database = not paused (PAUSA.txt still works offline). */
export async function remotePaused(): Promise<boolean> {
  try { return (await getControl()).paused; } catch { return false; }
}

export async function heartbeat(run: LastRun): Promise<void> {
  try { await setLastRun(run); } catch (e) { log(`  (heartbeat failed: ${(e as Error).message.slice(0, 120)})`); }
}

/** Once a day at most: tell Isaac on Telegram when a prepaid tool is about to run out. */
export async function runwayAlert(): Promise<void> {
  try {
    const flag = `${MOTOR}/.aviso-saldo`;
    if (existsSync(flag) && readFileSync(flag, "utf8").trim() === todayNY()) return;
    const { runway } = await seriesProjection();
    const lines = runway.filter((r) => r.status === "low" || r.status === "empty").map((r) =>
      r.status === "empty" ? `• ${r.label}: sin saldo (estimado). Recarga en ${r.topUpUrl}`
        : `• ${r.label}: alcanza para ~${r.episodesLeft} episodio(s) (≈ $${Math.max(0, r.balanceUsd ?? 0).toFixed(2)}). Recarga en ${r.topUpUrl}`);
    if (!lines.length) return;
    writeFileSync(flag, todayNY());
    await telegram(`💳 Historias IUL · créditos\n${lines.join("\n")}\nPanel: https://www.isaacplans.com/es/admin/historias`);
  } catch (e) { log(`  (runway check failed: ${(e as Error).message.slice(0, 160)})`); }
}
