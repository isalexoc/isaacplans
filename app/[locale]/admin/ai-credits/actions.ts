"use server";

import { revalidateTag } from "next/cache";
import { auth } from "@clerk/nextjs/server";
import { getIsAdmin } from "@/lib/auth/admin";

/** Throw away the cached checks so the next render asks every provider again. */
export async function refreshCredits(): Promise<void> {
  const { userId } = await auth();
  if (!userId || !(await getIsAdmin())) return;
  revalidateTag("ai-credits");
}
