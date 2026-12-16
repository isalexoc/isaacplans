import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getIsAdmin } from "@/lib/auth/admin";
import { seriesProjection } from "@/lib/historias/projection";
import { getControl, recentLedger } from "@/lib/historias/store";
import { loadMetrics } from "@/lib/historias/metrics";
import type { RankBy } from "@/lib/historias/ranking";
import { HistoriasView } from "@/components/admin/historias-view";
import { recordCredit, refreshMetrics, togglePause } from "./actions";

export const metadata: Metadata = {
  title: "Historias IUL | Isaac Plans",
  description: "La serie diaria: episodios, gasto, proyección de créditos y pausa.",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export const maxDuration = 120; // "Actualizar números" asks five platforms about every episode

export default async function HistoriasPage({ searchParams }: { searchParams: Promise<{ orden?: string }> }) {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  if (!(await getIsAdmin())) redirect("/admin");

  const { orden } = await searchParams;
  const rankBy: RankBy = orden === "vistas" || orden === "ritmo" ? orden : "puntos";
  const [projection, control, ledger, metrics] = await Promise.all([seriesProjection(), getControl(), recentLedger(10), loadMetrics()]);
  return <HistoriasView projection={projection} control={control} ledger={ledger} metrics={metrics} rankBy={rankBy} togglePause={togglePause} recordCredit={recordCredit} refreshMetrics={refreshMetrics} />;
}
