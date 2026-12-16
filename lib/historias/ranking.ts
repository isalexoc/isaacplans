/**
 * Popularity of the Historias IUL episodes, from the latest numbers of every platform. Pure (no database), so
 * the dashboard and the test share it.
 *
 * Points = views + 5 per like + 10 per comment + 15 per save + 20 per share. A share is worth the most because
 * it is what makes the platforms show a video to new people, and each step takes more intent than the last.
 * A platform that doesn't share a number adds nothing for it, so points are comparable between episodes as long
 * as the same platforms answer for all of them.
 */
export const WEIGHTS = { views: 1, likes: 5, comments: 10, saves: 15, shares: 20 } as const;

export type Counts = { views: number; likes: number; comments: number; shares: number; saves: number };
export type MetricLike = {
  episodeId: string; platform: string; status: string;
  views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null;
};
export type EpisodeLike = { id: string; number: number; title: string; status: string; format: string | null; pillar: string | null; airDate: string | null };

const KEYS = ["views", "likes", "comments", "shares", "saves"] as const;
const zero = (): Counts => ({ views: 0, likes: 0, comments: 0, shares: 0, saves: 0 });
const hasNumbers = (m: MetricLike | undefined): m is MetricLike => !!m && KEYS.some((k) => m[k] !== null);

export function pointsOf(c: Counts): number {
  return KEYS.reduce((s, k) => s + c[k] * WEIGHTS[k], 0);
}

/** The row to show: the latest, or the one before when today's check couldn't read any number. */
export function usable<T extends MetricLike>(latest: T | undefined, previous: T | undefined): T | undefined {
  return hasNumbers(latest) ? latest : hasNumbers(previous) ? previous : latest;
}

export type Ranked = {
  id: string; number: number; title: string; format: string | null; pillar: string | null;
  counts: Counts; points: number; days: number; pointsPerDay: number;
  /** Likes, comments, shares and saves per 100 views, counting only platforms that report views. */
  engagement: number | null;
  /** The platform that gave it the most points. */
  best: string | null;
  /** Views gained since the previous day checked (null until there are two). */
  gainedViews: number | null;
};
export type RankBy = "puntos" | "vistas" | "ritmo";

export function rankEpisodes(episodes: EpisodeLike[], latest: MetricLike[], previous: MetricLike[], today: string, by: RankBy = "puntos"): Ranked[] {
  const key = (m: MetricLike) => `${m.episodeId}|${m.platform}`;
  const prev = new Map(previous.map((m) => [key(m), m]));
  const byEpisode = new Map<string, MetricLike[]>();
  for (const m of latest) byEpisode.set(m.episodeId, [...(byEpisode.get(m.episodeId) ?? []), m]);

  const out: Ranked[] = [];
  for (const e of episodes) {
    const counts = zero(), seen = zero();
    let best: { platform: string; points: number } | null = null, gained: number | null = null, any = false;
    for (const l of byEpisode.get(e.id) ?? []) {
      const before = prev.get(key(l)), m = usable(l, before);
      if (!hasNumbers(m)) continue;
      any = true;
      const c = zero();
      for (const k of KEYS) { c[k] = m[k] ?? 0; counts[k] += c[k]; if (m.views !== null) seen[k] += c[k]; }
      const p = pointsOf(c);
      if (p > 0 && (!best || p > best.points)) best = { platform: m.platform, points: p };
      if (m === l && l.views !== null && before && before.views !== null) gained = (gained ?? 0) + Math.max(0, l.views - before.views);
    }
    if (!any) continue;
    const days = e.airDate ? Math.max(1, Math.round((Date.parse(today) - Date.parse(e.airDate)) / 864e5)) : 1;
    const points = pointsOf(counts);
    out.push({
      id: e.id, number: e.number, title: e.title, format: e.format, pillar: e.pillar, counts, points, days, pointsPerDay: points / days,
      engagement: seen.views > 0 ? ((seen.likes + seen.comments + seen.shares + seen.saves) / seen.views) * 100 : null,
      best: best?.platform ?? null, gainedViews: gained,
    });
  }
  const value = (r: Ranked) => (by === "vistas" ? r.counts.views : by === "ritmo" ? r.pointsPerDay : r.points);
  return out.sort((a, b) => value(b) - value(a) || b.points - a.points || b.number - a.number);
}

/** Totals per platform across every episode. */
export function platformTotals(latest: MetricLike[], previous: MetricLike[]): { platform: string; posts: number; counts: Counts; points: number }[] {
  const prev = new Map(previous.map((m) => [`${m.episodeId}|${m.platform}`, m]));
  const by = new Map<string, { platform: string; posts: number; counts: Counts; points: number }>();
  for (const l of latest) {
    const m = usable(l, prev.get(`${l.episodeId}|${l.platform}`));
    if (!hasNumbers(m)) continue;
    const t = by.get(m.platform) ?? { platform: m.platform, posts: 0, counts: zero(), points: 0 };
    t.posts++;
    for (const k of KEYS) t.counts[k] += m[k] ?? 0;
    t.points = pointsOf(t.counts);
    by.set(m.platform, t);
  }
  return [...by.values()].sort((a, b) => b.points - a.points);
}

/** Average points per episode for each topic or format: what the audience responds to. */
export function averageBy(ranked: Ranked[], field: "pillar" | "format"): { name: string; episodes: number; average: number }[] {
  const by = new Map<string, { n: number; points: number }>();
  for (const r of ranked) { const k = r[field] ?? "otro", t = by.get(k) ?? { n: 0, points: 0 }; by.set(k, { n: t.n + 1, points: t.points + r.points }); }
  return [...by].map(([name, t]) => ({ name, episodes: t.n, average: t.points / t.n })).sort((a, b) => b.average - a.average);
}
