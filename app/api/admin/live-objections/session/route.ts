import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { liveListenSessions } from "@/lib/db/schema";
import {
  LIVE_STOP_REASONS,
  type LiveSessionReport,
  type LiveStopReason,
} from "@/lib/live-objections/session-types";

/**
 * Stores a live-listening session's health report: at start, every 5 minutes while it runs, and
 * at the end (lib/live-objections/engine.ts). Numbers and reason codes only — the body has no field
 * that could carry transcript text, and lastError is the vendor's error code or an HTTP status.
 *
 * Touches Neon only while a call is being listened to (a handful of writes per call), never on a
 * schedule, so it keeps to the QStash-not-polling rule in CLAUDE.md.
 *
 * Middleware enforces admin on /api/admin/*. The end report on a tab close arrives as a beacon with
 * the session cookie only; if that cookie is stale it is refused, and the dashboard shows the
 * session as having no end report — which is itself the honest answer.
 */
export const runtime = "nodejs";

const MAX_MS = 24 * 60 * 60_000;
const EVENTS = new Set(["start", "heartbeat", "end"]);
const REASONS = new Set<string>(LIVE_STOP_REASONS);

const int = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_MS, Math.max(0, Math.round(value)))
    : 0;
const short = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ ok: false }, { status: 401 });

  let raw: Partial<LiveSessionReport>;
  try {
    raw = (await req.json()) as Partial<LiveSessionReport>;
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }

  const id = typeof raw.id === "string" && /^[\w-]{8,64}$/.test(raw.id) ? raw.id : null;
  const event = typeof raw.event === "string" && EVENTS.has(raw.event) ? raw.event : null;
  if (!id || !event) return NextResponse.json({ ok: false, error: "bad report" }, { status: 400 });

  const now = new Date();
  const listenedMs = int(raw.listenedMs);
  const endReason =
    event === "end" && typeof raw.endReason === "string" && REASONS.has(raw.endReason)
      ? (raw.endReason as LiveStopReason)
      : null;

  const values = {
    lob: short(raw.lob, 40),
    language: raw.language === "es" ? "es" : raw.language === "en" ? "en" : null,
    surface: short(raw.surface, 20),
    lastSeenAt: now,
    listenedMs,
    connectedMs: Math.min(listenedMs, int(raw.connectedMs)),
    longestDeafMs: int(raw.longestDeafMs),
    reconnects: Math.min(100_000, int(raw.reconnects)),
    drops: Math.min(100_000, int(raw.drops)),
    objectionsFired: Math.min(100_000, int(raw.objectionsFired)),
    heardAudio: raw.heardAudio === true,
    lastError: short(raw.lastError, 300),
    ...(event === "end" ? { endedAt: now, endReason: endReason ?? "user" } : {}),
  };

  try {
    await db
      .insert(liveListenSessions)
      .values({
        id,
        userId,
        startedAt: new Date(now.getTime() - listenedMs),
        ...values,
      })
      .onConflictDoUpdate({
        target: liveListenSessions.id,
        set: values,
        // A session id belongs to the agent who started it.
        where: sql`${liveListenSessions.userId} = ${userId}`,
      });
  } catch (error) {
    console.error(
      "[live-objections/session] could not store report:",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
