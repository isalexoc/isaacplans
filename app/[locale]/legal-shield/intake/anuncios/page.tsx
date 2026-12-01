/*
 * app/[locale]/legal-shield/intake/anuncios/page.tsx — "Gastos de anuncios": what Ysmael's Legal
 * Shield campaign on Meta has cost since Isaac started paying for it with his own card, what Ysmael
 * paid back, and what he owes. Ysmael reports payments here; Isaac confirms them.
 *
 * For the legal_shield role and the admin, like the dashboard. Under the intake path, so it is
 * private (no trackers), signed-in (middleware) and in Ysmael's Red de Apoyo chrome. Spanish only.
 */

import { redirect } from "next/navigation";
import { canOperateLine, getStaffAccess } from "@/lib/auth/access";
import { legalShieldIntakeMetadata } from "@/lib/legal-shield/intake-metadata";
import AdSpendPage from "@/components/ad-spend/ad-spend-page";

export const metadata = legalShieldIntakeMetadata("Gastos de anuncios", "Lo gastado en los anuncios de Legal Shield y lo que queda por pagar.");

export default async function LegalShieldAdSpendPage() {
  const access = await getStaffAccess();
  if (!access.userId) redirect("/es/sign-in?redirect_url=/es/legal-shield/intake/anuncios");
  if (!canOperateLine(access, "legal-shield")) redirect("/es/unauthorized");
  return <AdSpendPage account="legal-shield" />;
}
