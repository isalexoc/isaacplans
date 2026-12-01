"use client";

import { useState } from "react";
import { Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDayEs, formatUsd, PAYMENT_METHOD_LABELS_ES, type LedgerEntry } from "@/lib/ad-spend/core";
import { updateAdSpendEntry } from "@/lib/ad-spend/api-client";

/**
 * Payments waiting for Isaac. He confirms one (correcting the amount if the money that arrived
 * differs) or rejects it with a reason; whoever reported it may cancel it meanwhile.
 */
export function PendingPayments({
  account,
  entries,
  viewer,
  onChanged,
}: {
  account: string;
  entries: LedgerEntry[];
  viewer: { userId: string; isAdmin: boolean };
  onChanged: () => void;
}) {
  if (!entries.length) return null;
  return (
    <div className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-5 dark:border-amber-800 dark:bg-amber-950/30">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Clock className="h-5 w-5 text-amber-600" /> Pagos por confirmar
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {viewer.isAdmin
          ? "Confírmelos cuando el dinero le llegue. Si llegó otro monto, corríjalo antes de confirmar."
          : "Todavía no se descuentan de su saldo: Isaac los confirma cuando le llega el dinero."}
      </p>
      <ul className="mt-3 space-y-3">
        {entries.map((e) => (
          <PendingRow key={e.id} account={account} entry={e} viewer={viewer} onChanged={onChanged} />
        ))}
      </ul>
    </div>
  );
}

function PendingRow({
  account,
  entry,
  viewer,
  onChanged,
}: {
  account: string;
  entry: LedgerEntry;
  viewer: { userId: string; isAdmin: boolean };
  onChanged: () => void;
}) {
  const [amount, setAmount] = useState((entry.amountCents / 100).toFixed(2));
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = entry.createdBy === viewer.userId;

  async function act(action: "confirm" | "reject" | "cancel") {
    setBusy(true);
    setError(null);
    try {
      await updateAdSpendEntry(account, entry.id, {
        action,
        ...(action === "confirm" ? { amount } : {}),
        ...(action === "reject" ? { note: reason } : {}),
      });
      // Usually the row goes away with the reload; if it doesn't (a slow or failed reload), it must
      // not stay stuck busy or half-open.
      setRejecting(false);
      setReason("");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-md border bg-white p-4 dark:bg-gray-950">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-lg font-semibold">{formatUsd(entry.amountCents)}</span>
        <span className="text-sm text-muted-foreground">
          {[entry.method ? PAYMENT_METHOD_LABELS_ES[entry.method] : null, formatDayEs(entry.occurredOn)].filter(Boolean).join(" · ")}
        </span>
      </div>
      {(entry.reference || entry.note) && (
        <p className="mt-1 text-sm text-muted-foreground">
          {[entry.reference ? `Referencia: ${entry.reference}` : null, entry.note].filter(Boolean).join(" · ")}
        </p>
      )}

      {viewer.isAdmin ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor={`amt-${entry.id}`} className="mb-1 block text-xs font-medium text-muted-foreground">
                Monto recibido
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
                <Input id={`amt-${entry.id}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-36 pl-7" />
              </div>
            </div>
            <Button onClick={() => act("confirm")} disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Confirmar
            </Button>
            <Button variant="outline" onClick={() => setRejecting((r) => !r)} disabled={busy}>
              Rechazar
            </Button>
          </div>
          {rejecting && (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                maxLength={500}
                placeholder="Motivo (lo verá en su cuenta)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="min-w-[240px] flex-1"
              />
              <Button variant="destructive" onClick={() => act("reject")} disabled={busy || !reason.trim()}>
                Rechazar pago
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-amber-700 dark:text-amber-400">Esperando que Isaac lo confirme</span>
          {mine && (
            <Button variant="ghost" size="sm" onClick={() => act("cancel")} disabled={busy}>
              Cancelar este pago
            </Button>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
    </li>
  );
}
