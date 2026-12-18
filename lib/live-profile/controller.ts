import { createLiveStore } from "@/lib/live-objections/store";
import {
  addConditionByAgent,
  addMedicationByAgent,
  applyExtraction,
  emptyProfile,
  factCount,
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
 * The live client profile in the browser: listens to what the client says (finished sentences from
 * the live listener, lib/live-objections/engine.ts), asks the server to turn them into facts, merges
 * them, and saves the profile.
 *
 * Event-driven like the listener: a request goes out when a sentence arrives and none is in flight,
 * and the next one goes out when that answer comes back. No timers on the hot path, so a background
 * tab (where Chrome slows timers to once a minute) does not delay the card. Only saving is debounced.
 *
 * What leaves the browser: the client's recent sentences, to /api/admin/live-profile/extract (Claude,
 * nothing stored), and the structured profile, to /api/admin/live-profile (encrypted at rest).
 */

const EXTRACT_URL = "/api/admin/live-profile/extract";
const PROFILE_URL = "/api/admin/live-profile";
const CONTACTS_URL = "/api/admin/live-profile/contacts";
const MAX_LINES_PER_REQUEST = 6;
const CONTEXT_LINES = 8;
const MAX_TRIES = 3;
const SAVE_DEBOUNCE_MS = 1_500;
const HIGHLIGHT_MS = 6_000;
/** Lines this short say nothing without the agent's question ("sí", "ajá", "está bien"). */
const MIN_WORDS = 3;

export type SaveState = "idle" | "saving" | "saved" | "error";

export interface ProfileViewState {
  profile: ClientProfile;
  recordId: string | null;
  contact: { id: string; name: string } | null;
  save: SaveState;
  /** A request to Claude is in flight. */
  extracting: boolean;
  /** Last extraction problem, in plain words; null when fine. */
  problem: string | null;
  /** Keys that just changed ("field:age", "condition:<id>"…) → when. */
  highlights: Record<string, number>;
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

type Batch = { lines: string[]; tries: number };

export class LiveProfileController {
  readonly state = createLiveStore<ProfileViewState>({
    profile: emptyProfile(),
    recordId: null,
    contact: null,
    save: "idle",
    extracting: false,
    problem: null,
    highlights: {},
  });

  private pending: Batch[] = [];
  private context: string[] = [];
  private inFlight = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  /** The save in flight. Saves run one at a time, or a new profile's first save could insert twice. */
  private saving: Promise<void> | null = null;
  /** Bumped by reset(), so an answer that arrives for the previous client is dropped. */
  private generation = 0;

  constructor(private readonly options: ControllerOptions) {}

  // ─── listening ────────────────────────────────────────────────────────────

  /** A finished sentence from the client. */
  ingest(text: string): void {
    const line = text.trim();
    if (!line) return;
    const words = line.split(/\s+/).length;
    if (words < MIN_WORDS && !/\d/.test(line)) return;
    const last = this.pending[this.pending.length - 1];
    if (last && last.tries === 0 && last.lines.length < MAX_LINES_PER_REQUEST) last.lines.push(line);
    else this.pending.push({ lines: [line], tries: 0 });
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.inFlight || !this.pending.length) return;
    const batch = this.pending.shift()!;
    // While one request was out, several sentences may have queued: send them together.
    while (this.pending.length && batch.lines.length < MAX_LINES_PER_REQUEST && this.pending[0].tries === 0) {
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
      const jwt = await this.options.getAuthToken().catch(() => null);
      const res = await fetch(EXTRACT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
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
      this.context.push(...batch.lines);
      if (this.context.length > CONTEXT_LINES * 2) this.context = this.context.slice(-CONTEXT_LINES);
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
      else this.context.push(...batch.lines);
    }
    this.patch({ extracting: this.pending.length > 0 });
    void this.pump();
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

  // ─── contacts ────────────────────────────────────────────────────────────

  async searchContacts(query: string): Promise<ContactHit[]> {
    const jwt = await this.options.getAuthToken().catch(() => null);
    const res = await fetch(`${CONTACTS_URL}?q=${encodeURIComponent(query)}`, {
      headers: jwt ? { Authorization: `Bearer ${jwt}` } : undefined,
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
    const jwt = await this.options.getAuthToken().catch(() => null);
    const res = await fetch(`${PROFILE_URL}?contactId=${encodeURIComponent(hit.id)}`, {
      headers: jwt ? { Authorization: `Bearer ${jwt}` } : undefined,
      cache: "no-store",
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as
      | { ok: true; id: string | null; contactId: string; profile: ClientProfile; contactName: string }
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
      problem: null,
    });
    this.dirty = true;
    await this.saveNow();
  }

  /** Starts a fresh profile for the next client (the current one is saved first). */
  async reset(): Promise<void> {
    await this.saveNow();
    this.generation += 1;
    this.pending = [];
    this.context = [];
    this.state.set({
      profile: emptyProfile(),
      recordId: null,
      contact: null,
      save: "idle",
      extracting: false,
      problem: null,
      highlights: {},
    });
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
      const jwt = await this.options.getAuthToken().catch(() => null);
      const res = await fetch(PROFILE_URL, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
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
