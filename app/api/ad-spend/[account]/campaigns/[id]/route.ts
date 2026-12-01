import { after, NextRequest, NextResponse } from "next/server";
import { isIsoDay } from "@/lib/ad-spend/core";
import { adminOnly, adSpendGuard } from "@/lib/ad-spend/route-guard";
import { listTrackedCampaigns, removeTrackedCampaign, updateTrackedCampaign } from "@/lib/ad-spend/store";
import { syncAdSpend } from "@/lib/ad-spend/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ account: string; id: string }> };

/**
 * PATCH — Isaac changes a billable campaign's days: `{ billableFrom?, billableUntil? }` (null
 * clears the last day). Moving the first day earlier re-reads the campaign from it.
 */
export async function PATCH(request: NextRequest, context: Ctx) {
  const { account: key, id } = await context.params;
  try {
    const guard = await adSpendGuard(key, request);
    if ("error" in guard) return guard.error;
    if (!guard.access.isAdmin) return adminOnly();
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const current = (await listTrackedCampaigns(guard.account.key)).find((c) => c.id === id);
    if (!current) return NextResponse.json({ success: false, error: "No se encontró la campaña." }, { status: 404 });

    const patch: { billableFrom?: string; billableUntil?: string | null } = {};
    if (body.billableFrom !== undefined) {
      if (!isIsoDay(body.billableFrom)) return NextResponse.json({ success: false, error: "El primer día no es válido." }, { status: 400 });
      patch.billableFrom = body.billableFrom;
    }
    if (body.billableUntil !== undefined) {
      if (body.billableUntil !== null && body.billableUntil !== "" && !isIsoDay(body.billableUntil)) {
        return NextResponse.json({ success: false, error: "El último día no es válido." }, { status: 400 });
      }
      patch.billableUntil = isIsoDay(body.billableUntil) ? body.billableUntil : null;
    }
    const from = patch.billableFrom ?? current.billableFrom;
    const until = patch.billableUntil !== undefined ? patch.billableUntil : current.billableUntil;
    if (until && until < from) return NextResponse.json({ success: false, error: "El último día va antes del primero." }, { status: 400 });

    const updated = await updateTrackedCampaign(guard.account.key, id, patch);
    if (!updated) return NextResponse.json({ success: false, error: "No se encontró la campaña." }, { status: 404 });
    after(() => syncAdSpend(guard.account.key, { force: true }));
    return NextResponse.json({ success: true, campaign: updated });
  } catch (error) {
    console.error(`[ad-spend/${key}/campaigns/${id}] PATCH`, error);
    return NextResponse.json({ success: false, error: "No se pudo guardar." }, { status: 500 });
  }
}

/** DELETE — Isaac stops counting a campaign at all (its spend leaves the balance). */
export async function DELETE(_request: NextRequest, context: Ctx) {
  const { account: key, id } = await context.params;
  const guard = await adSpendGuard(key);
  if ("error" in guard) return guard.error;
  if (!guard.access.isAdmin) return adminOnly();
  const removed = await removeTrackedCampaign(guard.account.key, id);
  return removed
    ? NextResponse.json({ success: true })
    : NextResponse.json({ success: false, error: "No se encontró la campaña." }, { status: 404 });
}
