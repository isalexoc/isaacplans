"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@clerk/nextjs/server";
import { getIsAdmin } from "@/lib/auth/admin";
import { checkComments } from "@/lib/social-comments/run";
import { setCommentStatus, type CommentStatus } from "@/lib/social-comments/store";

const isAdmin = async () => !!(await auth()).userId && (await getIsAdmin());
const PAGE = "/[locale]/admin/comentarios";

/** "Respondido", "Ignorar" and "Volver a pendientes". */
export async function changeStatus(formData: FormData): Promise<void> {
  if (!(await isAdmin())) return;
  const id = String(formData.get("id") ?? ""), status = String(formData.get("status") ?? "");
  if (!id || !["new", "answered", "ignored"].includes(status)) return;
  await setCommentStatus(id, status as CommentStatus);
  revalidatePath(PAGE, "page");
}

/** Ask every platform right now instead of waiting for the 15-minute job. */
export async function checkNow(): Promise<void> {
  if (!(await isAdmin())) return;
  await checkComments({ fresh: true }).catch((e) => console.error("[social-comments] check now:", (e as Error).message));
  revalidatePath(PAGE, "page");
}
