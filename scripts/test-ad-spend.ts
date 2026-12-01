/**
 * Offline checks for the ad-spend billing (Legal Shield: what Ysmael owes Isaac for his Meta ads).
 * No network, no database. Run with: pnpm test:ad-spend
 */

import fs from "node:fs";
import path from "node:path";
import {
  addDays,
  billableSpend,
  formatUsd,
  isIsoDay,
  ledgerLines,
  monthlyStatements,
  monthsBetween,
  needsFirstRead,
  parseAmountInput,
  parseCampaignsPage,
  parseInsightsPage,
  parseMetaMoney,
  summarize,
  syncWindow,
  todayIn,
  transitionError,
  validateAdjustmentInput,
  validatePaymentInput,
  type LedgerEntry,
  type SpendDay,
  type TrackedCampaign,
} from "../lib/ad-spend/core";
import { getAdSpendAccount } from "../lib/ad-spend/accounts";
import { advertiserNotice, balancePhrase, noticeEmail, paymentReportedTelegram } from "../lib/ad-spend/notice-text";
import { isPrivatePagePath } from "../lib/private-pages";
import { isAdsLandingPath, isLegalShieldIntakePath } from "../lib/ads-landing";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}${detail !== undefined ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  }
}
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

const CAMPAIGN: TrackedCampaign = {
  id: "c1",
  metaCampaignId: "120200000000001",
  name: "11-23-26 | Legal Shield | Video Call | 11 states",
  billableFrom: "2026-12-01",
  billableUntil: null,
  syncedThrough: null,
};
let seq = 0;
function entry(p: Partial<LedgerEntry> & Pick<LedgerEntry, "kind" | "amountCents" | "status" | "occurredOn">): LedgerEntry {
  seq++;
  return {
    id: `e${seq}`,
    reportedCents: null,
    method: p.kind === "payment" ? "zelle" : null,
    reference: null,
    note: null,
    createdBy: "user_ysmael",
    createdAt: `2026-12-0${Math.min(9, seq)}T15:00:00.000Z`,
    reviewedAt: null,
    reviewNote: null,
    voidNote: null,
    ...p,
  };
}

console.log("\nMoney");
{
  check("Meta '15.03' → 1503", parseMetaMoney("15.03") === 1503);
  check("Meta '0' → 0", parseMetaMoney("0") === 0);
  check("Meta '1234.5' → 123450", parseMetaMoney("1234.5") === 123450);
  check("Meta '1.005' rounds half up → 101", parseMetaMoney("1.005") === 101);
  check("Meta number 12.3 → 1230", parseMetaMoney(12.3) === 1230);
  check("Meta garbage → null", parseMetaMoney("abc") === null && parseMetaMoney("-1") === null && parseMetaMoney(null) === null);
  check("typed '100' → 10000", parseAmountInput("100") === 10000);
  check("typed '$1,234.50' → 123450", parseAmountInput("$1,234.50") === 123450);
  check("typed '45.5' → 4550", parseAmountInput("45.5") === 4550);
  check("typed 0, negative, 3 decimals → null", parseAmountInput("0") === null && parseAmountInput("-5") === null && parseAmountInput("1.234") === null);
  check("a decimal comma: '100,50' → 10050 (not $10,050)", parseAmountInput("100,50") === 10050 && parseAmountInput("1,5") === 150 && parseAmountInput("1,50") === 150);
  check("thousands commas: '12,345' and '1,234,567.89'", parseAmountInput("12,345") === 1_234_500 && parseAmountInput("1,234,567.89") === null);
  check("ambiguous amounts are refused, never guessed", parseAmountInput("1.500,00") === null && parseAmountInput("1,2345") === null && parseAmountInput("1,23,4") === null);
  check("typed over $100,000 → null (typo guard)", parseAmountInput("100000.01") === null && parseAmountInput("100000") === 10_000_000);
  check("formatUsd", formatUsd(123456) === "$1,234.56" && formatUsd(-100) === "−$1.00" && formatUsd(0) === "$0.00", [formatUsd(123456), formatUsd(-100)]);
}

