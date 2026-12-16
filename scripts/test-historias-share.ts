/** Offline checks of the Telegram card for Isaac's WhatsApp Status: `pnpm test:historias-share`. */
import assert from "node:assert/strict";
import { COPY_MAX, MAX_REMINDERS, parseShareCallback, reminderDue, shareCard, type ShareState } from "@/lib/historias/share-card";
import { toInlineKeyboard } from "@/lib/telegram/api";
import { SIGNATURE, WHATSAPP_MAX, whatsappProblems } from "./historias/share";

const base: ShareState = { number: 7, title: "La prueba", status: "ready", whatsappText: "Esta historia me llegó. ¿A ti también? Respóndeme por aquí 👇", whatsappAt: null, stoppedAt: null, durationMs: 63000, results: null };
const labels = (e: ShareState, r = false) => shareCard(e, { reminder: r }).rows.map((x) => x.map((b) => b.text));
const now = new Date("2026-12-17T17:00:00Z"), ago = (h: number) => new Date(now.getTime() - h * 36e5);

assert.deepEqual(labels(base), [["📋 Copiar texto", "✅ Ya lo subí"], ["⛔ No publicar"]]);
assert.ok(shareCard(base).text.includes(base.whatsappText!));
assert.match(shareCard(base, { reminder: true }).text, /^⏰ Te falta subir Ep07 «La prueba»/);
// Shared: no more WhatsApp buttons, but it can still be stopped until it is out everywhere.
assert.deepEqual(labels({ ...base, whatsappAt: now }), [["⛔ No publicar"]]);
assert.deepEqual(labels({ ...base, whatsappAt: now, status: "published" }), []);
assert.deepEqual(labels({ ...base, stoppedAt: now }), [["📋 Copiar texto", "✅ Ya lo subí"], ["▶️ Sí, publicar"]]);
assert.match(shareCard({ ...base, stoppedAt: now }).text, /no se publica en ninguna red/);
assert.match(shareCard({ ...base, stoppedAt: now, results: { threads: { status: "published" } } }).text, /Lo que ya se publicó sigue ahí/);
assert.match(shareCard({ ...base, durationMs: 94000 }).text, /Dura 94 segundos/);

// What Telegram receives: a real copy button, and a caption too long for it loses the button, never half the text.
const kb = toInlineKeyboard(shareCard(base).rows);
assert.deepEqual(kb[0][0], { text: "📋 Copiar texto", copy_text: { text: base.whatsappText } });
assert.deepEqual(kb[0][1], { text: "✅ Ya lo subí", callback_data: "his:wa:7" });
assert.equal(toInlineKeyboard([[{ text: "x", copyText: "y".repeat(COPY_MAX + 1) }]]).length, 0);
assert.ok(WHATSAPP_MAX * 1.1 + 2 + SIGNATURE.length <= COPY_MAX + 20 && SIGNATURE.startsWith("Isaac Orraiz, agente de seguros de vida con licencia"), SIGNATURE);

assert.deepEqual(parseShareCallback("his:stop:12"), { action: "stop", number: 12 });
for (const bad of ["his:stop:", "his:drop:1", "ais:a:123456", "his:wa:1;2", ""]) assert.equal(parseShareCallback(bad), null);

// Reminders: six hours apart, three at most, and never about one he shared or stopped, or one without a card.
const r = { whatsappText: "t", whatsappAt: null, stoppedAt: null, sharedCardAt: ago(8), reminders: 0, lastReminderAt: null };
assert.equal(reminderDue(r, now), true);
assert.equal(reminderDue({ ...r, sharedCardAt: ago(3) }, now), false, "made at 9 AM: not at noon");
assert.equal(reminderDue({ ...r, sharedCardAt: ago(30), reminders: 1, lastReminderAt: ago(9) }, now), true);
assert.equal(reminderDue({ ...r, reminders: MAX_REMINDERS, lastReminderAt: ago(9) }, now), false);
for (const no of [{ whatsappAt: ago(1) }, { stoppedAt: ago(1) }, { sharedCardAt: null }, { sharedCardAt: ago(120) }]) assert.equal(reminderDue({ ...r, ...no }, now), false);

assert.deepEqual(whatsappProblems("Esta historia me recordó a mi papá. ¿A quién te recuerda? Respóndeme por aquí 👇"), []);
assert.ok(whatsappProblems("Mira www.isaacplans.com #iul").length > 0);
assert.ok(whatsappProblems("Un seguro que es una inversión garantizada, escríbeme").length > 0);
console.log("historias share card: ok |", SIGNATURE.replace(/\d/g, "#"));
