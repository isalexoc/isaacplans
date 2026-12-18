import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { syncProfileToCrm } from "@/lib/live-profile/store";

/**
 * «Guardar en el CRM»: writes a saved profile to its linked contact as one plain-text note, created
 * the first time and updated in place after that (lib/live-profile/store.ts → syncProfileToCrm).
 * Admin-only (middleware); the profile must belong to the caller.
 */
export const runtime = "nodejs";

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  let body: { id?: unknown; language?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }
  const id = typeof body.id === "string" && /^[\w-]{1,80}$/.test(body.id) ? body.id : null;
  if (!id) return NextResponse.json({ ok: false, error: "id required" }, { status: 400 });
  try {
    const result = await syncProfileToCrm(userId, id, body.language === "en" ? "en" : "es");
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[live-profile] crm-note:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ ok: false, error: "Could not write to the CRM" }, { status: 500 });
  }
}
