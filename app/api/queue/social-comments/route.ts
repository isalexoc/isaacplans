import { NextResponse, type NextRequest } from "next/server";
import { verifyQStashRequest } from "@/lib/qstash/verify";
import { checkComments } from "@/lib/social-comments/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * QStash calls this every 15 minutes (schedule "social-comments", created by `pnpm social:comments-schedule`).
 * A quiet run doesn't touch Neon (see lib/social-comments/run.ts). 500 = try again: a comment was saved but its
 * Telegram line didn't go out.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  if (!(await verifyQStashRequest(req, rawBody))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await checkComments({ retry: Number(req.headers.get("upstash-retried") ?? 0) > 0 }));
  } catch (e) {
    console.error("[social-comments]", (e as Error).message);
    return NextResponse.json({ error: "retry" }, { status: 500 });
  }
}
