import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getIsAdmin } from "@/lib/auth/admin";
import { listProfiles } from "@/lib/live-profile/store";
import ClientProfilesList from "@/components/live-profile/client-profiles-list";

export const metadata: Metadata = {
  title: "Perfiles de clientes | Isaac Plans",
  description: "Lo que se aprendió de cada cliente en las llamadas.",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/**
 * Every live client profile of this agent (lib/live-profile/store.ts → listProfiles), newest first.
 * Decrypted on the server for the list; only the agent who made a profile sees it.
 */
export default async function ClientProfilesPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  if (!(await getIsAdmin())) redirect("/admin");

  let profiles: Awaited<ReturnType<typeof listProfiles>> = [];
  let error: string | null = null;
  try {
    profiles = await listProfiles(userId);
  } catch (e) {
    console.error("[client-profiles] list:", e instanceof Error ? e.message : e);
    error = "No se pudo leer la lista de perfiles.";
  }
  return <ClientProfilesList profiles={profiles} error={error} />;
}
