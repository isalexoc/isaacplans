/**
 * A brand-new contact who CALLED (and didn't really talk) gets one short bilingual text in Isaac's
 * voice: "Hi, it's Isaac Orraiz, licensed agent. Thanks for calling! How can I help you?" + the
 * Spanish version (Isaac, 2026-12-03). If they answer, the normal AI flow takes over; if not,
 * nothing else is sent: one text answering the person's own call.
 *
 * Fired by the GHL "AI Setter – Contacto nuevo" workflow (Contact Created → webhook), run from
 * QStash a few minutes later, so the call is over and logged. Code only (no Claude call). It is a
 * template message, so it waits for Isaac's OK like any other until he switches `new_caller` to
 * automatic. Skipped unless ALL of these hold:
 *   - the contact is AI-managed (enrollment + no exclusion / `legal_shield*` tag), new (created in
 *     the last 2 hours), has a valid phone, no DND, isn't suppressed, opted out or with Isaac;
 *   - its first activity is an INBOUND call, missed or short (no answer, a voicemail, or under a
 *     minute): a real conversation needs no text;
 *   - nobody has followed up yet (no outbound call or text after the call) and the caller hasn't
 *     texted (then the normal turn answers them), and the AI has never written to them;
 *   - it fits the caller's reply window (8 AM-9 PM their time; held until it opens).
 *
 * Pure apart from the injected ports.
 */

import { resolveTimezone } from "@/lib/leads-the-way/timezone";

import { replyWindowDecision, resolveLeadZones } from "./compliance";
import { isAiManagedContact } from "./config";
import { composeText, dispatchOutbound, introDecision, introParts } from "./outbound";
import { renderTemplate } from "./templates";
import { toE164Nanp } from "./text-utils";
import { templateVars } from "./turn";
import { sanitizeFirstName } from "./ui-strings";
import type { AiSetterPorts, ThreadMessage } from "./types";

/** Wait after "contact created" so the call has ended and GHL has logged it. */
export const NEW_CALLER_DELAY_SECONDS = 240;
/** The call may still be in progress (a long voicemail): look again this many times. */
export const NEW_CALLER_MAX_ATTEMPTS = 3;
export const NEW_CALLER_RETRY_SECONDS = 300;

const NEW_CONTACT_WINDOW_MS = 2 * 3_600_000;
/** Under this, the caller and Isaac didn't really talk. */
const SHORT_CALL_SECONDS = 60;
const AGENT_TZ = "America/New_York";

export type NewCallerResult = { kind: "acted" | "skipped" | "retry"; reason: string; messageId?: string };

function isTextChannel(m: ThreadMessage): boolean {
  return m.channel === "SMS" || m.channel === "WhatsApp";
}

/** Missed, voicemail, or too short to have been a conversation. */
export function isMissedOrShortCall(call: ThreadMessage): boolean {
  if (call.messageType.toUpperCase().includes("VOICEMAIL")) return true;
  if (call.call?.status?.toLowerCase().replace(/_/g, "-") === "no-answer") return true;
  return (call.call?.durationSeconds ?? 0) < SHORT_CALL_SECONDS;
}

