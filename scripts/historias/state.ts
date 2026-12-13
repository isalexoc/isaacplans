/** The series' memory: every episode (status, schedule, results, metrics) and the recurring cast. */
import { CAST_DIR, STATE_FILE } from "./config";
import { readJson, writeJson } from "./util";

export type PlatformResult = { status: "published" | "failed"; platformPostId?: string; permalink?: string; error?: string; at: string };
export type EpisodeRecord = {
  number: number;
  id: string;                    // "ep02-la-carta-de-mama" (stable; used as organic:<id>)
  title: string;
  format: string;
  pillar: string;
  hook: string;
  folder: string;                // absolute path of the episode folder
  status: "producing" | "ready" | "held" | "published" | "failed";
  createdAt: string;
  /** New York date the episode is assigned to (YYYY-MM-DD). */
  airDate?: string;
  results?: Record<string, PlatformResult>;
  metrics?: { at: string; totals: Record<string, number>; byPlatform: Record<string, Record<string, number>> };
  costUsd?: number;
  note?: string;
};
export type SeriesState = { episodes: EpisodeRecord[] };

export function loadState(): SeriesState {
  return readJson<SeriesState>(STATE_FILE, { episodes: [] });
}
export function saveState(s: SeriesState): void {
  s.episodes.sort((a, b) => a.number - b.number);
  writeJson(STATE_FILE, s);
}
export function upsertEpisode(e: EpisodeRecord): void {
  const s = loadState();
  const i = s.episodes.findIndex((x) => x.id === e.id);
  if (i >= 0) s.episodes[i] = e; else s.episodes.push(e);
  saveState(s);
}
export function nextNumber(s: SeriesState): number {
  return s.episodes.reduce((m, e) => Math.max(m, e.number), 0) + 1;
}

export type RecurringCast = { key: string; name: string; age: number; gender: "male" | "female"; description: string; portrait: string; episodes: string[] };
export function castIndex(): RecurringCast[] {
  return readJson<RecurringCast[]>(`${CAST_DIR}/elenco.json`, []);
}
export function saveCastIndex(c: RecurringCast[]): void {
  writeJson(`${CAST_DIR}/elenco.json`, c);
}
