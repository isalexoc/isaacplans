/**
 * Ad-spend billing, the pure core: an advertiser (Legal Shield: Ysmael) pays Isaac back for the
 * Meta campaigns Isaac runs on his own card for him.
 *
 *   balance = billable spend + confirmed adjustments − confirmed payments
 *
 * A positive balance is what the advertiser owes; a negative one is a credit (an advance).
 * Spend is Meta's own "amount spent" per campaign per day (the ad account's time zone), counted
 * only for the campaigns Isaac marks as billable, from their "cobrar desde" day. Payments count
 * once Isaac confirms them. Every amount is integer cents, so sums never drift.
 *
 * No database, no network, no React: `pnpm test:ad-spend` runs all of it offline.
 */

/* ─── types ─────────────────────────────────────────────────────────────────── */

export type EntryKind = "payment" | "adjustment";
/** pending → confirmed | rejected | cancelled; confirmed → void. Nothing is ever deleted. */
export type EntryStatus = "pending" | "confirmed" | "rejected" | "cancelled" | "void";

export const PAYMENT_METHODS = ["zelle", "transfer", "cash", "check", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS_ES: Record<PaymentMethod, string> = {
  zelle: "Zelle",
  transfer: "Transferencia",
  cash: "Efectivo",
  check: "Cheque",
  other: "Otro",
};

export type TrackedCampaign = {
  id: string;
  metaCampaignId: string;
  name: string;
  /** First billable day (YYYY-MM-DD, ad-account time zone). */
  billableFrom: string;
  /** Last billable day, or null while it runs. */
  billableUntil: string | null;
  /** Last day fetched from Meta; null until the first sync (which then reads from billableFrom). */
  syncedThrough: string | null;
};

export type SpendDay = { metaCampaignId: string; day: string; spendCents: number };

export type LedgerEntry = {
  id: string;
  kind: EntryKind;
  /** Payment: > 0, lowers the balance. Adjustment: signed, + is a charge, − a credit. */
  amountCents: number;
  /** A payment as the advertiser reported it, when Isaac confirmed a different amount. */
  reportedCents: number | null;
  /** When the money moved (payment) or the adjustment applies (YYYY-MM-DD). */
  occurredOn: string;
  method: PaymentMethod | null;
  reference: string | null;
  note: string | null;
  status: EntryStatus;
  createdBy: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  /** Why Isaac voided it (the confirmation's own record is kept apart). */
  voidNote: string | null;
};

/* ─── money ─────────────────────────────────────────────────────────────────── */

/** The largest single payment or adjustment accepted ($100,000): a typo guard. */
export const MAX_AMOUNT_CENTS = 10_000_000;

/** Meta's "spend" ("15.03", sometimes a number) → cents; anything else → null. */
export function parseMetaMoney(value: unknown): number | null {
  const s = typeof value === "number" && Number.isFinite(value) ? value.toFixed(2) : typeof value === "string" ? value.trim() : "";
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(3, "0");
  let cents = Number(m[1]) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) cents += 1; // more than 2 decimals: round half up
  return Number.isSafeInteger(cents) ? cents : null;
}

/**
 * What someone typed → cents, or null when it isn't a usable amount. "100", "45.5", "$1,234.50"
 * (commas in groups of three are thousands) and "100,50" / "1,5" (a comma before 1–2 final digits
 * is a decimal comma, as most of Latin America writes it). Anything ambiguous ("1.500,00",
 * "1,2345") is refused rather than guessed.
 */
export function parseAmountInput(raw: unknown): number | null {
  let s = String(raw ?? "").replace(/[\s$]/g, "");
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(",", ".");
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_AMOUNT_CENTS) return null;
  return cents;
}

