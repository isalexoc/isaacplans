import { NextRequest, NextResponse } from "next/server";
import { adSpendGuard } from "@/lib/ad-spend/route-guard";
import { loadAdSpendView } from "@/lib/ad-spend/view";

export const dynamic = "force-dynamic";

/**
 * GET /api/ad-spend/<account>?month=YYYY-MM — the "Gastos de anuncios" page's data, from what is
 * stored (the page asks /sync separately when it is stale, so this never waits on Meta).
 * For the account's line operators (Legal Shield: Ysmael and Isaac).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ account: string }> }) {
  const { account: key } = await context.params;
  try {
    const guard = await adSpendGuard(key);
    if ("error" in guard) return guard.error;
    const view = await loadAdSpendView(
      guard.account,
      { userId: guard.access.userId, isAdmin: guard.access.isAdmin },
      request.nextUrl.searchParams.get("month")
    );
    return NextResponse.json({ success: true, view });
  } catch (error) {
    console.error(`[ad-spend/${key}] GET`, error);
    return NextResponse.json({ success: false, error: "No se pudo cargar la cuenta." }, { status: 500 });
  }
}
