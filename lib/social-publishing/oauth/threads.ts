const BASE  = "https://threads.net/oauth/authorize";
const TOKEN = "https://graph.threads.net/oauth/access_token";
const GRAPH = "https://graph.threads.net/v1.0";

/** `stats` adds views and reactions, `comments` reading and writing replies (see buildMetaAuthUrl). */
export function buildThreadsAuthUrl(state: string, stats = false, comments = false): string {
  const params = new URLSearchParams({
    client_id:     process.env.THREADS_APP_ID!,
    redirect_uri:  process.env.THREADS_OAUTH_REDIRECT_URI!,
    scope:         "threads_basic,threads_content_publish" + (stats || comments ? ",threads_manage_insights" : "") + (comments ? ",threads_read_replies,threads_manage_replies" : ""),
    response_type: "code",
    state,
  });
  return `${BASE}?${params}`;
}

export async function exchangeThreadsCode(code: string): Promise<{
  accessToken: string;
  threadsUserId: string;
  expiresAt: Date;
}> {
  const res = await fetch(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id:     process.env.THREADS_APP_ID!,
      client_secret: process.env.THREADS_APP_SECRET!,
      redirect_uri:  process.env.THREADS_OAUTH_REDIRECT_URI!,
      code,
      grant_type:    "authorization_code",
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error_message ?? data.error);

  // Exchange for long-lived token
  const llRes = await fetch(
    `${GRAPH}/access_token?${new URLSearchParams({
      grant_type:        "th_exchange_token",
      client_secret:     process.env.THREADS_APP_SECRET!,
      access_token:      data.access_token,
    })}`
  );
  const llData = await llRes.json();
  if (llData.error) throw new Error(llData.error.message ?? "Token exchange failed");

  return { accessToken: llData.access_token, threadsUserId: String(data.user_id), expiresAt: expiry(llData.expires_in) };
}

/** 60 days unless Threads says otherwise. */
const expiry = (seconds: unknown) => new Date(Date.now() + (Number(seconds) > 0 ? Number(seconds) : 60 * 86400) * 1000);

/** The access no longer works and can't be renewed: only reconnecting brings it back. */
export class ThreadsTokenDeadError extends Error {}

/** Another 60 days for a working access that is at least a day old. */
export async function refreshThreadsToken(accessToken: string): Promise<{ accessToken: string; expiresAt: Date }> {
  const res = await fetch(`https://graph.threads.net/refresh_access_token?${new URLSearchParams({ grant_type: "th_refresh_token", access_token: accessToken })}`,
    { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (data.access_token) return { accessToken: data.access_token, expiresAt: expiry(data.expires_in) };
  const message = data.error?.message ?? `HTTP ${res.status}`;
  // Retire it only when Threads itself says the session is over, never on a passing failure.
  if (data.error?.code === 190 && /invalidated|expired|revoked|not authorized|logged out/i.test(message)) throw new ThreadsTokenDeadError(message);
  throw new Error(message);
}
