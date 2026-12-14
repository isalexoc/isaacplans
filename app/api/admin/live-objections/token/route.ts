import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getLiveObjectionsConfig, mintRealtimeToken } from "@/lib/live-objections/config";

/**
 * Mints one ElevenLabs single-use token so the browser can open a Scribe v2 Realtime socket
 * directly, without ever seeing ELEVENLABS_API_KEY.
 *
 * Browser-direct is not a shortcut, it is the only shape that works here: Vercel serverless cannot
 * hold a long-lived inbound socket, so there is no way to proxy realtime audio through this app.
 * It is also the vendor's own documented path — their client-side streaming guide says "Never
 * expose your API key to the client" and hands you this token endpoint instead.
 *
 * The token expires after 15 minutes and is consumed on first use, so the client asks for a fresh
 * one per socket: one to arm, plus one per reconnect. On a two-hour call reconnects are normal
 * (network blips, a language switch, the vendor's own session limit), which is why the client
 * sends a fresh Clerk token as a Bearer header: the page may have sat in a background tab long
 * enough for its session cookie to go stale.
 *
 * Middleware already enforces admin on /api/admin/*; the auth() check below is defence in depth,
 * the same belt-and-braces as app/api/admin/call-study/sign/route.ts.
 */
export const runtime = "nodejs";

export async function POST() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const config = getLiveObjectionsConfig();
  if (!config.apiKey) {
    console.error("[live-objections/token] ELEVENLABS_API_KEY is not set");
    return NextResponse.json(
      { success: false, error: "Live listening is not configured on this deployment." },
      { status: 500 }
    );
  }
  if (!config.enabled) {
    return NextResponse.json(
      { success: false, error: "Live listening is switched off (LIVE_OBJECTIONS_ENABLED)." },
      { status: 403 }
    );
  }

  try {
    const token = await mintRealtimeToken(config);
    return NextResponse.json({
      success: true,
      token,
      wsUrl: config.wsUrl,
      model: config.model,
      maxSessionMinutes: config.maxSessionMinutes,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not reach ElevenLabs.";
    console.error("[live-objections/token]", message);
    return NextResponse.json({ success: false, error: message }, { status: 502 });
  }
}
