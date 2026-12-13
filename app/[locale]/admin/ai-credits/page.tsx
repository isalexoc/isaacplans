import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { unstable_cache } from "next/cache";
import type { Metadata } from "next";
import { getIsAdmin } from "@/lib/auth/admin";
import { checkAll } from "@/lib/ai-credits/providers";
import { AiCreditsView } from "@/components/admin/ai-credits-view";
import { refreshCredits } from "./actions";

export const metadata: Metadata = {
  title: "Créditos de IA | Isaac Plans",
  description: "Saldo de cada herramienta de IA y cuándo recargar.",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

// Some checks are tiny paid calls: keep the answers for 15 minutes unless "Revisar ahora" is pressed.
const getReports = unstable_cache(checkAll, ["ai-credits-v1"], { revalidate: 900, tags: ["ai-credits"] });

export default async function AiCreditsPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  if (!(await getIsAdmin())) redirect("/admin");

  return <AiCreditsView reports={await getReports()} refresh={refreshCredits} />;
}
