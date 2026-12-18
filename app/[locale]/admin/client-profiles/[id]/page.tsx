import { auth } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { getIsAdmin } from "@/lib/auth/admin";
import { loadProfileById } from "@/lib/live-profile/store";
import { agentCrmContactUrl, agentCrmGetBaseCredentials } from "@/lib/agent-crm-contacts";
import ClientProfileDetail from "@/components/live-profile/client-profile-detail";

export const metadata: Metadata = {
  title: "Perfil del cliente | Isaac Plans",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/** One saved client profile, editable (the same card as /presentations, full width). Owner-only. */
export default async function ClientProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  if (!(await getIsAdmin())) redirect("/admin");

  const { id } = await params;
  if (!/^[\w-]{1,80}$/.test(id)) notFound();
  const record = await loadProfileById(userId, id);
  if (!record) notFound();

  const creds = agentCrmGetBaseCredentials();
  const crmUrl = record.contactId && creds ? agentCrmContactUrl(creds.locationId, record.contactId) : null;

  return (
    <ClientProfileDetail
      record={{ id: record.id, contactId: record.contactId, profile: record.profile, crmSyncedAt: record.crmSyncedAt }}
      crmUrl={crmUrl}
    />
  );
}