export async function runNewCaller(contactId: string, attempt: number, ports: AiSetterPorts): Promise<NewCallerResult> {
  const { ghl, store, config, log } = ports;
  const now = ports.now();
  const canRetry = attempt + 1 < NEW_CALLER_MAX_ATTEMPTS;
  const retryOr = (reason: string): NewCallerResult => (canRetry ? { kind: "retry", reason } : { kind: "skipped", reason });

  const settings = await ports.settings.read();
  if (settings.failedClosed) return retryOr("settings_unavailable");
  if (settings.paused) return { kind: "skipped", reason: "paused_all" };

  const contactRes = await ghl.getContact(contactId);
  if (!contactRes.ok) return contactRes.retryable ? retryOr(`contact_${contactRes.status}`) : { kind: "skipped", reason: `contact_${contactRes.status}` };
  const contact = contactRes.value;
  if (config.locationId && contact.locationId && contact.locationId !== config.locationId) return { kind: "skipped", reason: "wrong_location" };
  if (!isAiManagedContact(contact.tags, config.enrollAll)) return { kind: "skipped", reason: "not_ai_managed" };
  if (!contact.dateAdded || now.getTime() - contact.dateAdded.getTime() > NEW_CONTACT_WINDOW_MS) {
    return { kind: "skipped", reason: "not_new" };
  }
  const e164 = toE164Nanp(contact.phone);
  if (!e164) return { kind: "skipped", reason: "no_valid_phone" };
  if (await store.isSuppressed(e164)) return { kind: "skipped", reason: "suppressed" };
  const smsDnd = contact.dndChannels.SMS;
  if (contact.dnd || smsDnd === "active" || smsDnd === "permanent") return { kind: "skipped", reason: "dnd" };

  const messagesRes = await ghl.listMessages(contactId, { limit: 20, sinceDays: 2 });
  if (!messagesRes.ok) {
    return messagesRes.retryable ? retryOr(`messages_${messagesRes.status}`) : { kind: "skipped", reason: `messages_${messagesRes.status}` };
  }
  const messages = messagesRes.value;
  const call = messages.find((m) => m.channel === "Call" && m.direction === "inbound") ?? null;
  // An empty thread: the call may not be logged yet, look again. Activity but no inbound call:
  // created by a form, an import or by hand, not this flow.
  if (!call) return messages.length === 0 ? retryOr("call_not_logged_yet") : { kind: "skipped", reason: "no_inbound_call" };
  if (!isMissedOrShortCall(call)) return { kind: "skipped", reason: "answered" };
  if (messages.some((m) => m.direction === "inbound" && isTextChannel(m))) return { kind: "skipped", reason: "caller_texted" };
  const followedUp = messages.some(
    (m) => m.direction === "outbound" && m.dateAdded.getTime() > call.dateAdded.getTime() && (m.channel === "Call" || isTextChannel(m))
  );
  if (followedUp) return { kind: "skipped", reason: "already_followed_up" };
  if ((await store.listContactMessages(contactId, 1)).length > 0) return { kind: "skipped", reason: "already_texted" };

  const lead = await store.ensureLead(contactId, { firstName: sanitizeFirstName(contact.firstName) });
  if (lead.status !== "active") return { kind: "skipped", reason: `status_${lead.status}` };

  const zones = resolveLeadZones(
    { ghlTimezone: contact.timezone, state: contact.state, postalCode: contact.postalCode, phone: contact.phone },
    resolveTimezone
  );
  // The caller reached out: the call counts as their latest message for the reply window.
  const window = replyWindowDecision({ now, lastInboundAt: call.dateAdded, zones: zones.zones, stateCodes: zones.stateCodes });
  const notBefore = window.allowedNow ? null : window.nextAllowedAt;
  if (!window.allowedNow && !notBefore) return { kind: "skipped", reason: "no_send_window" };
  const leadZone = zones.primaryZone ?? AGENT_TZ;

  // One text, both languages (the caller's language is unknown): English, then Spanish (usted).
  const vars = templateVars(ports, null, "en", "usted", null);
  const en = renderTemplate("new_caller", "en", "usted", vars);
  const es = renderTemplate("new_caller", "es", "usted", vars);
  if (en.missing.length > 0 || es.missing.length > 0) {
    log.warn("new_caller template missing vars", { contactId, missing: [...en.missing, ...es.missing] });
    return { kind: "skipped", reason: "template_vars" };
  }
  const parts = introParts(lead, "SMS", now, config);
  const text = composeText(`${en.text}\n${es.text}`, {
    lang: "en",
    register: "usted",
    firstName: null,
    brand: config.brandName,
    includeDisclosure: parts.aiNote,
    includeGreeting: false,
    includeStop: parts.stop,
  });
  const localTime = (d: Date) => new Intl.DateTimeFormat("es-US", { timeZone: leadZone, hour: "numeric", minute: "2-digit" }).format(d);

  const res = await dispatchOutbound(
    ports,
    {
      contactId,
      channel: "SMS",
      kind: "template",
      templateId: "new_caller",
      text,
      intent: "new_caller",
      inReplyToInboundId: call.id,
      turnRunId: null,
      notBefore,
      decision: {
        reason: "new_caller",
        channel: "SMS",
        consentBasis: "consumer_initiated_call",
        zones: zones.zones,
        stateCodes: zones.stateCodes,
        zoneSource: zones.source,
        replyWindow: { allowedNow: window.allowedNow, reason: window.reason, nextAllowedAt: window.nextAllowedAt?.toISOString() ?? null },
        callDurationSeconds: call.call?.durationSeconds ?? null,
        callStatus: call.call?.status ?? null,
        contextAt: now.toISOString(),
        inReplyToAt: call.dateAdded.toISOString(),
        referenceAt: (notBefore ?? now).toISOString(),
        leadZone,
        toE164: e164,
        leadStatusAtCreation: lead.status,
        ...introDecision(parts),
      },
      guardFlags: [],
      usage: null,
      forceApproval: false,
    },
    {
      settings,
      firstName: lead.firstName,
      product: null,
      stateCode: null,
      leadLocalTime: localTime(now),
      sendsAtLabel: notBefore ? localTime(notBefore) : "ahora",
    }
  );
  await store.recordEvent(contactId, "new_caller_text", { messageId: res.message.id, status: res.message.status });
  return { kind: "acted", reason: `new_caller_${res.message.status}`, messageId: res.message.id };
}