console.log("\nDays");
{
  check("today in New York at 11:30 PM ET is still that day", todayIn("America/New_York", new Date("2026-12-02T04:30:00Z")) === "2026-12-01");
  check("today in a bad time zone falls back, never throws", isIsoDay(todayIn("Not/AZone", new Date("2026-12-02T12:00:00Z"))));
  check("addDays across a year", addDays("2026-12-31", 1) === "2027-01-01" && addDays("2027-01-01", -35) === "2026-11-27");
  check("isIsoDay rejects Feb 30", !isIsoDay("2026-02-30") && isIsoDay("2028-02-29"));
  check("monthsBetween", monthsBetween("2026-11", "2027-02").join() === "2026-11,2026-12,2027-01,2027-02");
}

const DAYS: SpendDay[] = [
  { metaCampaignId: CAMPAIGN.metaCampaignId, day: "2026-11-30", spendCents: 1500 }, // before "cobrar desde": Isaac's gift
  { metaCampaignId: CAMPAIGN.metaCampaignId, day: "2026-12-01", spendCents: 1503 },
  { metaCampaignId: CAMPAIGN.metaCampaignId, day: "2026-12-02", spendCents: 1497 },
  { metaCampaignId: "999", day: "2026-12-02", spendCents: 5000 }, // a campaign that doesn't count
];

console.log("\nWhat counts");
{
  const counted = billableSpend(DAYS, [CAMPAIGN]);
  check("only billable days of billable campaigns", counted.length === 2 && counted.every((d) => d.day >= "2026-12-01" && d.metaCampaignId === CAMPAIGN.metaCampaignId));
  const ended = billableSpend(DAYS, [{ ...CAMPAIGN, billableUntil: "2026-12-01" }]);
  check("a last day stops counting after it", ended.length === 1 && ended[0].day === "2026-12-01");
}

console.log("\nThe balance");
{
  const entries = [
    entry({ kind: "payment", amountCents: 1000, status: "confirmed", occurredOn: "2026-12-01" }),
    entry({ kind: "payment", amountCents: 2000, status: "pending", occurredOn: "2026-12-02" }),
    entry({ kind: "payment", amountCents: 500, status: "rejected", occurredOn: "2026-12-02" }),
    entry({ kind: "payment", amountCents: 700, status: "cancelled", occurredOn: "2026-12-02" }),
    entry({ kind: "payment", amountCents: 900, status: "void", occurredOn: "2026-12-02" }),
    entry({ kind: "adjustment", amountCents: 100, status: "confirmed", occurredOn: "2026-12-02", note: "Impuesto" }),
  ];
  const s = summarize(DAYS, entries, [CAMPAIGN], "2026-12-02");
  check("spend counts only billable days", s.spendCents === 3000, s.spendCents);
  check("balance = spend + adjustments − confirmed payments", s.balanceCents === 3000 + 100 - 1000, s.balanceCents);
  check("pending, rejected, cancelled, voided payments don't count", s.paymentsCents === 1000);
  check("pending is reported apart, with the balance after it", s.pendingCents === 2000 && s.pendingCount === 1 && s.balanceIfConfirmedCents === 100);
  check("today and this month", s.spendTodayCents === 1497 && s.spendMonthCents === 3000);
  check("since the first billable day", s.since === "2026-12-01" && s.lastSpendDay === "2026-12-02");

  const advance = summarize(DAYS, [entry({ kind: "payment", amountCents: 10000, status: "confirmed", occurredOn: "2026-12-02" })], [CAMPAIGN], "2026-12-02");
  check("an advance leaves a credit (negative balance)", advance.balanceCents === 3000 - 10000, advance.balanceCents);
  const credit = summarize([], [entry({ kind: "adjustment", amountCents: -250, status: "confirmed", occurredOn: "2026-12-02" })], [CAMPAIGN], "2026-12-02");
  check("a credit adjustment lowers the balance", credit.balanceCents === -250);
}

