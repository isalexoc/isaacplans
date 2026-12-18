import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { liveClientProfiles } from "@/lib/db/schema";
import { decryptString, encryptString } from "@/lib/crypto/field-encryption";
import {
  agentCrmGetBaseCredentials,
  agentCrmGetContactNative,
  agentCrmSearchContacts,
  type AgentCrmContactSummary,
} from "@/lib/agent-crm-contacts";
import { emptyProfile, fillFromCrm, isClientProfile, stateCode, type ClientProfile, type ScalarKey } from "./profile";

/**
 * Saving and loading live client profiles. The profile is encrypted as one string with the intake
 * key (lib/crypto/field-encryption.ts), so the table holds no readable personal data; each profile
 * belongs to the agent who made it.
 */

const MAX_PROFILE_BYTES = 200_000;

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

export type StoredProfile = { id: string; contactId: string | null; profile: ClientProfile; updatedAt: string };

export async function loadProfileById(ownerUserId: string, id: string): Promise<StoredProfile | null> {
  const [row] = await db
    .select()
    .from(liveClientProfiles)
    .where(and(eq(liveClientProfiles.id, id), eq(liveClientProfiles.ownerUserId, ownerUserId)))
    .limit(1);
  const profile = row ? decode(row.data) : null;
  return row && profile
    ? { id: row.id, contactId: row.contactId, profile, updatedAt: row.updatedAt.toISOString() }
    : null;
}

export async function loadProfileByContact(ownerUserId: string, contactId: string): Promise<StoredProfile | null> {
  const [row] = await db
    .select()
    .from(liveClientProfiles)
    .where(and(eq(liveClientProfiles.contactId, contactId), eq(liveClientProfiles.ownerUserId, ownerUserId)))
    .limit(1);
  const profile = row ? decode(row.data) : null;
  return row && profile
    ? { id: row.id, contactId: row.contactId, profile, updatedAt: row.updatedAt.toISOString() }
    : null;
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
): Promise<{ id: string | null; contactId: string; profile: ClientProfile; contactName: string }> {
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
      }
    : {};

  const saved = await loadProfileByContact(ownerUserId, contactId);
  const base = saved?.profile ?? emptyProfile();
  return {
    id: saved?.id ?? null,
    contactId,
    profile: fillFromCrm(base, crmValues),
    contactName,
  };
}
