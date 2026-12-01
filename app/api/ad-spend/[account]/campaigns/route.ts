import { after, NextRequest, NextResponse } from "next/server";
import { cleanText, isIsoDay } from "@/lib/ad-spend/core";
import { getAdAccount, listMetaCampaigns } from "@/lib/ad-spend/meta";
import { adminOnly, adSpendGuard } from "@/lib/ad-spend/route-guard";
import { addTrackedCampaign, listTrackedCampaigns } from "@/lib/ad-spend/store";
import { syncAdSpend } from "@/lib/ad-spend/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET — Isaac's picker: the ad account's campaigns in Meta, marked when they already count. */
export async function GET(_request: NextRequest, context: { params: Promise<{ account: string }> }) {
  const { account: key } = await context.params;
  const guard = await adSpendGuard(key);
  if ("error" in guard) return guard.error;
  if (!guard.access.isAdmin) return adminOnly();
  const adAccount = await getAdAccount();
  if (!adAccount.ok) return NextResponse.json({ success: false, error: adAccount.error }, { status: 502 });
  const [campaigns, tracked] = await Promise.all([listMetaCampaigns(adAccount.data.id), listTrackedCampaigns(guard.account.key)]);
  if (!campaigns.ok) return NextResponse.json({ success: false, error: campaigns.error }, { status: 502 });
  const counted = new Set(tracked.map((c) => c.metaCampaignId));
  return NextResponse.json({
    success: true,
    adAccount: { name: adAccount.data.name, timezone: adAccount.data.timezone, currency: adAccount.data.currency },
    campaigns: campaigns.data.map((c) => ({ ...c, tracked: counted.has(c.id) })),
  });
}

/**
 * POST — Isaac marks a campaign as billable from a day (and optionally until one). The first
 * sync then reads its whole billable range from Meta.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ account: string }> }) {
  const { account: key } = await context.params;
  try {
    const guard = await adSpendGuard(key, request);
    if ("error" in guard) return guard.error;
    if (!guard.access.isAdmin) return adminOnly();
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const metaCampaignId = typeof body.metaCampaignId === "string" && /^\d{5,30}$/.test(body.metaCampaignId) ? body.metaCampaignId : null;
    const name = cleanText(body.name, 200);
    const billableFrom = isIsoDay(body.billableFrom) ? body.billableFrom : null;
    const billableUntil = body.billableUntil ? (isIsoDay(body.billableUntil) ? body.billableUntil : undefined) : null;
    if (!metaCampaignId || !name) return NextResponse.json({ success: false, error: "Elija una campaña." }, { status: 400 });
    if (!billableFrom) return NextResponse.json({ success: false, error: "Elija desde qué día se cobra." }, { status: 400 });
    if (billableUntil === undefined || (billableUntil && billableUntil < billableFrom)) {
      return NextResponse.json({ success: false, error: "El último día no es válido." }, { status: 400 });
    }
    const added = await addTrackedCampaign(guard.account.key, {
      metaCampaignId,
      name,
      billableFrom,
      billableUntil,
      createdBy: guard.access.userId,
    });
    if (!added) return NextResponse.json({ success: false, error: "Esa campaña ya se está cobrando." }, { status: 409 });
    after(() => syncAdSpend(guard.account.key, { force: true }));
    return NextResponse.json({ success: true, campaign: added });
  } catch (error) {
    console.error(`[ad-spend/${key}/campaigns] POST`, error);
    return NextResponse.json({ success: false, error: "No se pudo guardar." }, { status: 500 });
  }
}