console.log("\nThe statement");
{
  const entries = [
    entry({ kind: "payment", amountCents: 1000, status: "confirmed", occurredOn: "2026-12-01" }),
    entry({ kind: "payment", amountCents: 2000, status: "pending", occurredOn: "2026-12-02" }),
    entry({ kind: "adjustment", amountCents: 100, status: "confirmed", occurredOn: "2026-12-02" }),
  ];
  const lines = ledgerLines(DAYS, entries, [CAMPAIGN]);
  check("one line per billable day and per entry", lines.length === 5, lines.length);
  check("a day's spend comes before that day's payment", lines[0].kind === "spend" && lines[1].kind === "payment" && lines[0].date === "2026-12-01");
  check("running balance on the lines that count", lines.map((l) => l.balanceAfterCents).join() === "1503,503,2000,2100,", lines.map((l) => l.balanceAfterCents));
  check("a pending payment shows, with no balance", lines[4].status === "pending" && lines[4].balanceAfterCents === null);
  const last = lines.filter((l) => l.balanceAfterCents !== null).at(-1)!.balanceAfterCents;
  check("the statement ends on the balance", last === summarize(DAYS, entries, [CAMPAIGN], "2026-12-02").balanceCents);

  const months = monthlyStatements(
    [...DAYS, { metaCampaignId: CAMPAIGN.metaCampaignId, day: "2027-02-01", spendCents: 400 }],
    [...entries, entry({ kind: "payment", amountCents: 3000, status: "confirmed", occurredOn: "2027-01-15" })],
    [CAMPAIGN],
    "2027-02-03"
  );
  check("one line per month to today, newest first, empty months included", months.map((m) => m.month).join() === "2027-02,2027-01,2026-12", months.map((m) => m.month));
  const [feb, jan, dec] = months;
  check("December: 30.00 spend + 1.00 − 10.00 paid → 21.00", dec.openingCents === 0 && dec.closingCents === 2100, dec);
  check("each month opens on the last one's close", jan.openingCents === dec.closingCents && feb.openingCents === jan.closingCents);
  check("January: a 30.00 payment leaves a 9.00 credit", jan.closingCents === -900, jan);
  const ahead = monthlyStatements(DAYS, [entry({ kind: "payment", amountCents: 500, status: "confirmed", occurredOn: "2027-01-01" })], [CAMPAIGN], "2026-12-31");
  check("an entry dated tomorrow (Dec 31 → Jan 1) has its month", ahead[0]?.month === "2027-01" && ahead[0].paymentsCents === 500, ahead.map((m) => m.month));
  check("February: 4.00 spend", feb.spendCents === 400 && feb.closingCents === -500, feb);
}

