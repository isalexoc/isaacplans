import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { extractProfileFacts } from "@/lib/live-profile/extract";

/**
 * Turns the client's latest lines into profile facts during a live call (lib/live-profile/extract.ts).
 *
 * The body carries what the client just said. It is passed to Claude and dropped: nothing here logs or
 * stores it (errors log a status only). Middleware enforces admin on /api/admin/*; auth() is the usual
 * second check.
 */
export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_LINES = 20;
const MAX_LINE_CHARS = 1_000;
const MAX_KNOWN_CHARS = 20_000;

const lineList = (value: unknown, max: number): string[] =>
  Array.isArray(value)
    ? value
        .filter((line): line is string => typeof line === "string")
        .map((line) => line.trim().slice(0, MAX_LINE_CHARS))
        .filter(Boolean)
        .slice(-max)
    : [];

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }

  const lines = lineList(body.lines, MAX_LINES);
  if (!lines.length) return NextResponse.json({ ok: false, error: "no lines" }, { status: 400 });
  const known =
    body.known && typeof body.known === "object" && JSON.stringify(body.known).length <= MAX_KNOWN_CHARS
      ? (body.known as Record<string, unknown>)
      : {};

  const result = await extractProfileFacts({
    language: body.language === "en" ? "en" : "es",
    lob: typeof body.lob === "string" ? body.lob.slice(0, 40) : "",
    known,
    earlier: lineList(body.earlier, 8),
    lines,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error, retryable: result.retryable },
      { status: result.retryable ? 502 : 503 }
    );
  }
  return NextResponse.json({ ok: true, extraction: result.extraction, usage: result.usage });
}
