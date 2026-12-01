"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Loader2, RefreshCw, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDayEs, formatMonthEs, formatUsd, monthOf } from "@/lib/ad-spend/core";
import { fetchAdSpendView, syncAdSpendNow } from "@/lib/ad-spend/api-client";
import { balancePhrase } from "@/lib/ad-spend/notice-text";
import type { AdSpendView } from "@/lib/ad-spend/view-types";
import { AdjustmentForm, PaymentForm } from "./forms";
import { PendingPayments } from "./pending-payments";
import { Statement } from "./statement";
import { CampaignsPanel } from "./campaigns-panel";

/** "hace 3 min" under an hour, else the day and time in the ad account's time zone. */
function updatedLabel(iso: string | null, timeZone: string): string {
  if (!iso) return "Todavía no se ha actualizado";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "Actualizado hace un momento";
  if (minutes < 60) return `Actualizado hace ${minutes} min`;
  return `Actualizado el ${new Date(iso).toLocaleString("es-US", { timeZone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`;
}

/**
 * "Gastos de anuncios": what the advertiser's Meta campaign has cost, what he paid, what he owes.
 * Shows the stored numbers at once, then asks Meta for fresh ones when they're over 10 minutes old.
 */
export default function AdSpendPage({ account }: { account: string }) {
  const [view, setView] = useState<AdSpendView | null>(null);
  const [month, setMonthState] = useState<string | null>(null);
  // The month on screen right now: a sync that finishes later reloads THIS month, not the one
  // that was showing when it started.
  const monthRef = useRef<string | null>(null);
  const setMonth = useCallback((m: string) => {
    monthRef.current = m;
    setMonthState(m);
  }, []);
  const [loading, setLoading] = useState(true);
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [form, setForm] = useState<"payment" | "adjustment" | null>(null);
  const autoSynced = useRef(false);

  const load = useCallback(
    async (wanted?: string | null) => {
      try {
        const next = await fetchAdSpendView(account, wanted ?? undefined);
        // A reply for a month the user already left is dropped.
        if (wanted && monthRef.current && wanted !== monthRef.current) return next;
        setView(next);
        setMonth(next.month);
        setLoadError(null);
        return next;
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "No se pudo cargar.");
        return null;
      } finally {
        setLoading(false);
        setLoadingMonth(false);
      }
    },
    [account, setMonth]
  );

  const sync = useCallback(
    async (force: boolean) => {
      setSyncing(true);
      try {
        await syncAdSpendNow(account, force);
      } catch {
        /* the stored numbers stay; the sync line shows the last error */
      }
      await load(monthRef.current);
      setSyncing(false);
    },
    [account, load]
  );

  useEffect(() => {
    void load().then((first) => {
      if (first?.sync.stale && !autoSynced.current) {
        autoSynced.current = true;
        void (async () => {
          setSyncing(true);
          try {
            await syncAdSpendNow(account, false);
          } catch {
            /* shown on the sync line */
          }
          await load(monthRef.current ?? first.month);
          setSyncing(false);
        })();
      }
    });
  }, [account, load]);

  if (loading) {
    return (
      <Shell>
        <div className="flex justify-center p-16 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </Shell>
    );
  }
  if (!view) {
    return (
      <Shell>
        <p className="mt-8 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{loadError ?? "No se pudo cargar."}</p>
      </Shell>
    );
  }

  const { summary, viewer } = view;
  const isAdmin = viewer.isAdmin;
  const done = () => {
    setForm(null);
    void load(month);
  };
  const owes = summary.balanceCents > 0;
  const credit = summary.balanceCents < 0;

  return (
    <Shell homePath={view.homePath}>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 sm:text-3xl">Gastos de anuncios</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Lo que se ha gastado en la campaña de Legal Shield en Meta y lo que queda por pagar{isAdmin ? "" : "le a Isaac"}.
      </p>

      {/* Freshness, and what went wrong with Meta if anything did. */}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground print:hidden">
        <span>
          {syncing ? "Actualizando desde Meta…" : updatedLabel(view.sync.lastSuccessAt, view.sync.timezone)}
          {isAdmin && view.sync.adAccountName ? ` · ${view.sync.adAccountName}` : ""}
        </span>
        {view.campaigns.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => sync(isAdmin)} disabled={syncing}>
            <RefreshCw className={cn("mr-1.5 h-4 w-4", syncing && "animate-spin")} /> Actualizar
          </Button>
        )}
      </div>
      {view.sync.lastError && (
        <p className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300 print:hidden">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {view.sync.lastError}
        </p>
      )}
      {isAdmin && !view.sync.configured && (
        <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300 print:hidden">
          Falta conectar Meta: agregue <code>META_ADS_READ_TOKEN</code> en Vercel (pasos en LEGAL_SHIELD_INTAKE_SETUP.md).
        </p>
      )}

      {!isAdmin && view.campaigns.length === 0 && (
        <p className="mt-3 rounded-md border bg-white p-3 text-sm text-muted-foreground dark:bg-gray-950">
          Isaac todavía no ha conectado la campaña. Cuando lo haga, aquí verá lo gastado cada día.
        </p>
      )}

      {/* The balance. */}
      <div className="mt-6 rounded-lg border bg-white p-6 shadow-sm dark:bg-gray-950">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Wallet className="h-4 w-4" /> Saldo actual
            </p>
            <p
              className={cn(
                "mt-1 text-4xl font-bold tabular-nums sm:text-5xl",
                owes ? "text-amber-700 dark:text-amber-400" : credit ? "text-green-700 dark:text-green-400" : "text-gray-900 dark:text-gray-100"
              )}
            >
              {formatUsd(Math.abs(summary.balanceCents))}
            </p>
            <p className="mt-1 text-sm font-medium">{owes ? "Por pagar" : credit ? "A su favor" : "Al día"}</p>
          </div>
          {summary.since && (
            <p className="text-sm text-muted-foreground sm:text-right">
              Cuenta desde el {formatDayEs(summary.since)}
              <br />
              Incluye lo gastado hoy hasta ahora
            </p>
          )}
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-4">
          <Stat label="Gastado hoy" cents={summary.spendTodayCents} />
          <Stat label={`Gastado en ${formatMonthEs(monthOf(view.today)).split(" ")[0]}`} cents={summary.spendMonthCents} />
          <Stat label="Gastado en total" cents={summary.spendCents} />
          <Stat label="Pagado en total" cents={summary.paymentsCents} />
        </dl>
        {summary.adjustmentsCents !== 0 && (
          <p className="mt-3 text-sm text-muted-foreground">
            Ajustes: {summary.adjustmentsCents > 0 ? "+" : ""}
            {formatUsd(summary.adjustmentsCents)}
          </p>
        )}
        {summary.pendingCount > 0 && (
          <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
            Por confirmar: {formatUsd(summary.pendingCents)} ({summary.pendingCount} {summary.pendingCount === 1 ? "pago" : "pagos"}).
            {isAdmin ? "Cuando" : "Cuando Isaac"} {summary.pendingCount === 1 ? "lo confirme" : "los confirme"}, el saldo quedará así:{" "}
            {balancePhrase(summary.balanceIfConfirmedCents)}.
          </p>
        )}
      </div>

      {/* What to do. */}
      <div className="mt-4 flex flex-wrap gap-2 print:hidden">
        {form !== "payment" && (
          <Button onClick={() => setForm("payment")}>{isAdmin ? "Registrar un pago recibido" : "Registrar un pago"}</Button>
        )}
        {isAdmin && form !== "adjustment" && (
          <Button variant="outline" onClick={() => setForm("adjustment")}>
            Agregar un ajuste
          </Button>
        )}
      </div>
      {form === "payment" && (
        <div className="mt-4 print:hidden">
          <PaymentForm
            account={view.account}
            isAdmin={isAdmin}
            advertiserName={view.advertiserName}
            today={view.today}
            balanceCents={summary.balanceIfConfirmedCents}
            onDone={done}
            onCancel={() => setForm(null)}
          />
        </div>
      )}
      {form === "adjustment" && isAdmin && (
        <div className="mt-4 print:hidden">
          <AdjustmentForm account={view.account} advertiserName={view.advertiserName} today={view.today} onDone={done} onCancel={() => setForm(null)} />
        </div>
      )}

      <div className="print:hidden">
        <PendingPayments account={view.account} entries={view.pending} viewer={viewer} onChanged={() => void load(month)} />
      </div>

      <Statement
        account={view.account}
        statements={view.statements}
        month={month ?? view.month}
        lines={view.lines}
        currentMonth={monthOf(view.today)}
        multipleCampaigns={view.campaigns.length > 1}
        isAdmin={isAdmin}
        loadingMonth={loadingMonth}
        onMonth={(m) => {
          setLoadingMonth(true);
          setMonth(m);
          void load(m);
        }}
        onChanged={() => void load(month)}
      />

      <CampaignsPanel account={view.account} campaigns={view.campaigns} isAdmin={isAdmin} today={view.today} onChanged={() => void load(month)} />

      <p className="mt-6 text-xs text-muted-foreground">
        Los gastos son el «importe gastado» que Meta reporta para cada día (hora de la cuenta publicitaria). Meta puede
        corregir los últimos días; esta página los vuelve a leer sola.
      </p>
    </Shell>
  );
}

function Stat({ label, cents }: { label: string; cents: number }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{formatUsd(cents)}</dd>
    </div>
  );
}

function Shell({ children, homePath }: { children: React.ReactNode; homePath?: string }) {
  return (
    <main className="min-h-screen bg-gradient-to-b from-gray-50 to-white dark:from-gray-950 dark:to-gray-950 print:bg-white">
      <div className="container mx-auto max-w-5xl px-4 py-8">
        {homePath && (
          <Link href={homePath} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground print:hidden">
            <ArrowLeft className="h-4 w-4" /> Solicitudes de clientes
          </Link>
        )}
        {children}
      </div>
    </main>
  );
}