console.log("\nReading Meta");
{
  const first = syncWindow(CAMPAIGN, "2026-12-20");
  check("the first sync reads from the first billable day", first?.since === "2026-12-01" && first?.until === "2026-12-20", first);
  const later = syncWindow({ ...CAMPAIGN, syncedThrough: "2027-03-01" }, "2027-03-02");
  check("later syncs re-read the last 35 days", later?.since === "2027-01-26" && later?.until === "2027-03-02", later);
  const young = syncWindow({ ...CAMPAIGN, syncedThrough: "2026-12-05" }, "2026-12-06");
  check("…never before the first billable day", young?.since === "2026-12-01", young);
  const ended = syncWindow({ ...CAMPAIGN, billableUntil: "2026-12-10", syncedThrough: "2026-12-10" }, "2026-12-20");
  check("an ended campaign stops at its last day", ended?.until === "2026-12-10", ended);
  const outage = syncWindow({ ...CAMPAIGN, syncedThrough: "2026-12-31" }, "2027-02-15");
  check("after weeks without Meta, the gap is read (from the day after the last read)", outage?.since === "2027-01-01" && outage?.until === "2027-02-15", outage);
  check("a never-read campaign is read at once", needsFirstRead([CAMPAIGN], "2026-12-02") && !needsFirstRead([{ ...CAMPAIGN, syncedThrough: "2026-12-02" }], "2026-12-02"));
  check("…but not one that starts later", !needsFirstRead([{ ...CAMPAIGN, billableFrom: "2027-01-01" }], "2026-12-02"));
  check("long ended and read: nothing left", syncWindow({ ...CAMPAIGN, billableUntil: "2026-12-10", syncedThrough: "2026-12-10" }, "2027-03-01") === null);
  check("a future first day: nothing yet", syncWindow({ ...CAMPAIGN, billableFrom: "2026-12-25" }, "2026-12-20") === null);

  const page = parseInsightsPage({
    data: [
      { date_start: "2026-12-01", date_stop: "2026-12-01", spend: "15.03" },
      { date_start: "2026-12-02", date_stop: "2026-12-02", spend: "14.97" },
      { date_start: "bad", spend: "1" },
      { date_start: "2026-12-03" },
    ],
    paging: { next: "https://graph.facebook.com/v24.0/next" },
  });
  check("insights: daily rows in cents, bad rows dropped", page.rows.length === 2 && page.rows[0].spendCents === 1503 && page.rows[1].day === "2026-12-02", page.rows);
  check("insights: the next page", page.next === "https://graph.facebook.com/v24.0/next");
  check("insights: an empty answer is no rows", parseInsightsPage({}).rows.length === 0 && parseInsightsPage(null).next === null);
  const camps = parseCampaignsPage({ data: [{ id: "123456789", name: "LS", effective_status: "ACTIVE" }, { id: "x" }] });
  check("campaigns: numeric ids only", camps.campaigns.length === 1 && camps.campaigns[0].effectiveStatus === "ACTIVE");
}

console.log("\nWhat people may type");
{
  const ok = validatePaymentInput({ amount: "100", occurredOn: "2026-12-01", method: "zelle", reference: " ABC\n123 ", note: "" }, "2026-12-02");
  check("a payment", ok.ok && ok.value.amountCents === 10000 && ok.value.reference === "ABC 123" && ok.value.note === null, ok);
  check("no amount", !validatePaymentInput({ amount: "", occurredOn: "2026-12-01", method: "zelle" }, "2026-12-02").ok);
  check("a future day", !validatePaymentInput({ amount: "1", occurredOn: "2026-12-05", method: "zelle" }, "2026-12-02").ok);
  check("tomorrow is allowed (time zones)", validatePaymentInput({ amount: "1", occurredOn: "2026-12-03", method: "cash" }, "2026-12-02").ok);
  check("an unknown method", !validatePaymentInput({ amount: "1", occurredOn: "2026-12-01", method: "bitcoin" }, "2026-12-02").ok);
  const charge = validateAdjustmentInput({ amount: "3.20", direction: "charge", occurredOn: "2026-12-01", note: "Impuesto" }, "2026-12-02");
  const creditAdj = validateAdjustmentInput({ amount: "3.20", direction: "credit", occurredOn: "2026-12-01", note: "Reembolso" }, "2026-12-02");
  check("a charge is +, a credit −", charge.ok && charge.value.amountCents === 320 && creditAdj.ok && creditAdj.value.amountCents === -320);
  check("an adjustment needs its reason", !validateAdjustmentInput({ amount: "3", direction: "charge", occurredOn: "2026-12-01", note: " " }, "2026-12-02").ok);
}

