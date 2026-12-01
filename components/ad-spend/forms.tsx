"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { formatUsd, PAYMENT_METHOD_LABELS_ES, PAYMENT_METHODS, type PaymentMethod } from "@/lib/ad-spend/core";
import { createAdSpendEntry } from "@/lib/ad-spend/api-client";

const CHIP = "rounded-full border px-3 py-1.5 text-sm font-medium transition";
const CHIP_ON = "border-[#07233b] bg-[#07233b] text-white dark:border-white dark:bg-white dark:text-gray-900";
const CHIP_OFF = "border-gray-300 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-900";

/**
 * "Registrar un pago". The advertiser's goes to Isaac to confirm; Isaac's own (money he received)
 * counts at once. Any amount is fine, more than the balance too: the rest stays as a credit.
 */
export function PaymentForm({
  account,
  isAdmin,
  advertiserName,
  today,
  balanceCents,
  onDone,
  onCancel,
}: {
  account: string;
  isAdmin: boolean;
  advertiserName: string;
  today: string;
  balanceCents: number;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(today);
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await createAdSpendEntry(account, { kind: "payment", amount, occurredOn, method, reference, note });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border bg-white p-5 shadow-sm dark:bg-gray-950">
      <h3 className="text-lg font-semibold">{isAdmin ? `Registrar un pago recibido de ${advertiserName}` : "Registrar un pago"}</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {isAdmin
          ? `Cuenta de inmediato y ${advertiserName} recibe un aviso por correo.`
          : "Isaac lo confirma y entonces se descuenta de su saldo. Puede pagar cualquier monto, incluso más de lo que debe: lo demás queda a su favor."}
      </p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="pay-amount">¿Cuánto {isAdmin ? "recibió" : "pagó"}?</Label>
          <div className="relative mt-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
            <Input
              id="pay-amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="pl-7"
            />
          </div>
          {balanceCents > 0 && (
            <button
              type="button"
              onClick={() => setAmount((balanceCents / 100).toFixed(2))}
              className="mt-1.5 text-sm font-medium text-blue-600 hover:underline"
            >
              Todo el saldo: {formatUsd(balanceCents)}
            </button>
          )}
        </div>
        <div>
          <Label htmlFor="pay-date">¿Cuándo?</Label>
          <Input id="pay-date" type="date" max={today} value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} className="mt-1" />
        </div>
      </div>

      <div className="mt-4">
        <Label>¿Cómo?</Label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {PAYMENT_METHODS.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={method === m}
              onClick={() => setMethod(m)}
              className={cn(CHIP, method === m ? CHIP_ON : CHIP_OFF)}
            >
              {PAYMENT_METHOD_LABELS_ES[m]}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="pay-ref">Referencia (opcional)</Label>
          <Input
            id="pay-ref"
            maxLength={120}
            placeholder="Número de confirmación, por ejemplo"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className="mt-1"
          />
        </div>
        <div>
          <Label htmlFor="pay-note">Nota (opcional)</Label>
          <Input id="pay-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1" />
        </div>
      </div>

      {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={submit} disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {isAdmin ? "Registrar pago" : "Enviar pago para confirmar"}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

/** Isaac only: a charge (Meta's tax, a correction up) or a credit (a refund, a correction down). */
export function AdjustmentForm({
  account,
  advertiserName,
  today,
  onDone,
  onCancel,
}: {
  account: string;
  advertiserName: string;
  today: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [direction, setDirection] = useState<"charge" | "credit" | null>(null);
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await createAdSpendEntry(account, { kind: "adjustment", direction, amount, occurredOn, note });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border bg-white p-5 shadow-sm dark:bg-gray-950">
      <h3 className="text-lg font-semibold">Agregar un ajuste</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Para lo que Meta no reporta como gasto (un impuesto, por ejemplo) o para corregir algo. {advertiserName} lo ve en su
        estado de cuenta, con el motivo, y recibe un aviso.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" aria-pressed={direction === "charge"} onClick={() => setDirection("charge")} className={cn(CHIP, direction === "charge" ? CHIP_ON : CHIP_OFF)}>
          Cargo: sube lo que debe
        </button>
        <button type="button" aria-pressed={direction === "credit"} onClick={() => setDirection("credit")} className={cn(CHIP, direction === "credit" ? CHIP_ON : CHIP_OFF)}>
          Crédito: baja lo que debe
        </button>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="adj-amount">Monto</Label>
          <div className="relative mt-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
            <Input id="adj-amount" inputMode="decimal" autoComplete="off" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="pl-7" />
          </div>
        </div>
        <div>
          <Label htmlFor="adj-date">Fecha</Label>
          <Input id="adj-date" type="date" max={today} value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} className="mt-1" />
        </div>
      </div>
      <div className="mt-4">
        <Label htmlFor="adj-note">Motivo</Label>
        <Input id="adj-note" maxLength={500} placeholder="Impuesto de Meta de noviembre, por ejemplo" value={note} onChange={(e) => setNote(e.target.value)} className="mt-1" />
      </div>
      {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={submit} disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Agregar ajuste
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
