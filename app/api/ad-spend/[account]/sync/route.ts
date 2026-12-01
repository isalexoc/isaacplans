import { NextRequest, NextResponse } from "next/server";
import { adSpendGuard } from "@/lib/ad-spend/route-guard";
import { syncAdSpend } from "@/lib/ad-spend/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/ad-spend/<account>/sync — read Meta's latest spend into the database. A page view
 * only syncs when the stored numbers are stale; Isaac's "Actualizar" (`force`) always does
 * (never twice within 15 seconds). Read-only on Meta's side.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ account: string }> }) {
  const { account: key } = await context.params;
  const guard = await adSpendGuard(key, request);
  if ("error" in guard) return guard.error;
  const body = (await request.json().catch(() => ({}))) as { force?: unknown };
  const outcome = await syncAdSpend(guard.account.key, { force: guard.access.isAdmin && body.force === true });
  if (outcome.status === "error" && !guard.access.isAdmin) {
    return NextResponse.json({ success: true, outcome: { status: "error", error: "No se pudo actualizar desde Meta." } });
  }
  return NextResponse.json({ success: true, outcome });
}
