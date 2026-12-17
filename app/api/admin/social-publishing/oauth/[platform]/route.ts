import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import { socialOauthStates } from "@/lib/db/schema";
import { buildMetaAuthUrl } from "@/lib/social-publishing/oauth/meta";
import { buildThreadsAuthUrl } from "@/lib/social-publishing/oauth/threads";
import { buildGoogleAuthUrl } from "@/lib/social-publishing/oauth/google";
import { buildTikTokAuthUrl, generatePkce, STATS_STATE } from "@/lib/social-publishing/oauth/tiktok";
import { buildYouTubeAuthUrl } from "@/lib/social-publishing/oauth/youtube";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ platform: string }> }
) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { platform } = await params;
  const stats = req.nextUrl.searchParams.get("stats") === "1";
  const comments = req.nextUrl.searchParams.get("comments") === "1";
  const state = (platform === "tiktok" && stats ? STATS_STATE : "") + nanoid(21);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  let codeVerifier: string | null = null;
  let url: string;

  if (platform === "facebook" || platform === "instagram") {
    url = buildMetaAuthUrl(state, stats, comments);
  } else if (platform === "threads") {
    url = buildThreadsAuthUrl(state, stats, comments);
  } else if (platform === "google_business") {
    url = buildGoogleAuthUrl(state);
  } else if (platform === "tiktok") {
    const pkce = generatePkce();
    codeVerifier = pkce.codeVerifier;
    url = buildTikTokAuthUrl(state, pkce.codeChallenge, stats);
  } else if (platform === "youtube") {
    url = buildYouTubeAuthUrl(state, comments);
  } else {
    return NextResponse.json({ error: `Unknown platform: ${platform}` }, { status: 400 });
  }

  await db.insert(socialOauthStates).values({
    state,
    userId,
    // Meta has one return address for both (…/callback/facebook), and the callback rejects any other platform.
    platform: platform === "instagram" ? "facebook" : platform,
    codeVerifier,
    expiresAt,
  });

  return NextResponse.json({ url });
}
