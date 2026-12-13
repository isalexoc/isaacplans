import { NextRequest, NextResponse } from "next/server";
import { runCreditsAlert } from "@/lib/ai-credits/alert";

/** Daily (vercel.json): checks every AI tool's credit and sends Isaac a Telegram line only when one needs a top-up. */
export async function GET(req: NextRequest) {
  const secret = req.headers.get("authorization")?.replace("Bearer ", "");
  if (secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { sent, reports } = await runCreditsAlert();
  return NextResponse.json({ sent, statuses: Object.fromEntries(reports.map((r) => [r.id, r.status])) });
}
