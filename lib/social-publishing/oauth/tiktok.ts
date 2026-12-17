import { createHash, randomBytes } from "crypto";

const BASE  = "https://www.tiktok.com/v2/auth/authorize/";
const TOKEN = "https://open.tiktokapis.com/v2/oauth/token/";

export function generatePkce(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

/**
 * Two TikTok apps. The live one publishes; reading view counts (video.list) needs an app review, so the numbers come from
 * a sandbox of the same developer app with Isaac's account as its target user (TIKTOK_STATS_*). State ids of a statistics
 * login start with STATS_STATE so the callback knows which keys finish it.
 */
export const STATS_STATE = "tks_";
function keys(stats: boolean): { key: string; secret: string } {
  const key = stats ? process.env.TIKTOK_STATS_CLIENT_KEY : process.env.TIKTOK_CLIENT_KEY, secret = stats ? process.env.TIKTOK_STATS_CLIENT_SECRET : process.env.TIKTOK_CLIENT_SECRET;
  if (!key || !secret) throw new Error(stats ? "Faltan TIKTOK_STATS_CLIENT_KEY / TIKTOK_STATS_CLIENT_SECRET" : "Faltan las claves de TikTok");
  return { key: key.trim(), secret: secret.trim() };
}

export function buildTikTokAuthUrl(state: string, codeChallenge: string, stats = false): string {
  const params = new URLSearchParams({
    client_key:             keys(stats).key,
    redirect_uri:           process.env.TIKTOK_REDIRECT_URI!,
    response_type:          "code",
    scope:                  stats ? "user.info.basic,video.list" : "user.info.basic,video.upload,video.publish",
    state,
    code_challenge:         codeChallenge,
    code_challenge_method:  "S256",
  });
  return `${BASE}?${params}`;
}

export async function exchangeTikTokCode(code: string, codeVerifier: string, stats = false): Promise<{
  accessToken: string;
  refreshToken: string;
  openId: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
}> {
  const res = await fetch(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key:    keys(stats).key,
      client_secret: keys(stats).secret,
      redirect_uri:  process.env.TIKTOK_REDIRECT_URI!,
      code,
      grant_type:    "authorization_code",
      code_verifier: codeVerifier,
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error_description ?? data.error);
  return {
    accessToken:      data.access_token,
    refreshToken:     data.refresh_token,
    openId:           data.open_id,
    accessExpiresAt:  new Date(Date.now() + data.expires_in * 1000),
    refreshExpiresAt: new Date(Date.now() + (data.refresh_expires_in ?? 31536000) * 1000),
  };
}

export async function refreshTikTokToken(refreshToken: string, stats = false): Promise<{
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
}> {
  const res = await fetch(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key:    keys(stats).key,
      client_secret: keys(stats).secret,
      refresh_token: refreshToken,
      grant_type:    "refresh_token",
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error_description ?? data.error);
  return {
    accessToken:     data.access_token,
    refreshToken:    data.refresh_token,
    accessExpiresAt: new Date(Date.now() + data.expires_in * 1000),
  };
}

export async function getTikTokDisplayName(accessToken: string, openId: string): Promise<string> {
  const res = await fetch(
    "https://open.tiktokapis.com/v2/user/info/?fields=display_name",
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await res.json();
  return data.data?.user?.display_name ?? openId;
}
