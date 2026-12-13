import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getIsAdmin } from "@/lib/auth/admin";
import { seriesProjection } from "@/lib/historias/projection";
import { getControl, recentLedger } from "@/lib/historias/store";
import { HistoriasView } from "@/components/admin/historias-view";
import { recordCredit, togglePause } from "./actions";

export const metadata: Metadata = {
  title: "Historias IUL | Isaac Plans",
  description: "La serie diaria: episodios, gasto, proyección de créditos y pausa.",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function HistoriasPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  if (!(await getIsAdmin())) redirect("/admin");

  const [projection, control, ledger] = await Promise.all([seriesProjection(), getControl(), recentLedger(10)]);
  return <HistoriasView projection={projection} control={control} ledger={ledger} togglePause={togglePause} recordCredit={recordCredit} />;
}
