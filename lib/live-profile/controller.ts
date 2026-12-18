import { createLiveStore } from "@/lib/live-objections/store";
import {
  addConditionByAgent,
  addMedicationByAgent,
  applyExtraction,
  emptyProfile,
  factCount,
  nameKey,
  phoneDigits,
  removeListItem,
  setFieldByAgent,
  summarizeForModel,
  toggleProductByAgent,
  type ClientProfile,
  type ListName,
  type ProductKey,
  type ProfileExtraction,
  type ScalarKey,
} from "./profile";

/**
 * The live client profile in the browser: listens to the call (finished sentences from the live
 * listener, lib/live-objections/engine.ts), asks the server to turn them into facts, merges them, and
 * saves the profile — and, on request, writes it to the CRM contact as a note.
 *
 * Two speakers. The CLIENT's sentences trigger extraction. The AGENT's sentences (only when his
 * microphone is on) never do: they ride along as the question behind the next client answer, so a
 * bare "no" after "¿usted fuma?" means something. Facts still have to come from the client.
 *
 * Event-driven like the listener: a request goes out when a client sentence arrives and none is in
 * flight, and the next one goes out when that answer comes back. No timers on the hot path, so a
 * background tab (where Chrome slows timers to once a minute) does not delay the card. Only saving
 * is debounced.
 *
 * What leaves the browser: recent call lines, to /api/admin/live-profile/extract (Claude, nothing
 * stored), and the structured profile, to /api/admin/live-profile (encrypted at rest).
 */

const EXTRACT_URL = "/api/admin/live-profile/extract";
const PROFILE_URL = "/api/admin/live-profile";
const CONTACTS_URL = "/api/admin/live-profile/contacts";
const CRM_NOTE_URL = "/api/admin/live-profile/crm-note";
const MAX_LINES_PER_REQUEST = 8;
const CONTEXT_LINES = 10;
const MAX_TRIES = 3;
const SAVE_DEBOUNCE_MS = 1_500;
const HIGHLIGHT_MS = 6_000;
/** Client lines this short say nothing on their own ("sí", "ajá", "está bien")… */
const MIN_WORDS = 3;
/** …unless the agent just asked something: then "no" is an answer. */
const QUESTION_WINDOW_MS = 25_000;
/** Agent lines kept waiting for the client's answer. */
const MAX_AGENT_BUFFER = 4;

export type SaveState = "idle" | "saving" | "saved" | "error";
export type Speaker = "agent" | "client";
export interface DialogueLine {
  speaker: Speaker;
  text: string;
}

export interface CrmState {
  /** A write to the CRM is in flight. */
  syncing: boolean;
  /** Last successful write of this profile to the CRM. */
  syncedAt: string | null;
  error: string | null;
}

/** Who the shared screen shows on the call (lib/live-profile/caller-watch.ts → /api/admin/live-profile/caller). */
export interface CallerState {
  phone: string;
  name: string;
  app: string;
  contacts: ContactHit[];
  /**
   * linked: the profile is this caller's contact (auto=true when the app linked it by itself);
   * suggest: no exact phone match, these contacts may be them; unknown: not in the CRM;
   * new-call: a different caller while the profile already belongs to someone.
   */
  status: "linked" | "suggest" | "unknown" | "new-call";
  /** The screen's number matched exactly one CRM contact (contacts[0]). */
  exact: boolean;
  auto: boolean;
  dismissed: boolean;
  at: number;
}

export interface CallerReadingResult {
  reading: { inCall: boolean; app: string; phone: string; name: string; direction: string };
  match: { kind: "phone" | "name" | "none"; contacts: ContactHit[] };
}

export interface ProfileViewState {
  profile: ClientProfile;
  recordId: string | null;
  contact: { id: string; name: string } | null;
  save: SaveState;
  crm: CrmState;
  /** A request to Claude is in flight. */
  extracting: boolean;
  /** Last extraction problem, in plain words; null when fine. */
  problem: string | null;
  /** Keys that just changed ("field:age", "condition:<id>"…) → when. */
  highlights: Record<string, number>;
  caller: CallerState | null;
}

export interface ContactHit {
  id: string;
  name: string;
  phone: string;
  email: string;
}

interface ControllerOptions {
  getAuthToken: () => Promise<string | null>;
  getContext: () => { language: "en" | "es"; lob: string };
}

type Batch = { lines: DialogueLine[]; tries: number };

const NO_CRM: CrmState = { syncing: false, syncedAt: null, error: null };

function freshState(): ProfileViewState {
  return {
    profile: emptyProfile(),
    recordId: null,
    contact: null,
    save: "idle",
    crm: NO_CRM,
    extracting: false,
    problem: null,
    highlights: {},
    caller: null,
  };
}