console.log("\nWho may do what");
{
  const isaac = { userId: "user_isaac", isAdmin: true };
  const ysmael = { userId: "user_ysmael", isAdmin: false };
  const pending = { kind: "payment" as const, status: "pending" as const, createdBy: "user_ysmael" };
  check("Isaac confirms and rejects", transitionError(pending, "confirm", isaac) === null && transitionError(pending, "reject", isaac) === null);
  check("Ysmael can't confirm his own payment", transitionError(pending, "confirm", ysmael) !== null && transitionError(pending, "reject", ysmael) !== null);
  check("Ysmael cancels his own pending payment", transitionError(pending, "cancel", ysmael) === null);
  check("…not someone else's", transitionError({ ...pending, createdBy: "user_isaac" }, "cancel", ysmael) !== null);
  check("a confirmed payment can't be confirmed again", transitionError({ ...pending, status: "confirmed" }, "confirm", isaac) !== null);
  check("only Isaac voids, only what counts", transitionError({ ...pending, status: "confirmed" }, "void", isaac) === null && transitionError({ ...pending, status: "confirmed" }, "void", ysmael) !== null && transitionError(pending, "void", isaac) !== null);
  check("adjustments aren't confirmed", transitionError({ kind: "adjustment", status: "pending", createdBy: "x" }, "confirm", isaac) !== null);
}

console.log("\nThe notices");
{
  check("balance in words", balancePhrase(4520) === "debe $45.20" && balancePhrase(-1000) === "tiene $10.00 a favor" && balancePhrase(0) === "está al día");
  const tg = paymentReportedTelegram({
    advertiserName: "Ysmael",
    entry: { amountCents: 10000, occurredOn: "2026-12-01", method: "zelle", reference: "ZX1", note: null },
    balanceCents: 4520,
    balanceIfConfirmedCents: -5480,
    url: "https://www.isaacplans.com/es/legal-shield/intake/anuncios",
  });
  check("Telegram: amount, method, reference, both balances, the link", /\$100\.00 · Zelle/.test(tg) && /Referencia: ZX1/.test(tg) && /debe \$45\.20/.test(tg) && /\$54\.80 a favor/.test(tg) && /intake\/anuncios/.test(tg), tg);
  const base = entry({ kind: "payment", amountCents: 9000, reportedCents: 10000, status: "confirmed", occurredOn: "2026-12-01" });
  const confirmed = advertiserNotice({ kind: "confirmed", entry: base }, 1000);
  check("confirmed: says the corrected amount", /Pago confirmado: \$90\.00/.test(confirmed.subject) && confirmed.lines.some((l) => /reportado \$100\.00/.test(l)) && confirmed.lines.some((l) => /debe \$10\.00/.test(l)), confirmed);
  const rejected = advertiserNotice({ kind: "rejected", entry: { ...base, status: "rejected", reviewNote: "No llegó" } }, 1000);
  check("rejected: the reason", rejected.lines.some((l) => l === "Motivo: No llegó"));
  const voided = advertiserNotice({ kind: "voided", entry: { ...base, status: "void", reviewNote: "Confirmado", voidNote: "Era de otra cuenta" } }, 1000);
  check("a void says its own reason, not the confirmation's", voided.lines.some((l) => l === "Motivo: Era de otra cuenta") && !voided.lines.some((l) => /Confirmado/.test(l)), voided.lines);
  const adj = advertiserNotice({ kind: "adjusted", entry: entry({ kind: "adjustment", amountCents: -320, status: "confirmed", occurredOn: "2026-12-01", note: "Reembolso" }) }, 0);
  check("a credit is named a credit", /^Crédito/.test(adj.subject) && adj.lines.some((l) => /crédito de \$3\.20/.test(l)));
  const evil = noticeEmail("Pago\r\nBcc: x@evil.test", ["Ref <script>alert(1)</script>"], "https://www.isaacplans.com/x");
  check("email: a typed reference can't inject HTML", !evil.html.includes("<script>") && evil.html.includes("&lt;script&gt;"));
  check("email: the subject stays one line", !/[\r\n]/.test(evil.subject));
}

