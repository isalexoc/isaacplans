"use server";

import { revalidatePath } from "next/cache";
import { auth, currentUser } from "@clerk/nextjs/server";
import { getIsAdmin } from "@/lib/auth/admin";
import { addLedgerEntry, setPaused } from "@/lib/historias/store";
import { collectMetrics } from "@/lib/historias/metrics";

async function adminName(): Promise<string | null> {
  const { userId } = await auth();
  if (!userId || !(await getIsAdmin())) return null;
  const u = await currentUser();
  return u?.firstName ?? u?.primaryEmailAddress?.emailAddress ?? userId;
}

/** Pause or resume the series. The engine on Isaac's PC reads this before every run (produce and publish). */
export async function togglePause(formData: FormData): Promise<void> {
  const who = await adminName();
  if (!who) return;
  await setPaused(formData.get("paused") === "true", who);
  revalidatePath("/[locale]/admin/historias", "page");
}

/** Ask every platform for the latest numbers now (the daily job does it at 6 AM New York time in winter). */
export async function refreshMetrics(): Promise<void> {
  if (!(await adminName())) return;
  await collectMetrics();
  revalidatePath("/[locale]/admin/historias", "page");
}

/** Record a balance read in the provider's console, or a top-up. */
export async function recordCredit(formData: FormData): Promise<void> {
  const who = await adminName();
  if (!who) return;
  const provider = String(formData.get("provider") ?? "");
  const kind = formData.get("kind") === "topup" ? "topup" : "balance";
  const usd = Number(String(formData.get("amount") ?? "").replace(/[$,\s]/g, ""));
  if (!["gemini", "anthropic"].includes(provider) || !Number.isFinite(usd) || usd < 0 || usd > 100000) return;
  await addLedgerEntry({ provider, kind, usd, note: String(formData.get("note") ?? "").slice(0, 200) || undefined, by: who });
  revalidatePath("/[locale]/admin/historias", "page");
}
