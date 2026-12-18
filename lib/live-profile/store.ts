import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { liveClientProfiles } from "@/lib/db/schema";
import { decryptString, encryptString } from "@/lib/crypto/field-encryption";
import {
  AGENT_CRM_API_BASE,
  agentCrmGetBaseCredentials,
  agentCrmGetContactNative,
  agentCrmJsonHeaders,
  agentCrmSearchContacts,
  type AgentCrmContactSummary,
} from "@/lib/agent-crm-contacts";
import { formatProfileNote, PROFILE_NOTE_TITLE } from "./crm-note";
import {
  emptyProfile,
  factCount,
  fillFromCrm,
  isClientProfile,
  stateCode,
  type ClientProfile,
  type ProductKey,
  type ScalarKey,
} from "./profile";

/**
 * Saving, loading, listing and deleting live client profiles, and writing one to the CRM.
 *
 * The profile is encrypted as one string with the intake key (lib/crypto/field-encryption.ts), so the
 * table holds no readable personal data; each profile belongs to the agent who made it. The CRM only
 * ever gets what the agent sends with «Guardar en el CRM»: one note per profile, kept up to date.
 */

const MAX_PROFILE_BYTES = 200_000;
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.isaacplans.com").replace(/\/$/, "");

function newId(): string {
  return `lcp_${crypto.randomUUID()}`;
}

