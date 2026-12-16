/** Offline checks of the Historias IUL ranking: `pnpm test:historias-ranking`. */
import assert from "node:assert/strict";
import { averageBy, platformTotals, pointsOf, rankEpisodes, type EpisodeLike, type MetricLike } from "@/lib/historias/ranking";

const ep = (n: number, airDate: string, pillar = "retiro"): EpisodeLike => ({ id: `ep${n}`, number: n, title: `Ep ${n}`, status: "published", format: "drama", pillar, airDate });
const m = (n: number, platform: string, views: number | null, likes: number | null = 0, extra: Partial<MetricLike> = {}): MetricLike =>
  ({ episodeId: `ep${n}`, platform, status: "ok", views, likes, comments: 0, shares: 0, saves: 0, ...extra });

assert.equal(pointsOf({ views: 100, likes: 2, comments: 1, shares: 1, saves: 1 }), 100 + 10 + 10 + 20 + 15);

const eps = [ep(1, "2026-12-12"), ep(2, "2026-12-13"), ep(3, "2026-12-15", "legado"), ep(4, "2026-12-16")];
const latest = [m(1, "youtube", 500), m(2, "youtube", 300), m(2, "instagram", null, 60), m(3, "youtube", 400)];
const order = (by?: "puntos" | "vistas" | "ritmo") => rankEpisodes(eps, latest, [], "2026-12-16", by).map((r) => r.number);

// Likes count toward popularity even where the platform hides its views; an episode with no numbers isn't ranked.
assert.deepEqual(order(), [2, 1, 3]);
assert.deepEqual(order("vistas"), [1, 3, 2]);
assert.deepEqual(order("ritmo"), [3, 2, 1]); // 400/1 day, 600/3, 500/4

// Engagement ignores platforms without views (it would divide Instagram's likes by YouTube's views).
const two = rankEpisodes(eps, latest, [], "2026-12-16").find((r) => r.number === 2)!;
assert.equal(two.engagement, 0);
assert.equal(two.counts.likes, 60);

// Growth needs two days; a day the platform didn't answer keeps the last known numbers and claims no growth.
const day = (today: MetricLike, before: MetricLike) => rankEpisodes([ep(1, "2026-12-12")], [today], [before], "2026-12-16")[0];
assert.equal(day(m(1, "youtube", 500), m(1, "youtube", 420)).gainedViews, 80);
const failed = day(m(1, "youtube", null, null, { status: "reconnect", comments: null, shares: null, saves: null }), m(1, "youtube", 420));
assert.equal(failed.counts.views, 420);
assert.equal(failed.gainedViews, null);
assert.equal(rankEpisodes([ep(1, "2026-12-12")], latest, [], "2026-12-16")[0].gainedViews, null);

// Aired today or tomorrow: never divides by zero.
assert.equal(rankEpisodes([ep(3, "2026-12-16")], latest, [], "2026-12-16")[0].days, 1);

assert.deepEqual(platformTotals(latest, []).map((t) => [t.platform, t.posts, t.points]), [["youtube", 3, 1200], ["instagram", 1, 300]]);
assert.deepEqual(averageBy(rankEpisodes(eps, latest, [], "2026-12-16"), "pillar").map((a) => [a.name, a.episodes, a.average]), [["retiro", 2, 550], ["legado", 1, 400]]);
console.log("historias ranking: ok");
