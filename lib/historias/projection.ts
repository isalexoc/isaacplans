/**
 * Will the prepaid AI credits last? Gemini and Anthropic don't expose their balance by API, so Isaac records a
 * balance (read in their console) or a top-up, and the estimate subtracts what the series spent since.
 * Runway = estimated balance ÷ average cost of a finished episode; one episode airs per day.
 */
import { fromMicros, ledgerFor, listEpisodes, providerSpendAfter, spendByEpisode, type EpisodeRow, type SpendProvider } from "./store";

export const PREPAID: { provider: "gemini" | "anthropic"; label: string; usedFor: string; topUpUrl: string; fallbackPerEpisode: number }[] = [
  { provider: "gemini", label: "Gemini", usedFor: "Video (Omni) e imágenes de los personajes", topUpUrl: "https://aistudio.google.com/billing", fallbackPerEpisode: 14 },
  { provider: "anthropic", label: "Claude (Anthropic)", usedFor: "Guion, revisiones y control de calidad", topUpUrl: "https://console.anthropic.com/settings/billing", fallbackPerEpisode: 2 },
];
/** Fewer episodes left than this = "recarga pronto". */
export const LOW_EPISODES = 5;

export type ProviderRunway = {
  provider: "gemini" | "anthropic"; label: string; usedFor: string; topUpUrl: string;
  balanceUsd: number | null; asOf: Date | null; spentSinceUsd: number; perEpisodeUsd: number; perEpisodeFromData: boolean;
  episodesLeft: number | null; lastsUntil: string | null; status: "ok" | "low" | "empty" | "unknown";
};
export type SeriesProjection = {
  runway: ProviderRunway[];
  avgEpisodeUsd: number; episodesCounted: number;
  next7Usd: number; next30Usd: number; spentThisMonthUsd: number; spentLast30Usd: number;
  episodes: (EpisodeRow & { costByProvider?: Record<SpendProvider, number> })[];
};

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);
const nyDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export async function seriesProjection(): Promise<SeriesProjection> {
  const episodes = await listEpisodes(90);
  const byEp = await spendByEpisode(episodes.map((e) => e.id));
  const finished = episodes.filter((e) => e.status === "ready" || e.status === "published").slice(0, 10);

  // Average per finished episode over the last 30 days of spend, held attempts included (they are part of the real
  // cost). Only episodes the engine recorded spend for count (Ep01 was made by hand: no cost data).
  const since30 = addDays(new Date(), -30);
  // Series episodes only: other videos made with the same keys (e.g. a one-off for Ysmael) still lower the
  // balance estimate below, but not the series' averages and totals.
  const sumBy = (from: Date) => {
    const out: Record<SpendProvider, number> = { gemini: 0, anthropic: 0, elevenlabs: 0, other: 0 };
    for (const e of episodes) if (e.createdAt > from) for (const [p, v] of Object.entries(byEp.get(e.id) ?? {})) out[p as SpendProvider] += v;
    return out;
  };
  const last30 = sumBy(since30);
  const finished30 = episodes.filter((e) => (e.status === "ready" || e.status === "published") && e.createdAt > since30 && byEp.has(e.id)).length;
  const perProvider = (p: SpendProvider, fallback: number) => {
    if (finished30 > 0 && last30[p] > 0) return { usd: last30[p] / finished30, fromData: true };
    const known = finished.map((e) => byEp.get(e.id)?.[p] ?? 0).filter((x) => x > 0);
    return known.length ? { usd: known.reduce((a, b) => a + b, 0) / known.length, fromData: true } : { usd: fallback, fromData: false };
  };

  const runway: ProviderRunway[] = [];
  for (const p of PREPAID) {
    const per = perProvider(p.provider, p.fallbackPerEpisode);
    const entries = await ledgerFor(p.provider);
    const lastBalanceIdx = entries.map((e) => e.kind).lastIndexOf("balance");
    let balanceUsd: number | null = null, asOf: Date | null = null, spentSinceUsd = 0;
    if (lastBalanceIdx >= 0 || entries.length) {
      const base = lastBalanceIdx >= 0 ? entries[lastBalanceIdx] : null;
      asOf = base?.createdAt ?? entries[0].createdAt;
      const topups = entries.slice(lastBalanceIdx + 1).filter((e) => e.kind === "topup").reduce((s, e) => s + fromMicros(e.amountMicros), 0);
      spentSinceUsd = await providerSpendAfter(p.provider, asOf);
      // Top-ups with no balance ever recorded start from zero (we only know what was added).
      balanceUsd = (base ? fromMicros(base.amountMicros) : 0) + topups - spentSinceUsd;
    }
    const episodesLeft = balanceUsd === null ? null : Math.max(0, Math.floor(balanceUsd / Math.max(per.usd, 0.01)));
    runway.push({
      ...p, balanceUsd, asOf, spentSinceUsd, perEpisodeUsd: per.usd, perEpisodeFromData: per.fromData,
      episodesLeft, lastsUntil: episodesLeft === null ? null : nyDate(addDays(new Date(), episodesLeft)),
      status: balanceUsd === null ? "unknown" : balanceUsd <= 0.5 ? "empty" : (episodesLeft ?? 0) < LOW_EPISODES ? "low" : "ok",
    });
  }

  const allProviders = (["gemini", "anthropic", "elevenlabs", "other"] as SpendProvider[]);
  const avgEpisodeUsd = runway.reduce((s, r) => s + r.perEpisodeUsd, 0);
  const monthStart = new Date(`${nyDate(new Date()).slice(0, 8)}01T05:00:00Z`);
  const month = sumBy(monthStart);
  return {
    runway,
    avgEpisodeUsd,
    episodesCounted: finished30 || finished.length,
    next7Usd: avgEpisodeUsd * 7,
    next30Usd: avgEpisodeUsd * 30,
    spentThisMonthUsd: allProviders.reduce((s, p) => s + month[p], 0),
    spentLast30Usd: allProviders.reduce((s, p) => s + last30[p], 0),
    episodes: episodes.map((e) => ({ ...e, costByProvider: byEp.get(e.id) })),
  };
}
