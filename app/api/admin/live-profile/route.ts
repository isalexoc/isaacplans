import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { deleteProfile, loadProfileById, profileForContact, saveProfile } from "@/lib/live-profile/store";

/**
 * Load and save the live client profile (lib/live-profile/store.ts).
 *
 *   GET ?contactId=…  this agent's profile for that CRM contact, or a new one pre-filled from the CRM
 *   GET ?id=…         a saved profile by id
 *   PUT { id, contactId, profile }   create or update; returns { id }. 409 when the contact already
 *                     has another profile of this agent's (the browser then loads that one).
 *   DELETE ?id=…      deletes one of this agent's profiles (its CRM note, if any, stays in the CRM).
 *
 * Profiles are encrypted at rest and belong to the agent who made them. Admin-only (middleware).
 */
export const runtime = "nodejs";

const ID = /^[\w-]{1,80}$/;

export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const contactId = url.searchParams.get("contactId");
  const id = url.searchParams.get("id");

  try {
    if (contactId && ID.test(contactId)) {
      return NextResponse.json({ ok: true, ...(await profileForContact(userId, contactId)) });
    }
    if (id && ID.test(id)) {
      const saved = await loadProfileById(userId, id);
      if (!saved) return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
      return NextResponse.json({
        ok: true,
        id: saved.id,
        contactId: saved.contactId,
        profile: saved.profile,
        crmSyncedAt: saved.crmSyncedAt,
      });
    }
  } catch (error) {
    console.error("[live-profile] load:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, error: "Could not load the profile" }, { status: 500 });
  }
  return NextResponse.json({ ok: false, error: "contactId or id required" }, { status: 400 });
}

export async function PUT(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: { id?: unknown; contactId?: unknown; profile?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }
  const id = typeof body.id === "string" && ID.test(body.id) ? body.id : null;
  const contactId = typeof body.contactId === "string" && ID.test(body.contactId) ? body.contactId : null;

  try {
    const result = await saveProfile(userId, { id, contactId, profile: body.profile });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, id: result.id });
  } catch (error) {
    // Message only: never the profile.
    console.error("[live-profile] save:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ ok: false, error: "Could not save the profile" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("id");
  if (!id || !ID.test(id)) return NextResponse.json({ ok: false, error: "id required" }, { status: 400 });
  try {
    const deleted = await deleteProfile(userId, id);
    return deleted
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
  } catch (error) {
    console.error("[live-profile] delete:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ ok: false, error: "Could not delete the profile" }, { status: 500 });
  }
}