/** 123456 → "$1,234.56"; −100 → "−$1.00". */
export function formatUsd(cents: number): string {
  const abs = Math.abs(Math.round(cents));
  const text = (abs / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${cents < 0 ? "−" : ""}$${text}`;
}

/* ─── days ──────────────────────────────────────────────────────────────────── */

export const DEFAULT_TIME_ZONE = "America/New_York";

export function isIsoDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Today in a time zone, as YYYY-MM-DD (Meta's days are the ad account's). */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  }
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const monthOf = (day: string): string => day.slice(0, 7);

/** "2026-12-01" → "1 dic 2026". */
export function formatDayEs(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("es-US", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "2026-12" → "diciembre de 2026". */
export function formatMonthEs(month: string): string {
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString("es-US", { timeZone: "UTC", month: "long", year: "numeric" });
}

/** "enero de 2027" → "Enero de 2027" (CSS capitalize would also do "De"). */
export const capitalizeFirst = (s: string): string => (s ? s[0].toLocaleUpperCase("es") + s.slice(1) : s);

/** Every month from `from` to `to` (YYYY-MM), inclusive, oldest first. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (out.length > 600) break; // 50 years: never loop on bad input
  }
  return out;
}

/* ─── what counts ───────────────────────────────────────────────────────────── */

/** Spend of the billable campaigns, inside each one's billable days. */
export function billableSpend(days: readonly SpendDay[], campaigns: readonly TrackedCampaign[]): SpendDay[] {
  const byId = new Map(campaigns.map((c) => [c.metaCampaignId, c]));
  return days.filter((d) => {
    const c = byId.get(d.metaCampaignId);
    return Boolean(c) && d.spendCents > 0 && d.day >= c!.billableFrom && (!c!.billableUntil || d.day <= c!.billableUntil);
  });
}

/** Only a confirmed entry moves the balance. */
export const counts = (e: Pick<LedgerEntry, "status">): boolean => e.status === "confirmed";

/** What an entry does to the balance: a payment lowers it, an adjustment carries its sign. */
export const balanceEffect = (e: Pick<LedgerEntry, "kind" | "amountCents">): number =>
  e.kind === "payment" ? -e.amountCents : e.amountCents;

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

export type AdSpendSummary = {
  /** What is owed now (negative: a credit). */
  balanceCents: number;
  spendCents: number;
  adjustmentsCents: number;
  paymentsCents: number;
  spendTodayCents: number;
  spendMonthCents: number;
  /** Payments waiting for Isaac. */
  pendingCents: number;
  pendingCount: number;
  /** The balance once the pending payments are confirmed. */
  balanceIfConfirmedCents: number;
  /** The earliest billable day of any campaign, for "desde el …". */
  since: string | null;
  lastSpendDay: string | null;
};

export function summarize(
  days: readonly SpendDay[],
  entries: readonly LedgerEntry[],
  campaigns: readonly TrackedCampaign[],
  today: string
): AdSpendSummary {
  const spend = billableSpend(days, campaigns);
  const confirmed = entries.filter(counts);
  const spendCents = sum(spend.map((d) => d.spendCents));
  const adjustmentsCents = sum(confirmed.filter((e) => e.kind === "adjustment").map((e) => e.amountCents));
  const paymentsCents = sum(confirmed.filter((e) => e.kind === "payment").map((e) => e.amountCents));
  const pending = entries.filter((e) => e.kind === "payment" && e.status === "pending");
  const pendingCents = sum(pending.map((e) => e.amountCents));
  const balanceCents = spendCents + adjustmentsCents - paymentsCents;
  return {
    balanceCents,
    spendCents,
    adjustmentsCents,
    paymentsCents,
    spendTodayCents: sum(spend.filter((d) => d.day === today).map((d) => d.spendCents)),
    spendMonthCents: sum(spend.filter((d) => monthOf(d.day) === monthOf(today)).map((d) => d.spendCents)),
    pendingCents,
    pendingCount: pending.length,
    balanceIfConfirmedCents: balanceCents - pendingCents,
    since: campaigns.length ? campaigns.map((c) => c.billableFrom).sort()[0] : null,
    lastSpendDay: spend.length ? spend.map((d) => d.day).sort().at(-1)! : null,
  };
}

/* ─── the statement ─────────────────────────────────────────────────────────── */

export type LedgerLine = {
  key: string;
  date: string;
  kind: "spend" | "payment" | "adjustment";
  /** Raises the balance (spend, a charge). */
  chargeCents: number;
  /** Lowers it (a payment, a credit). */
  creditCents: number;
  /** The running balance after this line; null for a line that doesn't count (pending, rejected…). */
  balanceAfterCents: number | null;
  status: EntryStatus | "spend";
  entryId: string | null;
  campaignName: string | null;
  method: PaymentMethod | null;
  reference: string | null;
  note: string | null;
  reviewNote: string | null;
  voidNote: string | null;
  reportedCents: number | null;
  createdBy: string | null;
};

const RANK = { spend: 0, adjustment: 1, payment: 2 } as const;

/** Every line, oldest first, with the running balance on the ones that count. */
export function ledgerLines(
  days: readonly SpendDay[],
  entries: readonly LedgerEntry[],
  campaigns: readonly TrackedCampaign[]
): LedgerLine[] {
  const names = new Map(campaigns.map((c) => [c.metaCampaignId, c.name]));
  const lines: (LedgerLine & { order: string })[] = [];
  for (const d of billableSpend(days, campaigns)) {
    lines.push({
      key: `spend:${d.metaCampaignId}:${d.day}`,
      order: `${d.day}|${RANK.spend}|${d.metaCampaignId}`,
      date: d.day,
      kind: "spend",
      chargeCents: d.spendCents,
      creditCents: 0,
      balanceAfterCents: null,
      status: "spend",
      entryId: null,
      campaignName: names.get(d.metaCampaignId) ?? null,
      method: null,
      reference: null,
      note: null,
      reviewNote: null,
      voidNote: null,
      reportedCents: null,
      createdBy: null,
    });
  }
  for (const e of entries) {
    const effect = balanceEffect(e);
    lines.push({
      key: `entry:${e.id}`,
      order: `${e.occurredOn}|${RANK[e.kind]}|${e.createdAt}|${e.id}`,
      date: e.occurredOn,
      kind: e.kind,
      chargeCents: effect > 0 ? effect : 0,
      creditCents: effect < 0 ? -effect : 0,
      balanceAfterCents: null,
      status: e.status,
      entryId: e.id,
      campaignName: null,
      method: e.method,
      reference: e.reference,
      note: e.note,
      reviewNote: e.reviewNote,
      voidNote: e.voidNote,
      reportedCents: e.reportedCents,
      createdBy: e.createdBy,
    });
  }
  lines.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
  let balance = 0;
  return lines.map(({ order: _order, ...line }) => {
    if (line.status === "spend" || line.status === "confirmed") {
      balance += line.chargeCents - line.creditCents;
      return { ...line, balanceAfterCents: balance };
    }
    return line;
  });
}

export type MonthStatement = {
  month: string;
  openingCents: number;
  spendCents: number;
  adjustmentsCents: number;
  paymentsCents: number;
  closingCents: number;
};

/** One line per month, from the first billable month to this one, newest first. */
export function monthlyStatements(
  days: readonly SpendDay[],
  entries: readonly LedgerEntry[],
  campaigns: readonly TrackedCampaign[],
  today: string
): MonthStatement[] {
  const spend = billableSpend(days, campaigns);
  const confirmed = entries.filter(counts);
  const dated = [
    ...campaigns.map((c) => c.billableFrom),
    ...spend.map((d) => d.day),
    ...entries.map((e) => e.occurredOn),
  ].sort();
  if (!dated.length) return [];
  // To this month, or later if something is dated ahead (a payment dated tomorrow on the 31st).
  const last = [monthOf(today), monthOf(dated.at(-1)!)].sort().at(-1)!;
  let opening = 0;
  const out: MonthStatement[] = [];
  for (const month of monthsBetween(monthOf(dated[0]), last)) {
    const spendCents = sum(spend.filter((d) => monthOf(d.day) === month).map((d) => d.spendCents));
    const inMonth = confirmed.filter((e) => monthOf(e.occurredOn) === month);
    const adjustmentsCents = sum(inMonth.filter((e) => e.kind === "adjustment").map((e) => e.amountCents));
    const paymentsCents = sum(inMonth.filter((e) => e.kind === "payment").map((e) => e.amountCents));
    const closingCents = opening + spendCents + adjustmentsCents - paymentsCents;
    out.push({ month, openingCents: opening, spendCents, adjustmentsCents, paymentsCents, closingCents });
    opening = closingCents;
  }
  return out.reverse();
}

/* ─── syncing with Meta ─────────────────────────────────────────────────────── */

/** Each sync re-reads this many recent days: Meta corrects recent spend (invalid clicks, refunds). */
export const RESYNC_DAYS = 35;

/**
 * The days to ask Meta for: the whole billable range the first time; after that the recent window,
 * or from the day after the last one read if that is earlier (Meta unreachable for weeks: the gap
 * is read, never skipped). Always inside the billable range. Null when there is nothing to read.
 */
export function syncWindow(c: TrackedCampaign, today: string): { since: string; until: string } | null {
  const until = c.billableUntil && c.billableUntil < today ? c.billableUntil : today;
  let since = c.billableFrom;
  if (c.syncedThrough) {
    const recent = addDays(today, -RESYNC_DAYS);
    const next = addDays(c.syncedThrough, 1);
    const from = next < recent ? next : recent;
    if (from > since) since = from;
  }
  return since > until ? null : { since, until };
}

/** A billable campaign Meta has never been read for (just added, or its first day moved): sync now. */
export function needsFirstRead(campaigns: readonly TrackedCampaign[], today: string): boolean {
  return campaigns.some((c) => !c.syncedThrough && c.billableFrom <= today);
}

/** One page of `GET /{campaign}/insights?fields=spend&time_increment=1`. */
export function parseInsightsPage(json: unknown): { rows: { day: string; spendCents: number }[]; next: string | null } {
  const j = (json ?? {}) as { data?: unknown; paging?: { next?: unknown } };
  const rows: { day: string; spendCents: number }[] = [];
  for (const raw of Array.isArray(j.data) ? j.data : []) {
    const r = (raw ?? {}) as { date_start?: unknown; spend?: unknown };
    const cents = parseMetaMoney(r.spend);
    if (isIsoDay(r.date_start) && cents !== null) rows.push({ day: r.date_start, spendCents: cents });
  }
  const next = typeof j.paging?.next === "string" ? j.paging.next : null;
  return { rows, next };
}

export type MetaCampaign = { id: string; name: string; status: string; effectiveStatus: string };

/** One page of `GET /act_{id}/campaigns`. */
export function parseCampaignsPage(json: unknown): { campaigns: MetaCampaign[]; next: string | null } {
  const j = (json ?? {}) as { data?: unknown; paging?: { next?: unknown } };
  const campaigns: MetaCampaign[] = [];
  for (const raw of Array.isArray(j.data) ? j.data : []) {
    const r = (raw ?? {}) as { id?: unknown; name?: unknown; status?: unknown; effective_status?: unknown };
    if (typeof r.id === "string" && /^\d+$/.test(r.id)) {
      campaigns.push({
        id: r.id,
        name: typeof r.name === "string" ? r.name : r.id,
        status: typeof r.status === "string" ? r.status : "",
        effectiveStatus: typeof r.effective_status === "string" ? r.effective_status : "",
      });
    }
  }
  return { campaigns, next: typeof j.paging?.next === "string" ? j.paging.next : null };
}

/* ─── what people may type ──────────────────────────────────────────────────── */

/** One line of plain text: no control characters, collapsed spaces, capped; empty → null. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const s = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  return s || null;
}

/** The earliest date anyone may put on a payment or adjustment. */
const EARLIEST_DAY = "2026-01-01";

function checkDay(value: unknown, today: string): string | null {
  if (!isIsoDay(value)) return null;
  // One day of slack: the browser's "today" may be ahead of the ad account's.
  if (value > addDays(today, 1) || value < EARLIEST_DAY) return null;
  return value;
}

export type PaymentInput = {
  amountCents: number;
  occurredOn: string;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function validatePaymentInput(body: unknown, today: string): Result<PaymentInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const amountCents = parseAmountInput(b.amount);
  if (amountCents === null) return { ok: false, error: "Escriba un monto válido, por ejemplo 100 o 100.50." };
  const occurredOn = checkDay(b.occurredOn, today);
  if (!occurredOn) return { ok: false, error: "La fecha del pago no es válida." };
  const method = PAYMENT_METHODS.find((m) => m === b.method);
  if (!method) return { ok: false, error: "Elija cómo se hizo el pago." };
  return { ok: true, value: { amountCents, occurredOn, method, reference: cleanText(b.reference, 120), note: cleanText(b.note, 500) } };
}

export type AdjustmentInput = { amountCents: number; occurredOn: string; note: string };

/** A charge raises the balance (e.g. Meta's tax), a credit lowers it (e.g. a refund). */
export function validateAdjustmentInput(body: unknown, today: string): Result<AdjustmentInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const cents = parseAmountInput(b.amount);
  if (cents === null) return { ok: false, error: "Escriba un monto válido, por ejemplo 3.20." };
  if (b.direction !== "charge" && b.direction !== "credit") return { ok: false, error: "Elija si es un cargo o un crédito." };
  const occurredOn = checkDay(b.occurredOn, today);
  if (!occurredOn) return { ok: false, error: "La fecha del ajuste no es válida." };
  const note = cleanText(b.note, 500);
  if (!note) return { ok: false, error: "Escriba el motivo del ajuste." };
  return { ok: true, value: { amountCents: b.direction === "charge" ? cents : -cents, occurredOn, note } };
}

export type EntryAction = "confirm" | "reject" | "cancel" | "void";

/**
 * May this person do this to this entry? Null when yes, else the reason (Spanish, shown as is).
 * Isaac (admin) confirms or rejects a pending payment and voids a confirmed entry; the person who
 * reported a payment may cancel it while it's still pending.
 */
export function transitionError(
  entry: Pick<LedgerEntry, "kind" | "status" | "createdBy">,
  action: EntryAction,
  actor: { userId: string; isAdmin: boolean }
): string | null {
  switch (action) {
    case "confirm":
    case "reject":
      if (!actor.isAdmin) return "Solo Isaac puede confirmar o rechazar un pago.";
      if (entry.kind !== "payment") return "Solo los pagos se confirman.";
      return entry.status === "pending" ? null : "Este pago ya fue revisado.";
    case "cancel":
      if (entry.kind !== "payment" || entry.status !== "pending") return "Solo se cancela un pago por confirmar.";
      return actor.isAdmin || entry.createdBy === actor.userId ? null : "Solo quien lo reportó puede cancelarlo.";
    case "void":
      if (!actor.isAdmin) return "Solo Isaac puede anular un movimiento.";
      return entry.status === "confirmed" ? null : "Solo se anula un movimiento confirmado.";
  }
}
