import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/live-profile/caller";

/**
 * Who is on the call? One frame of the agent's shared screen in, the active call's number/name and
 * the matching CRM contacts out (lib/live-profile/caller.ts). The image is read and dropped — never
 * stored or logged. Admin-only (middleware).
 */
export const runtime = "nodejs";
export const maxDuration = 60;

/** ~3 MB of base64: a downscaled JPEG frame is far below this. */
const MAX_IMAGE_CHARS = 3_000_000;

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  let body: { image?: unknown; mediaType?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }
  const data = typeof body.image === "string" ? body.image.replace(/^data:image\/\w+;base64,/, "") : "";
  if (!data || data.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200))) {
    return NextResponse.json({ ok: false, error: "image required" }, { status: 400 });
  }
  const mediaType = body.mediaType === "image/png" ? "image/png" : "image/jpeg";
  try {
    const result = await identifyCaller({ data, mediaType });
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: result.error, retryable: result.retryable },
        { status: result.retryable ? 502 : 503 }
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("[live-profile] caller route:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ ok: false, error: "Could not read the call" }, { status: 500 });
  }
}
