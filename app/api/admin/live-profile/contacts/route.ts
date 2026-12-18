import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { searchCrmContacts } from "@/lib/live-profile/store";

/** CRM contact search for linking a live client profile (name, phone or email). Admin-only. */
export const runtime = "nodejs";

export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ ok: true, contacts: [] });
  try {
    return NextResponse.json({ ok: true, contacts: await searchCrmContacts(q) });
  } catch (error) {
    console.error("[live-profile] contact search:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, error: "CRM search failed" }, { status: 502 });
  }
}
