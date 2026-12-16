import { NextRequest, NextResponse } from "next/server";
import { collectMetrics } from "@/lib/historias/metrics";

export const maxDuration = 120;

/** Daily (vercel.json): views and reactions of every published episode, one row per platform and day. */
export async function GET(req: NextRequest) {
  const secret = req.headers.get("authorization")?.replace("Bearer ", "");
  if (secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await collectMetrics());
}
