import { after, NextRequest, NextResponse } from "next/server";
import { validateAdjustmentInput, validatePaymentInput } from "@/lib/ad-spend/core";
import { notifyAdvertiser, notifyPaymentReported } from "@/lib/ad-spend/notify";
import { accountNow, adminOnly, adSpendGuard } from "@/lib/ad-spend/route-guard";
import { insertEntry } from "@/lib/ad-spend/store";

export const dynamic = "force-dynamic";

/**
 * POST /api/ad-spend/<account>/entries
 *
 * - `{ kind: "payment", amount, occurredOn, method, reference?, note? }`: the advertiser reports a
 *   payment → pending until Isaac confirms it (Telegram to Isaac). Isaac adding one himself (money
 *   he received) → confirmed at once (email to the advertiser).
 * - `{ kind: "adjustment", direction: "charge" | "credit", amount, occurredOn, note }`: Isaac only
 *   (Meta's tax, a refund, a correction) → confirmed (email to the advertiser).
 */
export async function POST(request: NextRequest, context: { params: Promise<{ account: string }> }) {
  const { account: key } = await context.params;
  try {
    const guard = await adSpendGuard(key, request);
    if ("error" in guard) return guard.error;
    const { account, access } = guard;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const { today } = await accountNow(account);

    if (body.kind === "payment") {
      const input = validatePaymentInput(body, today);
      if (!input.ok) return NextResponse.json({ success: false, error: input.error }, { status: 400 });
      const entry = await insertEntry(account.key, {
        kind: "payment",
        ...input.value,
        status: access.isAdmin ? "confirmed" : "pending",
        createdBy: access.userId,
        reviewedBy: access.isAdmin ? access.userId : null,
      });
      const { summary } = await accountNow(account);
      after(() =>
        access.isAdmin
          ? notifyAdvertiser(account, { kind: "recorded", entry }, summary.balanceCents)
          : notifyPaymentReported(account, entry, {
              balanceCents: summary.balanceCents,
              // This payment alone (other pending ones may still be waiting too).
              balanceIfConfirmedCents: summary.balanceCents - entry.amountCents,
            })
      );
      return NextResponse.json({ success: true, entry });
    }

    if (body.kind === "adjustment") {
      if (!access.isAdmin) return adminOnly();
      const input = validateAdjustmentInput(body, today);
      if (!input.ok) return NextResponse.json({ success: false, error: input.error }, { status: 400 });
      const entry = await insertEntry(account.key, {
        kind: "adjustment",
        amountCents: input.value.amountCents,
        occurredOn: input.value.occurredOn,
        method: null,
        reference: null,
        note: input.value.note,
        status: "confirmed",
        createdBy: access.userId,
        reviewedBy: access.userId,
      });
      const { summary } = await accountNow(account);
      after(() => notifyAdvertiser(account, { kind: "adjusted", entry }, summary.balanceCents));
      return NextResponse.json({ success: true, entry });
    }

    return NextResponse.json({ success: false, error: "Tipo de movimiento desconocido." }, { status: 400 });
  } catch (error) {
    console.error(`[ad-spend/${key}/entries] POST`, error);
    return NextResponse.json({ success: false, error: "No se pudo guardar." }, { status: 500 });
  }
}