console.log("\nThe page, the API and the account");
{
  const page = "/es/legal-shield/intake/anuncios";
  check("the page is private (no trackers, no framing)", isPrivatePagePath(page));
  check("…in Ysmael's chrome, no chat bubble", isLegalShieldIntakePath(page) && isAdsLandingPath(page));
  const mw = read("middleware.ts");
  check("middleware requires a sign-in for the page", mw.includes("'/es/legal-shield/intake/anuncios'"));
  check("the API runs with Clerk context", mw.includes('"/api/ad-spend/:path*"') && mw.includes("startsWith('/api/ad-spend')"));
  check("the page itself checks the role", /canOperateLine\(access, "legal-shield"\)/.test(read("app/[locale]/legal-shield/intake/anuncios/page.tsx")));
  const guard = read("lib/ad-spend/route-guard.ts");
  check("every route checks the line's operators", /canOperateLine\(access, account\.line\)/.test(guard));
  check("writes must be JSON", /application\/json/.test(guard));
  const entries = read("app/api/ad-spend/[account]/entries/route.ts");
  check("only Isaac adds adjustments", /if \(body\.kind === "adjustment"\) \{\s*if \(!access\.isAdmin\) return adminOnly\(\);/.test(entries));
  check("an advertiser's payment waits; Isaac's counts", /status: access\.isAdmin \? "confirmed" : "pending"/.test(entries));
  check("decisions go through the transition rules", /transitionError\(entry, action/.test(read("app/api/ad-spend/[account]/entries/[id]/route.ts")));
  for (const p of ["app/api/ad-spend/[account]/campaigns/route.ts", "app/api/ad-spend/[account]/campaigns/[id]/route.ts"]) {
    const src = read(p);
    const handlers = src.split(/export async function /).slice(1);
    check(`campaign changes are Isaac's only: ${p.split("/").slice(-2).join("/")}`, handlers.every((h) => /if \(!guard\.access\.isAdmin\) return adminOnly\(\);/.test(h)));
  }
  const meta = read("lib/ad-spend/meta.ts");
  check("the Meta client never logs a URL (the token rides in it)", !/console\.\w+\([^)]*\burl\b/.test(meta));
  check("the Meta client only reads", !/method:\s*"(POST|DELETE|PUT)"/.test(meta));
  const view = read("lib/ad-spend/view.ts");
  check("the advertiser sees a plain sentence, not Meta's raw error", /viewer\.isAdmin\s*\?\s*state\.lastError/.test(view));
  check("the cron syncs every account daily", /syncAdSpend\(key, \{ force: true \}\)/.test(read("app/api/cron/queue-reconcile/route.ts")));
  check("writes need exactly application/json (not 'text/plain; application/json')", /split\(";"\)\[0\]\.trim\(\)\.toLowerCase\(\)/.test(guard) && /mediaType !== "application\/json"/.test(guard));
  check("Telegram's 'si lo confirma' counts this payment only", /balanceIfConfirmedCents: summary\.balanceCents - entry\.amountCents/.test(entries));
  const store = read("lib/ad-spend/store.ts");
  check("a sync can't undo a moved first day", /eq\(adSpendCampaigns\.billableFrom, billableFrom\)/.test(store));
  check("a void keeps the confirmation's record", /to === "void"\s*\?\s*\{ voidedBy: review\.by, voidedAt: new Date\(\), voidNote: review\.note \}/.test(store));
  check("the migration has the void columns", /"voided_by" text/.test(read("drizzle/0049_ad_spend.sql")));
  const pageSrc = read("components/ad-spend/ad-spend-page.tsx");
  check("a finished sync reloads the month on screen", /await load\(monthRef\.current\)/.test(pageSrc));
  check("account registry", getAdSpendAccount("legal-shield")?.line === "legal-shield" && getAdSpendAccount("__proto__") === null && getAdSpendAccount("nope") === null);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