function decode(data: string): ClientProfile | null {
  try {
    const parsed = JSON.parse(decryptString(data)) as unknown;
    return isClientProfile(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

type Row = typeof liveClientProfiles.$inferSelect;

export type StoredProfile = {
  id: string;
  contactId: string | null;
  profile: ClientProfile;
  updatedAt: string;
  crmSyncedAt: string | null;
};

function toStored(row: Row | undefined): StoredProfile | null {
  const profile = row ? decode(row.data) : null;
  return row && profile
    ? {
        id: row.id,
        contactId: row.contactId,
        profile,
        updatedAt: row.updatedAt.toISOString(),
        crmSyncedAt: row.crmSyncedAt?.toISOString() ?? null,
      }
    : null;
}

export async function loadProfileById(ownerUserId: string, id: string): Promise<StoredProfile | null> {
  const [row] = await db
    .select()
    .from(liveClientProfiles)
    .where(and(eq(liveClientProfiles.id, id), eq(liveClientProfiles.ownerUserId, ownerUserId)))
    .limit(1);
  return toStored(row);
}

export async function loadProfileByContact(ownerUserId: string, contactId: string): Promise<StoredProfile | null> {
  const [row] = await db
    .select()
    .from(liveClientProfiles)
    .where(and(eq(liveClientProfiles.contactId, contactId), eq(liveClientProfiles.ownerUserId, ownerUserId)))
    .limit(1);
  return toStored(row);
}

export type SaveResult = { ok: true; id: string } | { ok: false; error: string; status: number };

/**
 * Creates or updates a profile. Linking a contact that already has a profile of this agent's merges
 * nothing — it fails, and the browser loads that profile instead (lib/live-profile/controller.ts).
 */
export async function saveProfile(
  ownerUserId: string,
  input: { id: string | null; contactId: string | null; profile: unknown }
): Promise<SaveResult> {
  if (!isClientProfile(input.profile)) return { ok: false, error: "not a profile", status: 400 };
  const json = JSON.stringify(input.profile);
  if (json.length > MAX_PROFILE_BYTES) return { ok: false, error: "profile too large", status: 413 };
  const data = encryptString(json);
  const now = new Date();

  if (input.id) {
    const updated = await db
      .update(liveClientProfiles)
      .set({ data, contactId: input.contactId, updatedAt: now })
      .where(and(eq(liveClientProfiles.id, input.id), eq(liveClientProfiles.ownerUserId, ownerUserId)))
      .returning({ id: liveClientProfiles.id })
      .catch((error: unknown) => {
        if (String((error as Error)?.message ?? error).includes("live_client_profiles_owner_contact_idx")) return null;
        throw error;
      });
    if (updated === null) return { ok: false, error: "contact already has a profile", status: 409 };
    if (updated.length) return { ok: true, id: input.id };
  }

  const id = newId();
  try {
    await db.insert(liveClientProfiles).values({
      id,
      ownerUserId,
      contactId: input.contactId,
      data,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (String((error as Error)?.message ?? error).includes("live_client_profiles_owner_contact_idx")) {
      return { ok: false, error: "contact already has a profile", status: 409 };
    }
    throw error;
  }
  return { ok: true, id };
}

/** Deletes one of this agent's profiles. The CRM note, if any, stays in the CRM. */
export async function deleteProfile(ownerUserId: string, id: string): Promise<boolean> {
  const deleted = await db
    .delete(liveClientProfiles)
    .where(and(eq(liveClientProfiles.id, id), eq(liveClientProfiles.ownerUserId, ownerUserId)))
    .returning({ id: liveClientProfiles.id });
  return deleted.length > 0;
}

// ─── the list on /admin/client-profiles ─────────────────────────────────────

export type ProfileSummary = {
  id: string;
  name: string;
  contactId: string | null;
  age: number | null;
  state: string | null;
  products: ProductKey[];
  conditions: string[];
  medications: string[];
  facts: number;
  updatedAt: string;
  crmSyncedAt: string | null;
  /** Changed since it was last written to the CRM. */
  crmOutdated: boolean;
};

export async function listProfiles(ownerUserId: string, limit = 500): Promise<ProfileSummary[]> {
  const rows = await db
    .select()
    .from(liveClientProfiles)
    .where(eq(liveClientProfiles.ownerUserId, ownerUserId))
    .orderBy(desc(liveClientProfiles.updatedAt))
    .limit(limit);
  const out: ProfileSummary[] = [];
  for (const row of rows) {
    const profile = decode(row.data);
    if (!profile) continue;
    const f = profile.fields;
    const name = [f.firstName?.value, f.lastName?.value].filter(Boolean).join(" ");
    out.push({
      id: row.id,
      name,
      contactId: row.contactId,
      age: typeof f.age?.value === "number" ? f.age.value : null,
      state: typeof f.state?.value === "string" ? f.state.value : null,
      products: profile.products.map((p) => p.data.product),
      conditions: profile.conditions.map((c) => c.data.name),
      medications: profile.medications.map((m) => m.data.name),
      facts: factCount(profile),
      updatedAt: row.updatedAt.toISOString(),
      crmSyncedAt: row.crmSyncedAt?.toISOString() ?? null,
      crmOutdated: Boolean(row.crmSyncedAt && row.updatedAt > row.crmSyncedAt),
    });
  }
  return out;
}

// ─── CRM ────────────────────────────────────────────────────────────────────

export type CrmContactHit = Pick<AgentCrmContactSummary, "id" | "name" | "phone" | "email">;

export async function searchCrmContacts(query: string): Promise<CrmContactHit[]> {
  const creds = agentCrmGetBaseCredentials();
  if (!creds || query.trim().length < 2) return [];
  const hits = await agentCrmSearchContacts(query, creds.locationId, creds.token, "[live-profile]");
  return hits.slice(0, 10).map(({ id, name, phone, email }) => ({ id, name, phone, email }));
}

/**
 * The profile to show for a contact: this agent's saved one, or a new one pre-filled from the CRM
 * (name, date of birth, state, city, ZIP — blanks only; the call and the agent always win).
 */
export async function profileForContact(
  ownerUserId: string,
  contactId: string
): Promise<{ id: string | null; contactId: string; profile: ClientProfile; contactName: string; crmSyncedAt: string | null }> {
  const creds = agentCrmGetBaseCredentials();
  const contact = creds ? await agentCrmGetContactNative(contactId, creds.token).catch(() => null) : null;
  const contactName = contact ? [contact.firstName, contact.lastName].filter(Boolean).join(" ") : "";
  const crmValues: Partial<Record<ScalarKey, unknown>> = contact
    ? {
        firstName: contact.firstName,
        lastName: contact.lastName,
        dob: contact.dateOfBirth?.slice(0, 10),
        state: stateCode(contact.state) ?? undefined,
        city: contact.city,
        zip: contact.postalCode,
        phone: contact.phone,
      }
    : {};

  const saved = await loadProfileByContact(ownerUserId, contactId);
  const base = saved?.profile ?? emptyProfile();
  return {
    id: saved?.id ?? null,
    contactId,
    profile: fillFromCrm(base, crmValues),
    contactName,
    crmSyncedAt: saved?.crmSyncedAt ?? null,
  };
}

export type CrmSyncResult =
  | { ok: true; noteId: string | null; syncedAt: string; created: boolean }
  | { ok: false; error: string; status: number };

async function writeNote(
  token: string,
  contactId: string,
  noteId: string | null,
  body: string
): Promise<{ ok: true; noteId: string | null; created: boolean } | { ok: false; status: number; text: string }> {
  // Update the profile's own note when there is one…
  if (noteId) {
    const res = await fetch(`${AGENT_CRM_API_BASE}/contacts/${encodeURIComponent(contactId)}/notes/${encodeURIComponent(noteId)}`, {
      method: "PUT",
      headers: agentCrmJsonHeaders(token),
      body: JSON.stringify({ body }),
    });
    if (res.ok) return { ok: true, noteId, created: false };
    // …and if Isaac deleted it in the CRM, write a fresh one instead of failing.
    if (res.status !== 404 && res.status !== 400) return { ok: false, status: res.status, text: await res.text() };
  }
  const res = await fetch(`${AGENT_CRM_API_BASE}/contacts/${encodeURIComponent(contactId)}/notes`, {
    method: "POST",
    headers: agentCrmJsonHeaders(token),
    body: JSON.stringify({ body, title: PROFILE_NOTE_TITLE }),
  });
  const text = await res.text();
  if (!res.ok) return { ok: false, status: res.status, text };
  try {
    const data = JSON.parse(text) as { note?: { id?: string }; id?: string };
    return { ok: true, noteId: data.note?.id ?? data.id ?? null, created: true };
  } catch {
    return { ok: true, noteId: null, created: true };
  }
}

/**
 * «Guardar en el CRM»: writes the saved profile to its contact as ONE note, created the first time
 * and updated in place afterwards. Facts only — the client's quoted words stay in the database.
 */
export async function syncProfileToCrm(
  ownerUserId: string,
  id: string,
  language: "en" | "es" = "es"
): Promise<CrmSyncResult> {
  const [row] = await db
    .select()
    .from(liveClientProfiles)
    .where(and(eq(liveClientProfiles.id, id), eq(liveClientProfiles.ownerUserId, ownerUserId)))
    .limit(1);
  if (!row) return { ok: false, error: "profile not found", status: 404 };
  if (!row.contactId) return { ok: false, error: "link a CRM contact first", status: 409 };
  const profile = decode(row.data);
  if (!profile) return { ok: false, error: "profile could not be read", status: 500 };
  const creds = agentCrmGetBaseCredentials();
  if (!creds) return { ok: false, error: "CRM is not configured", status: 503 };

  const now = new Date();
  const body = formatProfileNote(profile, {
    language,
    now,
    profileUrl: `${SITE_URL}/es/admin/client-profiles/${row.id}`,
  });
  const result = await writeNote(creds.token, row.contactId, row.crmNoteId, body);
  if (!result.ok) {
    // Status and a short prefix of the CRM's error only: never the note body.
    console.error("[live-profile] CRM note:", result.status, result.text.slice(0, 200));
    return { ok: false, error: `CRM refused the note (${result.status})`, status: 502 };
  }
  await db
    .update(liveClientProfiles)
    .set({ crmNoteId: result.noteId ?? row.crmNoteId, crmSyncedAt: now })
    .where(eq(liveClientProfiles.id, row.id));
  return { ok: true, noteId: result.noteId, syncedAt: now.toISOString(), created: result.created };
}
