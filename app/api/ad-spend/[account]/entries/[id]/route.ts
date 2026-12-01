import { after, NextRequest, NextResponse } from "next/server";
import { cleanText, parseAmountInput, transitionError, type EntryAction, type EntryStatus } from "@/lib/ad-spend/core";
import { notifyAdvertiser } from "@/lib/ad-spend/notify";
import { accountNow, adSpendGuard } from "@/lib/ad-spend/route-guard";
import { getEntry, transitionEntry } from "@/lib/ad-spend/store";

export const dynamic = "force-dynamic";

const ACTIONS: Record<EntryAction, { from: EntryStatus; to: EntryStatus }> = {
  confirm: { from: "pending", to: "confirmed" },
  reject: { from: "pending", to: "rejected" },
  cancel: { from: "pending", to: "cancelled" },
  void: { from: "confirmed", to: "void" },
};

/**
 * PATCH /api/ad-spend/<account>/entries/<id> — `{ action, amount?, note? }`
 *
 * - confirm (Isaac): a pending payment counts; `amount` corrects it (what was reported is kept).
 * - reject (Isaac, `note` required): it never counts.
 * - cancel (whoever reported it, while pending).
 * - void (Isaac, `note` required): a confirmed entry stops counting; it stays in the history.
 *
 * The change only lands if the entry is still where it was read (two clicks can't confirm twice).
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ account: string; id: string }> }) {
  const { account: key, id } = await context.params;
  try {
    const guard = await adSpendGuard(key, request);
    if ("error" in guard) return guard.error;
    const { account, access } = guard;
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; amount?: unknown; note?: unknown };
    const action = (Object.keys(ACTIONS) as EntryAction[]).find((a) => a === body.action);
    if (!action) return NextResponse.json({ success: false, error: "Acción desconocida." }, { status: 400 });

    const entry = await getEntry(account.key, id);
    if (!entry) return NextResponse.json({ success: false, error: "No se encontró el movimiento." }, { status: 404 });
    const denied = transitionError(entry, action, { userId: access.userId, isAdmin: access.isAdmin });
    if (denied) return NextResponse.json({ success: false, error: denied }, { status: 403 });

    const note = cleanText(body.note, 500);
    if ((action === "reject" || action === "void") && !note) {
      return NextResponse.json({ success: false, error: "Escriba el motivo." }, { status: 400 });
    }
    let amountCents: number | undefined;
    if (action === "confirm" && body.amount !== undefined && body.amount !== null && body.amount !== "") {
      const parsed = parseAmountInput(body.amount);
      if (parsed === null) return NextResponse.json({ success: false, error: "El monto no es válido." }, { status: 400 });
      if (parsed !== entry.amountCents) amountCents = parsed;
    }

    const { from, to } = ACTIONS[action];
    const updated = await transitionEntry(account.key, id, from, to, { by: access.userId, note, amountCents });
    if (!updated) {
      return NextResponse.json({ success: false, error: "Ese movimiento cambió mientras tanto. Recargue la página." }, { status: 409 });
    }

    if (action !== "cancel") {
      const { summary } = await accountNow(account);
      const kind = action === "confirm" ? "confirmed" : action === "reject" ? "rejected" : "voided";
      after(() => notifyAdvertiser(account, { kind, entry: updated }, summary.balanceCents));
    }
    return NextResponse.json({ success: true, entry: updated });
  } catch (error) {
    console.error(`[ad-spend/${key}/entries/${id}] PATCH`, error);
    return NextResponse.json({ success: false, error: "No se pudo guardar." }, { status: 500 });
  }
}
