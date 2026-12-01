"use client";

import { useState } from "react";
import { Loader2, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  capitalizeFirst,
  formatDayEs,
  formatMonthEs,
  formatUsd,
  PAYMENT_METHOD_LABELS_ES,
  type LedgerLine,
  type MonthStatement,
} from "@/lib/ad-spend/core";
import { updateAdSpendEntry } from "@/lib/ad-spend/api-client";

const STATUS_LABEL: Record<string, string> = {
  pending: "Por confirmar",
  rejected: "No confirmado",
  cancelled: "Cancelado",
  void: "Anulado",
};

/**
 * "Estado de cuenta": one line per month (opening, spend, adjustments, payments, closing), and the
 * chosen month's lines with the running balance. Lines that don't count (pending, rejected,
 * cancelled, voided) stay visible, greyed, with no balance. Printable.
 */
export function Statement({
  account,
  statements,
  month,
  lines,
  currentMonth,
  multipleCampaigns,
  isAdmin,
  loadingMonth,
  onMonth,
  onChanged,
}: {
  account: string;
  statements: MonthStatement[];
  month: string;
  lines: LedgerLine[];
  currentMonth: string;
  multipleCampaigns: boolean;
  isAdmin: boolean;
  loadingMonth: boolean;
  onMonth: (month: string) => void;
  onChanged: () => void;
}) {
  const selected = statements.find((s) => s.month === month);
  if (!statements.length) return null;

  return (
    <div className="mt-6 rounded-lg border bg-white p-5 shadow-sm dark:bg-gray-950 print:border-0 print:p-0 print:shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Estado de cuenta</h2>
        <Button variant="outline" size="sm" onClick={() => window.print()} className="print:hidden">
          <Printer className="mr-1.5 h-4 w-4" /> Imprimir
        </Button>
      </div>

      {/* One row per month: fits a phone (the closing balance never scrolls off to the side). */}
      <ul className="mt-3 divide-y rounded-md border">
        {statements.map((s) => (
          <li key={s.month}>
            <button
              type="button"
              onClick={() => onMonth(s.month)}
              aria-pressed={s.month === month}
              className={cn(
                "flex w-full items-center justify-between gap-3 p-3 text-left hover:bg-gray-50 dark:hover:bg-gray-900",
                s.month === month && "bg-blue-50/60 dark:bg-blue-950/30"
              )}
            >
              <span className="min-w-0">
                <span className="block font-medium">
                  {capitalizeFirst(formatMonthEs(s.month))}
                  {s.month === currentMonth && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(en curso)</span>}
                </span>
                <span className="block text-xs text-muted-foreground">
                  Gastos {formatUsd(s.spendCents)}
                  {s.adjustmentsCents ? ` · Ajustes ${s.adjustmentsCents > 0 ? "+" : ""}${formatUsd(s.adjustmentsCents)}` : ""}
                  {` · Pagos ${formatUsd(s.paymentsCents)}`}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-xs text-muted-foreground">{s.month === currentMonth ? "Saldo hoy" : "Saldo al cierre"}</span>
                <span className="block font-semibold tabular-nums">{formatUsd(s.closingCents)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      <h3 className="mt-6 text-base font-semibold">Movimientos de {formatMonthEs(month)}</h3>
      {selected && (
        <p className="mt-0.5 text-sm text-muted-foreground">
          Saldo al empezar el mes: <span className="font-medium text-foreground">{formatUsd(selected.openingCents)}</span>
        </p>
      )}
      {loadingMonth ? (
        <div className="flex justify-center p-6 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : lines.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No hubo movimientos este mes.</p>
      ) : (
        <ul className="mt-3 divide-y rounded-md border text-sm">
          {lines.map((line) => (
            <StatementRow
              key={line.key}
              account={account}
              line={line}
              multipleCampaigns={multipleCampaigns}
              isAdmin={isAdmin}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
      {selected && !loadingMonth && (
        <p className="mt-3 text-right text-sm">
          {month === currentMonth ? "Saldo hasta hoy" : "Saldo al cierre del mes"}:{" "}
          <span className="font-semibold tabular-nums">{formatUsd(selected.closingCents)}</span>
        </p>
      )}
    </div>
  );
}

function concept(line: LedgerLine, multipleCampaigns: boolean): string {
  if (line.kind === "spend") return multipleCampaigns && line.campaignName ? `Anuncios en Meta · ${line.campaignName}` : "Anuncios en Meta";
  if (line.kind === "payment") {
    return ["Pago", line.method ? PAYMENT_METHOD_LABELS_ES[line.method] : null, line.reference ? `ref. ${line.reference}` : null]
      .filter(Boolean)
      .join(" · ");
  }
  return `${line.chargeCents > 0 ? "Cargo" : "Crédito"}${line.note ? `: ${line.note}` : ""}`;
}

function StatementRow({
  account,
  line,
  multipleCampaigns,
  isAdmin,
  onChanged,
}: {
  account: string;
  line: LedgerLine;
  multipleCampaigns: boolean;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const counted = line.balanceAfterCents !== null;
  // Crossed out only when it will never count; a pending payment is just waiting.
  const dropped = line.status === "rejected" || line.status === "cancelled" || line.status === "void";
  const canVoid = isAdmin && line.status === "confirmed" && line.entryId;

  async function voidIt() {
    if (!line.entryId) return;
    setBusy(true);
    setError(null);
    try {
      await updateAdSpendEntry(account, line.entryId, { action: "void", note: reason });
      setVoiding(false);
      setReason("");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo anular.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={cn("p-3", !counted && "text-muted-foreground")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">{formatDayEs(line.date)}</div>
          <div>
            <span className={cn(dropped && "line-through decoration-gray-400")}>{concept(line, multipleCampaigns)}</span>
            {line.status !== "spend" && line.status !== "confirmed" && (
              <span className="ml-2 inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200">
                {STATUS_LABEL[line.status] ?? line.status}
              </span>
            )}
          </div>
          {line.kind === "payment" && line.note && <div className="text-xs text-muted-foreground">{line.note}</div>}
          {line.reportedCents !== null && line.reportedCents !== line.creditCents && line.status === "confirmed" && (
            <div className="text-xs text-muted-foreground">Reportado: {formatUsd(line.reportedCents)}</div>
          )}
          {line.status === "void" && line.voidNote && <div className="text-xs text-muted-foreground">Anulado por Isaac: {line.voidNote}</div>}
          {line.reviewNote && (line.status === "rejected" || line.status === "confirmed") && (
            <div className="text-xs text-muted-foreground">Nota de Isaac: {line.reviewNote}</div>
          )}
          {canVoid && !voiding && (
            <button type="button" onClick={() => setVoiding(true)} className="mt-1 block text-xs font-medium text-red-600 hover:underline print:hidden">
              Anular
            </button>
          )}
        </div>
        <div className="shrink-0 text-right">
          <div
            className={cn(
              "font-medium tabular-nums",
              dropped && "line-through decoration-gray-400",
              line.creditCents > 0 && counted && "text-green-700 dark:text-green-400"
            )}
          >
            {line.chargeCents ? `+${formatUsd(line.chargeCents)}` : `−${formatUsd(line.creditCents)}`}
          </div>
          {counted && <div className="text-xs text-muted-foreground tabular-nums">Saldo {formatUsd(line.balanceAfterCents!)}</div>}
        </div>
      </div>
      {voiding && (
        <div className="mt-2 print:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              maxLength={500}
              placeholder="Motivo de la anulación"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="min-w-[200px] flex-1"
            />
            <Button size="sm" variant="destructive" onClick={voidIt} disabled={busy || !reason.trim()}>
              {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Anular
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setVoiding(false)} disabled={busy}>
              Cancelar
            </Button>
          </div>
          {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
        </div>
      )}
    </li>
  );
}
