/**
 * The words of the ad-spend notices: a Telegram line to Isaac when the advertiser reports a
 * payment, and an email to the advertiser when Isaac decides (or adds something himself).
 *
 * Plain Spanish, amounts and dates only: never a card or bank number (none is ever collected).
 * What the advertiser typed (reference, note) is plain text in Telegram and escaped in the email.
 *
 * Pure: `pnpm test:ad-spend` checks it.
 */

import { formatDayEs, formatUsd, PAYMENT_METHOD_LABELS_ES, type LedgerEntry } from "./core";

/** "debe $45.20" / "tiene $10.00 a favor" / "está al día". */
export function balancePhrase(cents: number): string {
  if (cents > 0) return `debe ${formatUsd(cents)}`;
  if (cents < 0) return `tiene ${formatUsd(-cents)} a favor`;
  return "está al día";
}

function paymentLine(e: Pick<LedgerEntry, "amountCents" | "occurredOn" | "method">): string {
  return [formatUsd(e.amountCents), e.method ? PAYMENT_METHOD_LABELS_ES[e.method] : null, formatDayEs(e.occurredOn)]
    .filter(Boolean)
    .join(" · ");
}

/** Telegram to Isaac: a payment is waiting for him. */
export function paymentReportedTelegram(input: {
  advertiserName: string;
  entry: Pick<LedgerEntry, "amountCents" | "occurredOn" | "method" | "reference" | "note">;
  balanceCents: number;
  balanceIfConfirmedCents: number;
  url: string;
}): string {
  const e = input.entry;
  return [
    `💵 ${input.advertiserName} reportó un pago de anuncios`,
    paymentLine(e),
    e.reference ? `Referencia: ${e.reference}` : null,
    e.note ? `Nota: ${e.note}` : null,
    `Saldo: ${balancePhrase(input.balanceCents)} · si lo confirma: ${balancePhrase(input.balanceIfConfirmedCents)}`,
    `Para confirmarlo: ${input.url}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export type AdvertiserEvent =
  | { kind: "confirmed"; entry: LedgerEntry }
  | { kind: "rejected"; entry: LedgerEntry }
  | { kind: "recorded"; entry: LedgerEntry }
  | { kind: "adjusted"; entry: LedgerEntry }
  | { kind: "voided"; entry: LedgerEntry };

/** Email to the advertiser: what Isaac did, and the balance now. */
export function advertiserNotice(event: AdvertiserEvent, balanceCents: number): { subject: string; lines: string[] } {
  const e = event.entry;
  const amount = formatUsd(Math.abs(e.amountCents));
  const day = formatDayEs(e.occurredOn);
  const balance = `Su saldo ahora: ${balancePhrase(balanceCents)}.`;
  const note = event.kind === "voided" ? e.voidNote : e.reviewNote;
  const reason = note ? `Motivo: ${note}` : null;
  switch (event.kind) {
    case "confirmed":
      return {
        subject: `Pago confirmado: ${amount}`,
        lines: [
          `Isaac confirmó su pago de ${amount} del ${day}${e.method ? ` (${PAYMENT_METHOD_LABELS_ES[e.method]})` : ""}.`,
          e.reportedCents !== null && e.reportedCents !== e.amountCents
            ? `Lo registró por ${amount}; usted había reportado ${formatUsd(e.reportedCents)}.`
            : null,
          e.reviewNote ? `Nota de Isaac: ${e.reviewNote}` : null,
          balance,
        ].filter((l): l is string => Boolean(l)),
      };
    case "rejected":
      return {
        subject: `Pago no confirmado: ${amount}`,
        lines: [`Isaac no confirmó el pago de ${amount} del ${day}.`, reason, balance].filter((l): l is string => Boolean(l)),
      };
    case "recorded":
      return {
        subject: `Pago registrado: ${amount}`,
        lines: [
          `Isaac registró un pago suyo de ${amount} del ${day}${e.method ? ` (${PAYMENT_METHOD_LABELS_ES[e.method]})` : ""}.`,
          e.note ? `Nota: ${e.note}` : null,
          balance,
        ].filter((l): l is string => Boolean(l)),
      };
    case "adjusted":
      return {
        subject: `${e.amountCents >= 0 ? "Cargo" : "Crédito"} en su cuenta de anuncios: ${amount}`,
        lines: [
          `Isaac agregó un ${e.amountCents >= 0 ? "cargo" : "crédito"} de ${amount} (${day}).`,
          e.note ? `Motivo: ${e.note}` : null,
          balance,
        ].filter((l): l is string => Boolean(l)),
      };
    case "voided":
      return {
        subject: `Movimiento anulado: ${amount}`,
        lines: [
          `Isaac anuló ${e.kind === "payment" ? "el pago" : "el ajuste"} de ${amount} del ${day}.`,
          reason,
          balance,
        ].filter((l): l is string => Boolean(l)),
      };
  }
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The email around the lines: text and HTML, a button to the page, one-line subject. */
export function noticeEmail(subject: string, lines: string[], url: string): { subject: string; text: string; html: string } {
  const cta = "Ver mi cuenta de anuncios";
  const text = `${lines.join("\n")}\n\n${cta}: ${url}`;
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; line-height: 1.6; color: #1f2937; max-width: 560px; margin: 0 auto; padding: 20px;">
${lines.map((l) => `  <p style="font-size: 16px; margin: 0 0 12px;">${escapeHtml(l)}</p>`).join("\n")}
  <p style="margin: 20px 0 0;"><a href="${escapeHtml(url)}" style="display: inline-block; background: #07233b; color: #ffffff; text-decoration: none; padding: 12px 22px; border-radius: 8px; font-weight: 600;">${cta}</a></p>
</body></html>`;
  return { subject: subject.replace(/[\r\n]+/g, " ").slice(0, 150), text, html };
}
