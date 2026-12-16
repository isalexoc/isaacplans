import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getIsAdmin } from "@/lib/auth/admin";
import { loadInbox, type InboxFilter } from "@/lib/social-comments/store";
import { CommentsInbox } from "@/components/admin/comments-inbox";
import { changeStatus, checkNow, hideComment, publishReply, sendToCrm, suggestReply } from "./actions";

export const metadata: Metadata = {
  title: "Comentarios | Isaac Plans",
  description: "Los comentarios de Facebook, Instagram, Threads, YouTube y los anuncios, en un solo lugar.",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export const maxDuration = 120; // "Revisar ahora" asks every platform

const pick = (v: string | undefined, allowed: string[]) => (v && allowed.includes(v) ? v : undefined);

export default async function CommentsPage({ searchParams }: { searchParams: Promise<{ estado?: string; red?: string; origen?: string }> }) {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  if (!(await getIsAdmin())) redirect("/admin");

  const sp = await searchParams;
  const filter: InboxFilter = { estado: sp.estado === "todos" ? "todos" : "pendientes", red: pick(sp.red, ["facebook", "instagram", "threads", "youtube"]), origen: pick(sp.origen, ["ad", "organic"]) };
  return <CommentsInbox {...(await loadInbox(filter))} filter={filter} changeStatus={changeStatus} checkNow={checkNow} api={{ suggestReply, publishReply, hideComment, sendToCrm }} />;
}