/** A profile this young, with no other caller seen, belongs to the call that is up now. */
const FRESH_PROFILE_MS = 10 * 60_000;

function nameOf(profile: ClientProfile): string {
  return [profile.fields.firstName?.value, profile.fields.lastName?.value].filter(Boolean).join(" ");
}

export class LiveProfileController {
  readonly state = createLiveStore<ProfileViewState>(freshState());

  private pending: Batch[] = [];
  private context: DialogueLine[] = [];
  private agentBuffer: { text: string; at: number }[] = [];
  private inFlight = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  /** The save in flight. Saves run one at a time, or a new profile's first save could insert twice. */
  private saving: Promise<void> | null = null;
  /** Bumped by reset(), so an answer that arrives for the previous client is dropped. */
  private generation = 0;
  /** The caller last seen on screen (phone digits or name), and when this profile was started. */
  private lastCallerKey: string | null = null;
  private profileStartedAt = Date.now();

  constructor(private readonly options: ControllerOptions) {}

  private async authHeaders(json = false): Promise<Record<string, string>> {
    const jwt = await this.options.getAuthToken().catch(() => null);
    return { ...(json ? { "Content-Type": "application/json" } : {}), ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) };
  }

  // ─── listening ────────────────────────────────────────────────────────────

  /** A finished sentence from the agent (his microphone). Context only — never triggers a request. */
  ingestAgent(text: string): void {
    const line = text.trim();
    if (!line) return;
    this.agentBuffer.push({ text: line, at: Date.now() });
    if (this.agentBuffer.length > MAX_AGENT_BUFFER) this.agentBuffer.shift();
  }

  /** A finished sentence from the client. */
  ingest(text: string): void {
    const line = text.trim();
    if (!line) return;
    const now = Date.now();
    const recentAgent = this.agentBuffer.filter((a) => now - a.at < QUESTION_WINDOW_MS);
    const askedSomething = recentAgent.some((a) => /[?¿]/.test(a.text));
    const words = line.split(/\s+/).length;
    if (words < MIN_WORDS && !/\d/.test(line) && !askedSomething) return;

    // The agent's lines since the last client line travel with this answer, in order.
    const lines: DialogueLine[] = [
      ...recentAgent.map((a) => ({ speaker: "agent" as const, text: a.text })),
      { speaker: "client", text: line },
    ];
    this.agentBuffer = [];
    const last = this.pending[this.pending.length - 1];
    if (last && last.tries === 0 && last.lines.length + lines.length <= MAX_LINES_PER_REQUEST) last.lines.push(...lines);
    else this.pending.push({ lines, tries: 0 });
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.inFlight || !this.pending.length) return;
    const batch = this.pending.shift()!;
    // While one request was out, several sentences may have queued: send them together.
    while (
      this.pending.length &&
      this.pending[0].tries === 0 &&
      batch.lines.length + this.pending[0].lines.length <= MAX_LINES_PER_REQUEST
    ) {
      batch.lines.push(...this.pending.shift()!.lines);
    }
    this.inFlight = true;
    this.patch({ extracting: true });
    const generation = this.generation;
    const { language, lob } = this.options.getContext();

    let extraction: ProfileExtraction | null = null;
    let problem: string | null = null;
    let retryable = true;
    try {
      const res = await fetch(EXTRACT_URL, {
        method: "POST",
        headers: await this.authHeaders(true),
        body: JSON.stringify({
          language,
          lob,
          known: summarizeForModel(this.state.get().profile),
          earlier: this.context.slice(-CONTEXT_LINES),
          lines: batch.lines,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(45_000),
      });
      const body = (await res.json().catch(() => null)) as
        | { ok: true; extraction: ProfileExtraction }
        | { ok: false; error?: string; retryable?: boolean }
        | null;
      if (body?.ok) extraction = body.extraction;
      else {
        problem = body && !body.ok && body.error ? body.error : `HTTP ${res.status}`;
        retryable = !(body && !body.ok && body.retryable === false);
      }
    } catch {
      problem = "no connection";
    }

    this.inFlight = false;
    if (generation !== this.generation) {
      this.patch({ extracting: false });
      void this.pump();
      return;
    }

    if (extraction) {
      this.remember(batch.lines);
      const { profile, changed } = applyExtraction(this.state.get().profile, extraction);
      if (changed.length) {
        const now = Date.now();
        const highlights = { ...this.state.get().highlights };
        for (const key of changed) highlights[key] = now;
        this.patch({ profile, highlights, problem: null });
        this.scheduleSave();
        setTimeout(() => this.clearHighlights(), HIGHLIGHT_MS + 100);
      } else {
        this.patch({ problem: null });
      }
    } else {
      this.patch({ problem });
      // A transient failure is retried with the next request; a hard one (no key, no credit) is not.
      if (retryable && batch.tries + 1 < MAX_TRIES) this.pending.unshift({ lines: batch.lines, tries: batch.tries + 1 });
      else this.remember(batch.lines);
    }
    this.patch({ extracting: this.pending.length > 0 });
    void this.pump();
  }

  private remember(lines: DialogueLine[]): void {
    this.context.push(...lines);
    if (this.context.length > CONTEXT_LINES * 2) this.context = this.context.slice(-CONTEXT_LINES);
  }

  private clearHighlights(): void {
    const now = Date.now();
    const highlights = Object.fromEntries(
      Object.entries(this.state.get().highlights).filter(([, at]) => now - at < HIGHLIGHT_MS)
    );
    this.patch({ highlights });
  }

  // ─── the agent's edits ───────────────────────────────────────────────────

  setField(key: ScalarKey, raw: unknown): void {
    this.update(setFieldByAgent(this.state.get().profile, key, raw));
  }
  removeField(key: ScalarKey): void {
    this.update(setFieldByAgent(this.state.get().profile, key, null));
  }
  removeItem(list: ListName, id: string): void {
    this.update(removeListItem(this.state.get().profile, list, id));
  }
  addCondition(name: string): void {
    this.update(addConditionByAgent(this.state.get().profile, name));
  }
  addMedication(name: string): void {
    this.update(addMedicationByAgent(this.state.get().profile, name));
  }
  toggleProduct(product: ProductKey): void {
    this.update(toggleProductByAgent(this.state.get().profile, product));
  }

  private update(profile: ClientProfile): void {
    if (profile === this.state.get().profile) return;
    this.patch({ profile });
    this.scheduleSave();
  }

  // ─── contacts and records ────────────────────────────────────────────────

  async searchContacts(query: string): Promise<ContactHit[]> {
    const res = await fetch(`${CONTACTS_URL}?q=${encodeURIComponent(query)}`, {
      headers: await this.authHeaders(),
      cache: "no-store",
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; contacts?: ContactHit[] } | null;
    return body?.ok && Array.isArray(body.contacts) ? body.contacts : [];
  }

  /**
   * Links the profile to a CRM contact. If this agent already has a profile for that contact (an
   * earlier call), it is loaded and what was learned on this call is laid over it; otherwise the
   * current profile is kept and the CRM fills its blanks.
   */
  async linkContact(hit: ContactHit): Promise<void> {
    const res = await fetch(`${PROFILE_URL}?contactId=${encodeURIComponent(hit.id)}`, {
      headers: await this.authHeaders(),
      cache: "no-store",
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as
      | { ok: true; id: string | null; contactId: string; profile: ClientProfile; contactName: string; crmSyncedAt: string | null }
      | { ok: false }
      | null;
    if (!body?.ok) {
      this.patch({ problem: "could not load the CRM contact" });
      return;
    }
    const current = this.state.get();
    const merged = overlay(body.profile, current.profile);
    this.patch({
      profile: merged,
      contact: { id: hit.id, name: body.contactName || hit.name },
      // A contact with a saved profile continues that record; otherwise this one becomes linked.
      recordId: body.id ?? current.recordId,
      crm: { syncing: false, syncedAt: body.id ? body.crmSyncedAt : null, error: null },
      problem: null,
    });
    this.dirty = true;
    await this.saveNow();
  }

  /** Opens a saved profile (the /admin/client-profiles page). */
  async loadRecord(id: string): Promise<boolean> {
    const res = await fetch(`${PROFILE_URL}?id=${encodeURIComponent(id)}`, {
      headers: await this.authHeaders(),
      cache: "no-store",
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as
      | { ok: true; id: string; contactId: string | null; profile: ClientProfile; crmSyncedAt: string | null }
      | { ok: false }
      | null;
    if (!body?.ok) return false;
    this.openRecord(body);
    return true;
  }

  /** Shows a saved profile the server already loaded (the profile page renders it on the server). */
  openRecord(record: { id: string; contactId: string | null; profile: ClientProfile; crmSyncedAt: string | null }): void {
    this.generation += 1;
    this.lastCallerKey = null;
    this.profileStartedAt = Date.now();
    this.pending = [];
    this.context = [];
    this.agentBuffer = [];
    this.dirty = false;
    this.state.set({
      ...freshState(),
      profile: record.profile,
      recordId: record.id,
      contact: record.contactId ? { id: record.contactId, name: nameOf(record.profile) } : null,
      save: "saved",
      crm: { syncing: false, syncedAt: record.crmSyncedAt, error: null },
    });
  }

  /** Deletes the saved profile and starts empty. Its CRM note, if any, stays in the CRM. */
  async deleteRecord(): Promise<boolean> {
    const { recordId } = this.state.get();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.dirty = false;
    if (recordId) {
      const res = await fetch(`${PROFILE_URL}?id=${encodeURIComponent(recordId)}`, {
        method: "DELETE",
        headers: await this.authHeaders(),
      }).catch(() => null);
      if (!res?.ok) return false;
    }
    this.generation += 1;
    this.lastCallerKey = null;
    this.profileStartedAt = Date.now();
    this.pending = [];
    this.context = [];
    this.agentBuffer = [];
    this.state.set(freshState());
    return true;
  }

  /** Starts a fresh profile for the next client (the current one is saved first). */
  async reset(): Promise<void> {
    await this.saveNow();
    this.generation += 1;
    this.lastCallerKey = null;
    this.profileStartedAt = Date.now();
    this.pending = [];
    this.context = [];
    this.agentBuffer = [];
    this.state.set(freshState());
  }

  // ─── who is on the call (read from the shared screen) ────────────────────

  /**
   * What the screen shows on the call, with its CRM matches. The rules that keep a client's facts out
   * of someone else's contact:
   *   - an exact phone match links by itself ONLY when the profile belongs to this call: nothing is
   *     linked yet, no other caller was seen for it, and it is fresh (or empty);
   *   - a different caller while the profile belongs to someone becomes a «Nueva llamada» banner —
   *     never a silent switch;
   *   - a name only (WhatsApp often shows a saved name) is a suggestion to confirm;
   *   - a number that is not in the CRM goes into the profile's phone so it is not lost.
   */
  async onCallerSeen(result: CallerReadingResult): Promise<void> {
    const { reading, match } = result;
    if (!reading.inCall) return;
    const digits = phoneDigits(reading.phone) ?? "";
    const key = digits || nameKey(reading.name);
    if (!key || key === this.lastCallerKey) return;
    const firstCaller = this.lastCallerKey === null;
    this.lastCallerKey = key;

    const now = Date.now();
    const st = this.state.get();
    const exact = match.kind === "phone" && match.contacts.length === 1 ? match.contacts[0] : null;
    const base = {
      phone: digits,
      name: reading.name,
      app: reading.app,
      contacts: match.contacts,
      exact: Boolean(exact),
      auto: false,
      dismissed: false,
      at: now,
    };

    if (exact && st.contact?.id === exact.id) {
      this.patch({ caller: { ...base, status: "linked" } });
      return;
    }
    const ownsThisCall =
      !st.contact && (factCount(st.profile) === 0 || (firstCaller && now - this.profileStartedAt < FRESH_PROFILE_MS));

    if (exact && ownsThisCall) {
      await this.linkContact(exact);
      this.patch({ caller: { ...base, status: "linked", auto: true } });
      return;
    }
    if (!ownsThisCall) {
      this.patch({ caller: { ...base, status: "new-call" } });
      return;
    }
    if (digits && !st.profile.fields.phone) {
      const where = reading.app === "whatsapp" ? "WhatsApp" : reading.app === "kixie" ? "Kixie" : "la pantalla";
      const { profile } = applyExtraction(st.profile, {
        facts: [{ field: "phone", value: digits, evidence: `visto en ${where}` }],
        conditions: [],
        medications: [],
        hospitalizations: [],
        products: [],
      });
      if (profile !== st.profile) {
        this.patch({ profile });
        this.scheduleSave();
      }
    }
    this.patch({ caller: { ...base, status: match.contacts.length ? "suggest" : "unknown" } });
  }

  /** «Perfil nuevo» on a new call: saves the current profile, starts one for this caller. */
  async startNewProfileFor(hit: ContactHit | null): Promise<void> {
    const caller = this.state.get().caller;
    const key = this.lastCallerKey;
    await this.reset();
    this.lastCallerKey = key;
    if (hit) {
      await this.linkContact(hit);
      if (caller) this.patch({ caller: { ...caller, status: "linked", auto: false, dismissed: false } });
    } else if (caller) {
      if (caller.phone) this.update(applyExtraction(this.state.get().profile, {
        facts: [{ field: "phone", value: caller.phone, evidence: "visto en la pantalla" }],
        conditions: [], medications: [], hospitalizations: [], products: [],
      }).profile);
      this.patch({ caller: { ...caller, status: caller.contacts.length ? "suggest" : "unknown" } });
    }
  }

  /** The agent picked one of the suggested contacts. */
  async confirmCaller(hit: ContactHit): Promise<void> {
    await this.linkContact(hit);
    const caller = this.state.get().caller;
    if (caller) this.patch({ caller: { ...caller, status: "linked", auto: false } });
  }

  dismissCaller(): void {
    const caller = this.state.get().caller;
    if (caller) this.patch({ caller: { ...caller, dismissed: true } });
  }

  // ─── the CRM note ────────────────────────────────────────────────────────

  /** «Guardar en el CRM»: saves, then writes (or updates) the profile's note on the linked contact. */
  async saveToCrm(): Promise<boolean> {
    const { contact } = this.state.get();
    if (!contact) {
      this.patchCrm({ error: "link a CRM contact first" });
      return false;
    }
    this.patchCrm({ syncing: true, error: null });
    this.dirty = true;
    await this.saveNow();
    const { recordId } = this.state.get();
    if (!recordId) {
      this.patchCrm({ syncing: false, error: "could not save the profile" });
      return false;
    }
    try {
      const res = await fetch(CRM_NOTE_URL, {
        method: "POST",
        headers: await this.authHeaders(true),
        body: JSON.stringify({ id: recordId, language: this.options.getContext().language }),
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; syncedAt?: string; error?: string } | null;
      if (res.ok && body?.ok && body.syncedAt) {
        this.patchCrm({ syncing: false, syncedAt: body.syncedAt, error: null });
        return true;
      }
      this.patchCrm({ syncing: false, error: body?.error ?? `HTTP ${res.status}` });
    } catch {
      this.patchCrm({ syncing: false, error: "no connection" });
    }
    return false;
  }

  private patchCrm(partial: Partial<CrmState>): void {
    this.state.set((prev) => ({ ...prev, crm: { ...prev.crm, ...partial } }));
  }

  // ─── saving ──────────────────────────────────────────────────────────────

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.saveNow(), SAVE_DEBOUNCE_MS);
  }

  async saveNow(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    while (this.saving) await this.saving;
    const job = this.save();
    this.saving = job;
    try {
      await job;
    } finally {
      if (this.saving === job) this.saving = null;
    }
  }

  private async save(): Promise<void> {
    const { profile, recordId, contact } = this.state.get();
    if (!this.dirty || (factCount(profile) === 0 && !contact)) return;
    this.dirty = false;
    const generation = this.generation;
    this.patch({ save: "saving" });
    try {
      const res = await fetch(PROFILE_URL, {
        method: "PUT",
        headers: await this.authHeaders(true),
        body: JSON.stringify({ id: recordId, contactId: contact?.id ?? null, profile }),
        cache: "no-store",
        keepalive: true,
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; id?: string } | null;
      if (res.ok && body?.ok && body.id) {
        // Only adopt the id if the agent has not moved on to the next client meanwhile.
        if (generation === this.generation) {
          this.patch({ recordId: body.id, save: this.dirty ? "saving" : "saved" });
        }
        return;
      }
      if (generation === this.generation) {
        this.dirty = true;
        this.patch({ save: "error" });
      }
    } catch {
      if (generation === this.generation) {
        this.dirty = true;
        this.patch({ save: "error" });
      }
    }
  }

  private patch(partial: Partial<ProfileViewState>): void {
    this.state.set((prev) => ({ ...prev, ...partial }));
  }
}

/** `top` laid over `base`: its call/agent facts win, its list items are added when new by name. */
function overlay(base: ClientProfile, top: ClientProfile): ClientProfile {
  const fields = { ...base.fields };
  for (const [key, fact] of Object.entries(top.fields)) {
    if (fact && fact.source !== "crm") fields[key as ScalarKey] = fact;
  }
  const merge = <T,>(a: { data: T }[], b: { data: T }[], name: (item: T) => string) => {
    const seen = new Set(a.map((item) => name(item.data).toLowerCase()));
    return [...a, ...b.filter((item) => !seen.has(name(item.data).toLowerCase()))];
  };
  return {
    ...base,
    fields,
    conditions: merge(base.conditions, top.conditions, (d) => d.name) as ClientProfile["conditions"],
    medications: merge(base.medications, top.medications, (d) => d.name) as ClientProfile["medications"],
    hospitalizations: merge(base.hospitalizations, top.hospitalizations, (d) => d.reason) as ClientProfile["hospitalizations"],
    products: merge(base.products, top.products, (d) => d.product) as ClientProfile["products"],
    updatedAt: Date.now(),
  };
}
