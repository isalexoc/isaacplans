# Current Feature

## Status

Built (merged to main 2026-12-18): **Automatic linking of the client profile to the caller** (branch `feature/live-profile-autolink`, no
migration, worktree `isaacplans-autolink`). Isaac's ask (2026-12-18): when a call starts — from the CRM dialer, Kixie or
WhatsApp Business desktop — link or pre-fill «Perfil del cliente» by itself, without him doing it or the app guessing.
- **Why the screen**: no dialer tells us a call STARTED — the CRM's Call Status workflow and Kixie's webhook fire at the
  END (they feed the call summaries) and WhatsApp desktop has no hook — but all three show the other party on screen.
- **`lib/live-profile/caller-watch.ts`** (browser): engine `onShareStarted/onShareEnded` hand it the shared video; every
  15 s it grabs a frame (ImageCapture, 3 s timeout → video-element fallback for a still screen), compares a 64x36
  grayscale thumbnail, and only sends when the screen changed (or every 90 s): JPEG ≤1568 px, ~25-35 KB.
- **`lib/live-profile/caller.ts`** + `POST /api/admin/live-profile/caller`: Claude Opus 5.5 vision, low effort, strict
  JSON (in_call, app, phone, name, direction), told to report the ACTIVE call only and ignore lists/history/the agent's
  own number; CRM lookup by phone (agentCrmFindContactByPhone), else by name (≤3 suggestions). Frames never stored/logged.
- **Rules** (`LiveProfileController.onCallerSeen`): auto-link only on ONE exact phone match AND a profile that belongs to
  this call (nothing linked, no other caller seen, empty or <10 min old); a different caller while the profile belongs
  to someone → «Nueva llamada» banner with «Perfil nuevo para …» (never a silent switch or merge); a name only →
  one-click suggestions; not in the CRM → the number goes into the new `phone` field. New `phone` scalar (CRM pre-fill
  too). Pill shows the linked contact's name; «Nuevo cliente» re-checks the screen. Start dialog says a screen picture
  is read (never saved) and to keep the call window visible with Entire Screen.
- **Verified**: Claude reading 5 invented screens (CRM call panel among a contact list + the agent's own number, a
  dialer window, a WhatsApp-style call, an incoming +52 call, no call) 5/5 in 1.2-2.4 s; 10 offline rule checks
  (42 total in `pnpm test:live-profile`); real Chrome harness with a synthetic shared screen, real watcher + real Claude +
  a pretend CRM: 7/7 (no call → nothing, unchanged screens skipped, exact match → linked by itself, different caller →
  «Nueva llamada», «Perfil nuevo» → new caller, WhatsApp unknown caller while linked → «Nueva llamada»); banner
  screenshots; tsc; `pnpm build`. Merged and pushed with Isaac's OK on 2026-12-18. **Not verified**: Isaac's real CRM / Kixie / WhatsApp screens.

Built (merged to main 2026-12-18): **Client profiles in the CRM, a profiles page, and the agent's voice** (branch `feature/client-profiles-crm`,
migration `0057_live_profile_crm_note`, worktree `isaacplans-profiles`). Isaac's asks (2026-12-18): «Guardar en el CRM»
and a «Perfiles de clientes» admin page (NOT CRM custom fields: he does not want his CRM heavier), and hearing his voice so
a bare "no" after "¿usted fuma?" counts.
- **CRM note** (`lib/live-profile/crm-note.ts`, `POST /api/admin/live-profile/crm-note`): one plain-text emoji note per
  profile in the call-summary style, created the first time and updated in place (`crm_note_id`, `crm_synced_at`; a note
  deleted in the CRM is recreated). Facts only — the client's quoted words stay encrypted in the database. The card shows
  "Aún no está en el CRM" / "Hay cambios…" / "En el CRM · hace X".
- **/admin/client-profiles** (+ card on /admin): every profile of the agent, newest first, search by name/state/condition/
  medication, CRM state per row; `/admin/client-profiles/[id]` = the same card full width + «Abrir en el CRM» + «Eliminar»
  (confirm; `DELETE /api/admin/live-profile?id=`; the CRM note stays).
- **Agent's voice**: checkbox in the start dialog (localStorage, default on). The engine opens his mic with DEFAULT
  processing (shares the dialer's capture), merges client (ch 0) + agent (ch 1) into one Scribe socket with
  `num_channels=2&use_multi_channel=true` (verified: transcripts carry `channel_index`); worklet `?v=3` interleaves.
  Channel 1 commits go only to the profile controller as the question behind the next client line; short client lines
  are sent only when a recent agent line asked something. Prompt: facts must come from the client (stated, or an answer/
  confirmation); never from the agent alone. Mic refused → client only (MicOff in the dock).
- **Verified**: `pnpm test:live-profile` 32 offline (incl. note format: facts present, no quotes, plain text); `--live`
  7 scenarios / 64 checks incl. bare answers with the agent's mic; e2e two-voice harness (synthetic tab + synthetic mic →
  real two-channel Scribe → real Claude): 6/6 (No → never smoked, 68 → age, "vive en Georgia, ¿verdad?" + "Sí" → GA,
  agent's "déjeme pensarlo" fired no card); screenshots of list, detail, synced; tsc; `pnpm build`.
- **Not yet verified**: a real «Guardar en el CRM» write and update on a real contact (needs Isaac's OK to touch a
  contact); a real call with his microphone. **Done 2026-12-18 with Isaac's OK**: `pnpm db:migrate 0057` applied (list/delete/columns round trip verified in production, test row deleted), merged to main and pushed.

Built (merged to main 2026-12-18): **Live client profile** (branch `feature/live-client-profile`, migration `0056_live_client_profiles`, worked
in the `isaacplans-live-profile` worktree). Isaac's ask (2026-12-17): during IUL / final expense calls, know ahead of time
which carriers fit (state, product, age, health, immigration status) and see companies + coverage pop up. Step 1 of the
plan (Insurance Toolkits API next — he emailed them for access 2026-12-17; carrier e-app autofill after): a structured
client profile that fills itself from what the client says. Isaac approved sending the client's sentences to our server
and Claude on 2026-12-17; the disclosure line changed with it.
- **`lib/live-profile/profile.ts`** (pure, shared): the underwriting vocabulary — 31 scalar facts in 5 groups (person,
  health, immigration, coverage, work) + lists (conditions, medications, hospitalizations, products); every value has a
  source (call / agent / CRM) and, from the call, the client's words as evidence. Merge rules: the agent's value is never
  overwritten by the call; unchanged values untouched; list items matched by name; DOB sets age; CRM fills blanks only.
- **`lib/live-profile/extract.ts`** + `POST /api/admin/live-profile/extract`: Claude Opus 5.5, effort low, structured
  JSON (strict schema), `fallbacks: "default"`, cached system prompt; reports only NEW facts from the new lines, skips
  lines that need the agent's question, facts about other people, and speech that tries to give orders. Nothing logged.
- **`lib/live-profile/controller.ts`** (browser): the listener engine hands it every committed client sentence
  (`onClientSpeech`, new optional engine callback); one request in flight, sentences queued while it runs (event-driven,
  no timers on the hot path), retries transient failures, autosaves (debounced) once there is a fact or a contact.
- **Storage**: `live_client_profiles` (one encrypted string per profile, owner = Clerk user, optional CRM contact,
  unique per owner+contact); `GET/PUT /api/admin/live-profile`, `GET /api/admin/live-profile/contacts?q=` (CRM search;
  linking pre-fills name, DOB, state, city, ZIP and continues an earlier profile for that contact).
- **UI**: «Perfil del cliente» button + right-side card (pill when closed) on /presentations: grouped facts, chips for
  conditions/meds, ear/pencil/CRM source icons (hover = the client's words), one-click edit/remove, add fact, product
  toggles, «Nuevo cliente», save state + privacy line; the page pads right when it is open.
- **Verified**: `pnpm test:live-profile` 27 offline checks; `--live` 6 scenarios / 33 checks against real Claude
  (Spanish FE, IUL + immigration, ambiguous lines add nothing, coverage for the mother, English heart history, an
  injection attempt) — all pass, ~1.6 s per update, ≈$0.004 each (cache reads); end to end in headless Chrome with TTS
  speech → real Scribe → engine → controller → real Claude: 6 spoken sentences → 10/10 expected facts, 1.2–2.2 s each,
  autosaved; card screenshots (filled, linked, empty, collapsed, short viewport); tsc.
- **Done 2026-12-18 with Isaac's OK**: `pnpm db:migrate 0056` applied (encrypted round trip verified in production, test row deleted), merged to main and pushed. **Next**: Insurance Toolkits API (waiting on their reply) for eligibility + premiums, our own rules for immigration status and licensed states, then carrier e-app autofill — all reading this profile.

Built (merged to main 2026-12-14): **Live objection listening that lasts a 2-hour IUL call** (branch `feature/live-call-reliability`,
migration `0051_live_listen_sessions`, worked in the `isaacplans-live-calls` worktree because the main folder holds the
paused newsletter fix). Isaac's ask (2026-12-14): "sometimes it works, sometimes it doesn't" on /presentations live
listening; an IUL sale can run 2 hours and it must work every time whatever it costs; show it on the AI credits page.
- **Audit — why it failed** (all in the old `hooks/use-live-objection-listener.ts`): a hard-coded 60-minute stop (the
  env cap was ignored, and was also 60 in Vercel); a stop after 10 minutes of the client being quiet (normal while Isaac
  presents); reconnect gave up after 3 tries, or after ONE failed token request; no dead-socket detection (a socket can
  sit "open" for minutes after the network died); all timers on setTimeout, which Chrome throttles to ~1/min in a
  background tab — and the page IS in the background while he is on the call tab; token requests used the page's cookie,
  which can be stale after an hour in the background; the share's audio could stop delivering frames and the vendor
  closes after 15 s without a message; switching EN/ES mid-call kept transcribing the old language; an objection could
  fire only once per session; and every one of these ended silently (the dock just vanished).
- **`lib/live-objections/engine.ts`** (new, plain class; the hook is now a thin bridge): never stops on its own except
  share ended, `LIVE_OBJECTIONS_MAX_SESSION_HOURS` (default 6, min 3; the old `_MINUTES` var is ignored on purpose), an
  hour of total silence, or configuration no retry can fix. Everything else reconnects forever (0.5→10 s backoff; 30 s
  when ElevenLabs reports `quota_exceeded`, so a top-up mid-call resumes it). `keepalive_interval_ms=2000` (verified
  accepted) + 12 s liveness check; 15 s connect timeout; fresh Clerk token as Bearer on every token request; health
  checks driven by the audio frames and vendor keepalives instead of timers (worklet routed through a zero-gain node so
  Chrome always renders it; worklet emits silence when the track delivers nothing, `?v=2`); language switch reconnects
  in the new language; fast-changing values (level, diagnostics) moved out of React state into stores.
- **Matcher**: the same objection may fire again after 3 minutes (`REFIRE_MS`); 20 s of silence starts a fresh window
  (`STALE_CONTEXT_MS`) so an old objection cannot re-fire on the next "sí".
- **UI**: dock shows Connecting / Listening (5-bar meter of the client's voice) / Reconnecting (with the reason), an
  out-of-credit banner with a top-up link, a "no sound yet — you probably shared the wrong thing" hint after 45 s, and a
  red notice with «Empezar de nuevo» when it ends mid-call. Consent dialog now gives two share paths: CRM call → Chrome
  Tab + tab audio; Kixie or any other dialer → Entire Screen + system audio.
- **Health on /admin/ai-credits**: `live-objections` card = real end-to-end check (mints a token AND opens a Scribe
  socket, no audio, free; also in the daily Telegram alert), hours of listening the ElevenLabs credit covers, and the
  month's `scribe_v2_realtime` credits from `/v1/usage/character-stats?breakdown_type=model`. Below the cards: last 30
  days of sessions from `live_listen_sessions` (durations, reconnects, longest deaf stretch, why it ended; no
  transcript) via `POST /api/admin/live-objections/session` (start, every 5 min, end).
- **Verified**: tsc; engine bundled into a scratch harness in headless Chrome against the REAL ElevenLabs socket with a
  synthetic call tab (TTS clip every 20 s): card in 6.5 s; vendor close → listening again in 0.8 s; dead socket → 1.1 s;
  token server failing 4× → kept retrying, recovered; EN/ES switch → 0.3 s; same objection re-fired after 3 min; session
  report correct. Probe + missing-table path run against live accounts.
- **Trigger coverage (the other half of "sometimes")**: `pnpm check:objections --lob iul --lang es` = 7/35 everyday
  phrasings fire (EN 16/23). "Déjame pensarlo" missed because its only trigger was typed "Déjame pernsarlo"; usted forms
  were absent. `check:objections` got a `--with <json>` what-if mode; `enrich:triggers` got a `DECEMBER_2026_IUL_ES`
  block (+84 Spanish phrases on 8 IUL objections), measured 7/35 → 26/35 with no chatter false positives (held-out
  phrasings: 11/17). Written to Sanity 2026-12-14 with Isaac's OK; live re-audit 26/35. No IUL objection exists for
  already-insured, "who gave you my number", just-shopping, personal info: needs written IUL answers. Pre-existing FE/es
  false positive: "cuánto sería al mes" fires "¿Esto es gratis…?" via trigger "cuanto seria".
- **Also**: `/presentations` added to lib/private-pages.ts (the page now shows what the client says; the CRM chat bubble
  covered the dock's Stop button; no third-party scripts during calls). ElevenLabs realtime ≈ 660 credits/h on payg
  (measured twice from the usage API), `SCRIBE_REALTIME_CREDITS_PER_HOUR`.
- **Follow-up (vendor's hidden hour limit)**: the 130-minute soak showed ElevenLabs drops a realtime socket at EXACTLY
  60:00 (code 1006, no error message, undocumented). The engine now swaps make-before-break: at 55 min a standby socket
  opens and takes over on its `session_started` (old one flushes with commit:true), so the hour mark costs no audio and
  never shows "Reconnecting". Harness with the swap shortened to 20 s: 4 swaps in 100 s, state stayed Listening, 6/6
  objections carded, 0 reconnects / 0 drops / 0 s deaf. Standby failures retry every 30 s; if the live socket dies
  first, an open standby is promoted instead of reconnecting.
- **Done 2026-12-14 with Isaac's OK**: `pnpm db:migrate 0051` applied (dashboard reads the table), Sanity trigger pass
  written, merged to main and pushed. **Still needs**: a real call with Kixie to confirm Entire Screen + system audio
  carries the client; IUL answers for the four uncovered objection kinds; decision on a Claude meaning-based matcher.

In progress: **Historias IUL on Isaac's WhatsApp Status** (branch `feature/historias-whatsapp`, migration 0055 applied).
WhatsApp has no official way to post a Status, so the early Telegram message (his last look before the episode goes out)
now brings a ready caption with a copy button, "Ya lo subí" with reminders until he taps it, and "No publicar". New
episodes are planned to fit the 90 seconds of a Status.

In progress: **Comments inbox** (branch `feature/social-comments-inbox`, migration 0053 applied, worked in the
`isaacplans-credits` worktree). Isaac's ask (2026-12-16): every comment from organic posts and ads in one place on the
site, with Telegram alerts. Step 1 (this branch): read + alert + mark as answered/ignored; his own replies from the phone
mark the comment as answered. Ads are found through the Marketing API (active, or edited in the last 45 days) and labeled
with ad and campaign. Permissions granted and all five sources verified 2026-12-16 (Facebook hides commenters' names). Step 2
(branch `feature/comment-replies`, migration 0054 applied): reply from the site with a suggested answer he approves, hide
spam, send a commenter to the CRM.

In progress: **Historias IUL numbers and Top 10** (branch `feature/historias-metrics`, migration 0052 applied, worked in
the `isaacplans-credits` worktree). Isaac's ask (2026-12-15): views and relevant numbers of every post next to its link on
`/es/admin/historias`, plus a Top 10 of the series by views and popularity. Daily cron + "Actualizar números" button →
`historias_metrics` (a row per episode, platform and day, so growth shows too); ranking by popularity (views + 5/like +
10/comment + 15/save + 20/share), by views, or per day on air; totals by platform, and which topics and formats do best.
Statistics granted 2026-12-16 for Instagram, Facebook and Threads; TikTok stays publish-only (Isaac's decision: its
statistics need an app review). Threads renews itself weekly since then (`feature/threads-auto-renewal`).

In progress: **Historias IUL daily engine** (branch `feature/historias-daily`, no migration, worked in the
`isaacplans-historias` worktree, which is also where Task Scheduler runs it). Isaac's ask (2026-12-13): a new story
video every day on every connected platform, best posting time, no per-episode approval. `scripts/historias/`:
Claude writes + a second Claude call reviews a plan (bible, research digest, idea bank, history, recurring cast);
code checks speech budgets, child rules, edit beats and banned wording (`rules.ts`); Gemini Pro image portraits and
first frames; Omni 1080p scenes, each checked by Scribe alignment + Claude frame review (3 tries); audio-led edit on the
24 fps grid; music bed; spoken AI disclosure; final transcript + Claude review; captions built by code (AI note early,
licensed-agent line, IUL disclaimer, per-platform hashtags). Publishers moved from `scripts/social-post.ts` to
`lib/social-publishing/organic.ts` (`postManifest` exported). Posting times from research: Threads/Google 12:00,
others 21:00 ET. Anything that fails a check is held and Isaac gets a Telegram line; finished videos go to his
Telegram (phone copy for WhatsApp Status: there is no official API to post Status).

Built (merged to main 2026-12-13): **AI credits dashboard (`/es/admin/ai-credits`)** (branch `feature/ai-credits-dashboard`, no migration,
worked in the `isaacplans-credits` worktree). Isaac's ask (2026-12-12): one admin page showing how much credit each AI
tool has left and whether to top up, so the best tool is never swapped for a worse one because credits ran out.
- **`lib/ai-credits/providers.ts`**: ten providers. Balance APIs: ElevenLabs (`/v1/user/subscription`, characters),
  HeyGen (`/v3/users/me` wallet, also subscription/usage-based), Cloudinary (`/usage` credits), JSON2Video
  (`/v2/movies` `remaining_quota.time`, seconds). Probes (no balance API with a normal key): Gemini (402 = depleted),
  OpenAI (embedding; 429 `credit_balance_exhausted`/`insufficient_quota`/`*_spend_limit_exceeded`, optional
  `OPENAI_ADMIN_KEY` for month spend), Anthropic (Haiku, 1 token; 400 "credit balance is too low"). Manual cards with
  dashboard links: Shotstack, Trestle, EnformionGO (postpaid). Low thresholds: ElevenLabs <15%, HeyGen <$5, Cloudinary
  ≥80%, JSON2Video <5 min.
- **Page** (`components/admin/ai-credits-view.tsx`): admin-only, cards sorted worst first, "Recargar"/"Ver uso" links,
  results cached 15 min (`unstable_cache`, tag `ai-credits`), «Revisar ahora» server action clears it. Card on /admin.
- **Daily alert**: `/api/cron/ai-credits-check` (13:00 UTC) sends one Telegram line only when something is low, empty
  or failing.
- **Verified**: tsc; all ten checks against the live accounts (2026-12-12: HeyGen $4.47 and JSON2Video 28 s → "low",
  rest OK); page rendered through a temporary no-auth preview (desktop + 500 px) and the preview deleted; `pnpm build`; signed-out page 404, cron 401 without the secret.

Built (merged to main 2026-12-13): **Organic social posting from the command line (`pnpm social:post`)** (branch `feature/social-post-cli`,
no migration, worked in the `isaacplans-social` worktree because the main folder holds the paused newsletter fix).
Isaac's ask (2026-12-12): start posting organic story videos (IUL first) to every connected account, with Claude
writing the copy and doing the publishing after his approval, instead of him using the Social Media Studio UI.
- **`scripts/social-post.ts`**: one manifest per video (video + cover + per-platform copy). Dry run by default: checks
  copy limits (Threads 500, YouTube title 100 and no `<>`, Instagram 2,200 / 30 hashtags, GBP needs a photo), lists the
  account each platform posts to, tests every token (refreshes where the app would) and asks TikTok which privacy
  levels the account allows. `--publish` uploads the media to Cloudinary (`social-media/organic`) and posts:
  Facebook Reel (existing publisher), Instagram Reel, Threads video, TikTok video (privacy from `creator_info`,
  `is_aigc`, `brand_organic_toggle`), YouTube Short (own title/description/tags, `es` languages,
  `containsSyntheticMedia`), Google Business photo post with a LEARN_MORE button.
- **AI disclosure** follows each platform's own flag when `aiGenerated` is set (`is_aigc`, `containsSyntheticMedia`,
  `is_ai_generated`, `is_made_with_ai`); nothing is drawn on the video.
- **No double posts**: `<manifest>.results.json` remembers each platform's result; published ones are skipped
  unless `--force`. Every attempt is also written to `social_scheduled_posts` (`sanityPostId` = `organic:<id>`) so
  it shows in the admin calendar.
- **Verified**: tsc; dry run against the live connections (2026-12-12): YouTube, Facebook, Instagram (isalexoc) and
  Google Business OK; TikTok refresh token expired and Threads token expired 2026-11-10 → Isaac reconnects both in
  `/admin/social-publishing/connections`. After he reconnected, all six checks passed and episode 1 ("Las manos de mi papá") was published to all six on 2026-12-12 (YouTube Short public + processed, IG/FB reels, Threads, TikTok PUBLIC_TO_EVERYONE, GBP). 2026-12-13: Isaac reconnected TikTok to the right account (@isaacplans.com; the first post had gone to the account connected before) and the episode was re-posted there with `--only=tiktok --force` (PUBLISH_COMPLETE). The results file now keeps the hosted media URLs (`_media`) so a re-post reuses them instead of uploading again; the dry run names the TikTok account it will post as.

Built (merged to main `b8309d4`): **Impact enrollment: a card for the $79 fee, a bank account for the monthly payment** (branch
`feature/impact-fee-card`, no migration, no GHL change, worked in the `isaacplans-impact-card` worktree because the
main folder holds the paused newsletter fix). Isaac's ask (2026-12-05): Impact changed its enrollment rules and now
wants two payment methods from every client: a debit or credit card for the one-time $79 enrollment fee, and a bank
account for the monthly draft. The Health Coverage intake (`/health-alternative/intake`) took a bank account only.
- **New step 6, "Enrollment fee" / "Cargo de inscripción"** (`enrollmentFee`, Receipt icon): name on the card, debit
  or credit card number (Luhn-checked), expiration MM/YY (not expired), CVV (3–4), billing ZIP; all required. The
  $79 callout moved here. The engine's card keys on purpose (validators + secure page masks key off them).
- **Step 7, "Monthly payment" / "Pago mensual"** (the old `payment` step): unchanged questions (are you the one
  paying? + bank name, routing, account, type, all required); new title/description. Dropped the old line "Nothing is
  charged until your coverage is approved and you confirm" (not known to hold for the fee).
- **Card data never reaches GHL**: no `crm` target on any card field; number + CVV `sensitive` (encrypted, masked to
  the client). Isaac reads them from the client summary, like the bank numbers.
- **Secure link**: new `card` group ("Tarjeta ($79 de inscripción)"); on step 6 card + bank come ticked together (one
  link for both payment methods), on step 7 bank only.
- Card expiration placeholder now "MM/AA" in Spanish on the agent's/client's form (was hard-coded "MM/YY").
- **Verified**: tsc; `test:intake-autosave` 71 (14 new: step order, required card fields, Luhn/expired/CVV gate,
  masked number passes, no card answer in the CRM payload); `test:quote-prefill` 145; headless Chrome with the
  session API mocked through CDP (no DB/CRM): client es walks steps 1–5, is stopped on the fee step by a non-Luhn
  number, moves on with a good card, autosave sends the card keys; agent es step bar 8 steps, panel ticks; client en
  copy; the `/es/seguro/…` page asking for card + bank.

Built (merged to main `7db0aa9`): **Legal Shield ad spend: what Ysmael owes for his Meta campaign** (branch
`feature/legal-shield-ad-spend`, migration `0049_ad_spend`, worked in the `isaacplans-ls-ads` worktree because the
main folder holds the paused newsletter fix). Isaac's ask (2026-12-01): he turned the Legal Shield Meta campaign
("11-23-26 | Legal Shield | Video Call | 11 states") back on with HIS card at 11:21 AM; from then on Ysmael pays him
back. Ysmael must see at any time what was spent and what he owes, pay whenever he wants (advances too), and Isaac
approves each payment.
- **Page:** `/es/legal-shield/intake/anuncios` ("Gastos de anuncios"), for the `legal_shield` role and the admin;
  under the intake path, so it is private (no trackers), signed-in and in Ysmael's Red de Apoyo chrome.
- **Spend:** Meta Marketing API insights (read-only system-user token `META_ADS_READ_TOKEN`, `ads_read`), one row per
  campaign per day (ad-account time zone), stored in Neon. Only campaigns Isaac marks as billable count, each from
  its "cobrar desde" day (Dec 1, 2026 for the current one) and optionally until a last day. Synced when the page is
  opened (at most every 10 minutes) and daily in `queue-reconcile`; each sync re-reads the last 35 days so Meta's
  later corrections land.
- **Ledger:** balance = billable spend + confirmed adjustments − confirmed payments; below zero = credit. Ysmael
  reports a payment (amount, date, method, reference) → pending; Isaac confirms (may correct the amount) or rejects
  with a reason; Ysmael can cancel his own pending one. Isaac can also record a payment received, add an adjustment
  (charge or credit, e.g. Meta tax), and void a confirmed entry with a reason. Nothing is ever deleted.
- **Notices:** a reported payment → Telegram to Isaac (email to the site inbox if Telegram can't send); confirm,
  reject, a payment or adjustment Isaac adds, a void → email to Ysmael with the new balance.
- **Statements:** monthly (opening, spend, adjustments, payments, closing), each month's line items with a running
  balance, printable.
- **Built:** `lib/ad-spend/` (core.ts pure money/days/ledger/sync window/validation/Meta parsing; accounts; meta.ts
  read-only Graph client; store; sync; view; notice-text + notify; route-guard; api-client),
  `app/api/ad-spend/[account]/{,sync,entries,entries/[id],campaigns,campaigns/[id]}`, `components/ad-spend/`, page
  `/legal-shield/intake/anuncios`, the balance card on Ysmael's dashboard (`IntakeDashboard topSlot`), cards on
  `/es/admin` (both sections), the daily block in queue-reconcile, `pnpm test:ad-spend`, `pnpm ad-spend:check`.
- **Independent review** (no high findings; authorization, ledger sums, double-confirm and the Meta calls held).
  Fixed all 8: a long Meta outage is now read from the day after the last read (never skipped); "100,50" is a
  decimal comma (was $10,050); a running sync can't undo a moved first day (conditional progress update) and a
  never-read campaign syncs at once; the JSON-only check compares the exact media type; the statement runs to an
  entry dated tomorrow; Telegram's "si lo confirma" is for that payment alone; a void keeps the confirmation's record
  (own voided_by/at/note columns); a finished sync reloads the month on screen.
- **Verified:** tsc; `test:ad-spend` 99, `test:staff-access` 153, `test:lead-guard` 153, `test:crankwheel` 53; the SQL
  of the conditional confirm, the batched upsert and the window cleanup (Drizzle `toSQL`, nothing executed); headless
  Chrome on the page with the API mocked from real-ledger fixtures (two months): as Ysmael (16: auto-sync when stale,
  balance/stats/pending, statement, December's confirmed/voided/rejected/adjustment lines, report a payment with the
  exact JSON, cancel his own, no Isaac controls), as Isaac (19: confirm with a corrected amount, reject needs a reason,
  adjustment, void with reason, Meta campaign picker, forced refresh) and at 390 px (16).
- **Live (2026-12-01):** `0049_ad_spend` applied to Neon (4 tables, indexes, void columns, verified read-only). Isaac
  made the system-user token (`ads_read`, Employee, View performance on the ad account; the app needed a role on the
  system user first) → `META_ADS_READ_TOKEN` in Vercel + .env. `pnpm ad-spend:check`: Graph v24.0 works; ad account
  act_1138561251673280, America/New_York, USD; Legal Shield campaign `120250979562680232` (ACTIVE) spent $2.71 on
  Dec 1. Left: merge/deploy, then add that campaign on the page with cobrar desde 2026-12-01.

Built: **Ysmael's client list on the Legal Shield dashboard** (branch `feature/legal-shield-contact-list`, no
migration). Ysmael's ask (2026-11-25): a list of the contacts that already came in through Legal Shield, 20 a page,
to start a registro from any without searching.
- "Sus clientes" card under "Buscar o agregar": every GHL contact with one of the line's tags
  (`legal_shield`, `legal_shield_guide_funnel`, `legal_shield_intake`), newest first, name · phone · email · date it
  came in; "Iniciar registro" (the search's start-from-contact) or "Abrir registro" + status when the caller already
  has one; Anterior / Siguiente, "Página N de M"; Ocultar remembered.
- `GET /api/intake/<lob>?contactList=1&page=N` (line operators only): always the line's own tags, admin included,
  never the whole CRM; no tags returned. GHL `POST /contacts/search` with an OR group of `tags contains`,
  `sort dateAdded desc`, `total` (syntax checked read-only against Isaac's location: 59 contacts, 20/20/19, no
  repeats). `latestSessionsByCrmContact` marks existing registros (owner-scoped; admin oversight sees all).
- Verified: tsc; `test:staff-access` 153 (9 new); the real list function against GHL, read-only (counts only); the
  dashboard in headless Chrome with the API mocked (59 made-up clients): 20/20/19, pages 1→2→3→2, Abrir vs Iniciar,
  Iniciar posts that contact and opens the new form, Ocultar remembered; no console errors.

In progress: **Self-serve Legal Shield presentation** (branch `feature/legal-shield-self-serve`, no migration).
Isaac's ask (2026-11-24): one general link Ysmael sends anyone by WhatsApp, where the client walks the Plan
Preferencial + IDShield presentation alone and starts their own application, like `/impacto` for Impact.
- **Link:** `/es/legal-shield/plan` (Spanish only), Red de Apoyo header/footer, its own WhatsApp preview, noindex;
  public (not a client-data page).
- **Screens:** the deck's content (`components/legal-shield-presentation/copy.ts`, photos, icons) as a normal
  responsive page, one screen at a time (the `/impacto` shell: big Next, progress, Back, swipe, arrow keys, step in
  the URL hash, Ysmael's WhatsApp always in reach), navy and gold.
- **Price:** the bundle only (Preferencial + IDShield Familiar 3B), never a choice to drop IDShield; only
  Mensual / Anual, carried into the new application.
- **End:** "Llenar mi solicitud" → `/api/intake/legal-shield/start` creates (or resumes) the application, owned by
  Ysmael (`LEGAL_SHIELD_DEFAULT_OWNER_USER_ID`, required: never falls back to Isaac's default owner), the package
  fixed by `initialData`; the CRM contact appears on the first save with an email or phone (scoped tags). Ysmael
  gets the existing "completó su solicitud" email.
- **Built:** `app/[locale]/legal-shield/plan/page.tsx`, `components/legal-shield-presentation/guide.tsx` (shell),
  `guide-steps.tsx` (9 screens), `guide-price.tsx` (bundle + Mensual/Anual), `LS_GUIDE` copy, `og-plan.jpg`. Engine
  options (no effect on other lines): `ownerEnvRequired`, `selfStartPresets` (whitelisted `?lsBilling=`; the package
  can't be preset), `selfStartFallbackPath`; the start route honors `fixedLocale`; a scoped line's self-start never
  makes the CRM contact early (its exact-match rules and tags run on the first save). Chrome: `isRedDeApoyoPath`.
- **Verified:** tsc; `test:staff-access` 144 (21 new: public/not private, chrome, owner required, presets, bundle-only
  price, button href), autosave 60, quote-prefill 145, lead-guard 153; headless Chrome at 390×844 and 1280×800 on the
  dev server: 9 screens in order, Mensual $74.90 → Anual $850.86 with savings, no control to drop IDShield, step in
  the hash, phone Back, the button's href carries `lsBilling=anual`, a start without the owner env returns to
  `#9` with the message and creates nothing, Ysmael's header, OG `Red de Apoyo Latino USA` + `og-plan.jpg`, noindex,
  `/en/…` 308 → `/es/…`, no chat bubble, no console errors. Not run locally: a real start (it writes to Neon).
- **Isaac:** `LEGAL_SHIELD_DEFAULT_OWNER_USER_ID` = Ysmael's Clerk id in Vercel, then one real test from a phone.

Built, pending Isaac's setup: **Legal Shield intake + sales deck for Ysmael** (branch `feature/legal-shield-intake`; migration
`0048_crankwheel_presenter` in chunk C). Isaac's ask (2026-11-24): his dad **Ysmael Orraiz** (LegalShield Independent
Associate, WhatsApp (540) 376-1831) gets the Impact flow — dashboard → client form → CrankWheel → 9:16 deck →
"Confirmar mis datos" → form — for LegalShield, in Spanish, under `/es/legal-shield/intake`.
- **Isaac's decisions:** new Clerk role `legal_shield` (only the LS area; `/es/admin` shows him only an LS section);
  Isaac (admin) can open all of Ysmael's LS clients; SSN last 4 only; card + CVV kept encrypted (Isaac accepted the
  PCI caveat); Ysmael's own CrankWheel account, never Isaac's presenter; links via his own WhatsApp, no new GHL custom
  fields or workflows; Spanish only; "Orraiz" without accent.
- **One offer:** Plan Legal Preferencial $39.95 + IDShield Familiar 3B $34.95 = $74.90/mes; annual $431.46 + $419.40 =
  $850.86/año (saves $47.94; IDShield has no annual discount). Never Básico/Premium.
- **Deck:** the 6 slides of `Plan_Preferencial_IDShield.pdf` verbatim + a price slide (huge total, small breakdown,
  Mensual/Anual switch) + "3 pasos" → form. A hidden control drops IDShield on a budget objection (switch in Ysmael's
  unshared form tab + Shift+I in the deck).
- **Chunks:** A1 engine generalization (no behavior change) · A2 LS line + role + CRM scoping · B deck · C CrankWheel
  per account · D owner email + docs. Plan of record:
  `C:\Users\isale\.claude\plans\presentaci-n-impact-para-intak-enchanted-mitten-of-1f565ec0-1a39-42c0-b333-60ecad4e3a80.md`.
- **Done:** A1 (`3a5b63a`), A2 (`e0d9c71`), B (`3db3250`, the deck), C (`3fe2725`, CrankWheel per account), D (owner
  email + docs). Code complete; waiting on Isaac's setup (`LEGAL_SHIELD_INTAKE_SETUP.md`) and the preview test.
- **D, owner email + docs:** a client who submits the form on their own, or sends the private link, triggers an email
  to the session owner's Clerk address (`notifyOwnerByEmail`, in `after()`, via the site SMTP): "Ana Prueba completó su
  solicitud" / "… le envió sus datos privados" + a link to `/view`; never an answer, the name is escaped and kept to
  one line. Not sent when the agent submits (e.g. from the deck). Completed rows on every line's dashboard get a green
  tint. `LEGAL_SHIELD_INTAKE_SETUP.md` (Isaac's setup: Clerk invitation with the role, CrankWheel, migration 0048,
  CRM footprint, data rules, troubleshooting) and the CLAUDE.md env + doc lines.
  Verified: tsc; `test:staff-access` 119 (10 new: notice content, escaping, header safety, client-only trigger); the
  notice HTML rendered locally (nothing sent). Not seen in a browser: the dashboard tint (Clerk-gated page).
- **C, CrankWheel on Ysmael's own account:** `CRANKWHEEL_PRESENTERS` (JSON `[{userId, email, writeKey, readKey?}]`)
  gives an agent their own account; the admin without an entry keeps Isaac's env keys; a scoped agent without one
  gets "CrankWheel todavía no está configurado para su cuenta", never Isaac's account. `config` is required on every
  `client.ts` call (no fallback). Migration `0048_crankwheel_presenter` adds `crankwheel_meetings.presenter_email`
  (null = Isaac's): revoke and the usage read behind the CRM note use the row's account (a row whose account left
  the env is skipped), and "superseded" bookkeeping stays inside one account. Routes: any staff role, owner-scoped;
  Ysmael may only mint/restore from an engine session he can operate (`engineLob` + `engineToken`: contact, name and
  phone come from the session, never the body); the IUL token, bare-contact and list reads, and CRM "send" stay
  admin-only. The LS bar anchors to its session; Impact keeps its CRM-contact anchor. LS meetings on, viewer in
  Spanish, links by WhatsApp.
  Verified: tsc; `test:crankwheel` 53 (24 new: per-account configs, superseding scope, static no-fallback checks);
  headless Chrome on the real LS form (intake + CrankWheel APIs mocked): restores and mints with only the engine
  session, the no-account message, a live link with WhatsApp/Compartir and no CRM send.
  **Isaac, before merging:** `pnpm db:migrate 0048` (the merged code selects the new column), Ysmael's CrankWheel
  account + extension signed in as him, `CRANKWHEEL_PRESENTERS` in Vercel with his Clerk user id. Then the preview
  test: a link as Isaac and one as Ysmael both stay live, each client lands on the right screen.
- **B, the deck** (`components/legal-shield-presentation/`, page `…/[token]/presentation`): cover + 8 on the shared
  9:16 shell (Montserrat, navy/gold), the PDF's 6 slides rebuilt as live text, then the price slide (photo with the
  whole family, huge total, small breakdown, Mensual/Anual) and "3 pasos" → "Confirmar mis datos". The package and the
  billing are the intake's own answers: a switch on the deck, Ysmael's unshared-tab switch or Shift+I saves them, and
  the other tab follows over the `intake-saved` broadcast. Ysmael's photo is the portrait from Isaac's PDFs (Isaac,
  2026-11-24: that one is him; the `/legal-shield` funnel's Cloudinary headshot looks like a different man). Paso 2
  no longer promises "72 horas" (no source). Also fixed: the presentation card's button stretched across the card
  (`w-full` outranked `w-auto`), on Impact's form too.
  Verified: tsc; `test:staff-access` 109, `test:intake-autosave` 60, `test:quote-prefill` 145, `test:lead-guard` 153;
  every slide side by side with the PDF; two headless-Chrome tabs (the real form page + the deck under the LS header,
  intake API mocked, no DB writes), 16 checks: the agent's switch → deck $39.95, the deck's Anual → saved and the form
  shows Pago anual, Shift+I → $850.86 and the form's switch back on, no control drawn on the deck, the deck frame fills
  the window under the slim header, "Confirmar mis datos" → the form without the package control; no console errors.
  Not verifiable locally: the real page's Clerk + Neon gate (same checks as the summary page) and a CrankWheel share.
- **Done first:** `fix/newsletter-admin-gate` (merged `14d185a`): `/api/newsletter/send-post` and `subscriber-counts`
  only checked sign-in, so any signed-up visitor could send a newsletter to every subscriber.

Done (merged `9e240fb`, live 2026-11-24 13:00 UTC; migration `0047_lead_guard` applied): **Lead Guard — stop bot
leads without slowing real clients**. Isaac's ask (2026-11-24): 20–60 spam leads a day were landing in the CRM from the
website. Audit (read-only CRM export, 3,219 contacts): 83 bot contacts since 2026-11-21 13:55 UTC, all from the general
contact form (Faker names, real strangers' emails, random phones, both consents ticked), posted WITHOUT JavaScript
straight to React's server-rendered form; every one got the contact workflow (115 quote emails, ~105 texts, 12
delivered to strangers, 83 opportunities). Only 1 real contact-form lead existed before the attack.
- **Built:** `lib/lead-guard/` judges every website lead before the CRM: allow (normal flow + `web_verified` tag),
  hold (kept out of the CRM, encrypted in Neon, Telegram line, one-click release at `/es/admin/lead-holds`), block
  (bot certainty only: a no-JS server-action post, several lead types at once, a JSON post with no token and no
  Origin). The 10 `useActionState` lead forms are client-wrapped (no no-JS post; crash-proof), form token on
  `<body data-lgt>` (+ `/api/form-session` for old tabs), honeypot, phone validity (libphonenumber-js max) with a
  "double-check" prompt once, rate limits that never wait on Neon, create-contact moved in-process
  (`lib/create-contact/core.ts`, also called by lead magnets, referral partners and Release), stand-in contact ids for
  the 5 step-2 routes, CRM-quarantine fallback, names/email on existing contacts only fill blanks. A 4-lens design
  review reshaped v1 (blocks narrowed to bot certainties, HTTP self-hop dropped, key ring, 0046 → 0047 collision).
  Also: create-contact stops logging/returning PII and caps bodies at 64 KB, referral attribution only from our
  server, guide emails only to the address on file, newsletter resend/hourly limits, daily "N held" Telegram digest.
- **Verified:** tsc; `pnpm test:lead-guard` (153 offline checks; a 3-lens code review found 12 defects, all fixed — incl. Release buttons that rejected every hold id); sandboxed dev server (dummy CRM/Telegram/Meta
  credentials): the contact page renders no `$ACTION_` fields and carries the body token; the bot's exact no-JS post
  is blocked before any CRM call; a real Chrome submit is allowed (token 9 s old) and runs create-contact in-process
  tagged `web_verified`; an invalid phone asks once, then holds with the normal thank-you screen; direct JSON posts
  are blocked (script, two blobs), held (no token from a browser, server-only blob) or allowed (valid token); step-2
  routes accept stand-in ids. Not verified: the admin page (needs Isaac's signed-in browser) and a real Release.
- **Live checks (production):** the contact page serves no `$ACTION_` fields and carries the body token; a scripted
  no-token, no-Origin post to `/api/create-contact` got a fake success and created nothing; 0 new bot contacts after
  the deploy. At Isaac's request all 92 bot contacts and their 92 opportunities were deleted (~12:50 UTC; GHL can
  restore deleted contacts for 60 days).
- **Still on Isaac (GHL UI):** turn OFF external-tracking form capture on lead-form pages (required); Number
  Intelligence on; workflow time window; optional `web_verified` gate on the contact workflow only. Later, only if a
  JavaScript bot appears: BotID / Trestle (see LEAD_GUARD_SETUP.md). Not yet exercised live: the admin page and a
  real Release (need Isaac's signed-in browser and a held lead).

In progress: **The Impact quote fills the application + quote image for anyone on /impact** (branch
`feature/impact-quote-to-application`, no migration). Isaac's ask (2026-11-22): whatever was quoted on the deck's
slide 10 or on `/impact` (how many people, the oldest person's birth date, the plan) must already be in the
application, and on `/impact` he wants to type a friend's name and download the quote image.
- **1a, lost answers between tabs (root cause, `e37b605`):** autosave sent the whole form and the server replaced
  it (last write wins), so a hidden, stale tab erased answers typed in the presenting tab. Now the form sends only
  the keys it changed to `POST /api/intake/[lob]/[token]/patch`, merged in one SQL statement. The legacy `PATCH`
  only merges. Submit flushes first and completion no longer writes a stale copy. The files route stopped
  returning decrypted values to clients.
- **1b, the quote fills the application (`8ab22b0`):** 1 person fills the applicant DOB, "no" dependents and
  Individual. 2 or more set "yes" and ask "Is this your date of birth?" (No puts the date in "Who else to cover").
  Blanks only, once per quote. The DOB travels only in the same tab's sessionStorage, never localStorage.
- **2, quote image for anyone on /impact (admin):** a name box under the plan cards, then
  `POST /api/admin/impact-quote-image` (re-priced server-side), then preview, Download and Share. Once the box opens,
  Meta Pixel stays off until reload and GA until the path changes. Names are Latin script only, so next/og never
  sends them to Google Fonts.
- Verified so far: tsc and build pass; 55 + 145 offline checks pass. Dev server: an opened form sends no save;
  typing sends only the changed keys; a concurrent patch plus a stale legacy save keeps both values. `/impact` →
  Apply pre-fills both households correctly, with no DOB in localStorage. The deck path needs Isaac's signed-in
  browser.
- **Next, planned:** the free agent platform for other IBOs (plan Part 3; Phase 1 gated off until ACN replies in
  writing). Plan file: `~/.claude/plans/continue-cuddly-bear-of-b89df904-2868-44d3-85cd-50c375955b77.md`.

Done (merged `a290e72`): **Impact deck quotes on the slide + shareable quote image** (branch `feature/impact-deck-quote-image`, no
migration).
- **Bug:** the CrankWheel deck's quote slide only priced the household the intake already described when the deck
  opened; Isaac opens it right after finding the client, before any birth date is on the form, so it sat on "Your
  quote is almost ready" with no way to quote from the shared screen. Now the slide asks the same two questions as
  `/impact` (how many people, the oldest's birth date), pre-filled from the intake when it has them, and quotes in
  place; the highlighted plan (Esencial by default) goes to the agent's open form. `/impact` is unchanged.
- **Quote image:** "Create image" on the agent's "Impact quote" panel renders a vertical 1080×1920 PNG (next/og, like
  the IUL credentials card): the applicant's and every covered member's names, the plan and its monthly price,
  the benefits as icons, provider fees, the $79 fee, the start date, Isaac's contact, Impact's logo and the
  not-insurance line. Download, or share straight to WhatsApp where the device allows it.
- Verified: `tsc` and `pnpm build` pass; the image rendered in ES and EN (Poppins; "★" dropped because the font
  lacks it, and SVG fragments unwrapped for Satori); headless Chrome (APIs mocked): a quote-less deck pre-fills
  "2 personas" and 5/5/1987 from the intake, "Ver mis precios" shows the plans, sends Esencial to the form and the
  quote to the panel; the panel asks for `quote-image?tier=plus&monthly=364&lang=es` from the form's plan and offers
  Download and Share.

In progress: **AI Setter — Fase 1: la IA responde y agenda** (branch `feature/ai-setter`, migration `0045`).
Leads come in from many sources (web forms, ads, Senior Life, Telegram, referrals) and Isaac can't answer them all when
they arrive; until now nothing in the app even received inbound SMS/WhatsApp. The AI Setter (Claude Opus 5.5) answers
`ai_setter`-tagged leads in English or Spanish over the CRM's SMS/WhatsApp with one goal: a call with Isaac, booked into
the GHL calendar of the lead's product and language (so GHL's own confirmations and reminders fire), or "call now" when
he's free (Telegram card [Estoy llamando] [No puedo]; two times instead if he doesn't tap within 3 minutes). It never
gives prices, product details or advice.
- **Built in the app, not GHL's Conversation AI:** that one takes one calendar per bot, doesn't pause when Isaac replies
  from his phone, can't read call outcomes and has no per-state rules. GHL stays the channel and the record: every text
  goes out through `POST /conversations/messages`, every booking is `POST /calendars/events/appointments`.
- **How:** GHL "Customer Replied" workflow → Custom Webhook (Bearer) → `/api/webhooks/agent-crm/ai-setter` arms one turn
  per contact (20 s debounce) → QStash → `/api/queue/ai-setter`. Code rules run first (opt-out tiers, HELP, START,
  suppression by phone, tags, DND, clients, Isaac took over, reply windows incl. PA, WhatsApp 24 h, license, Medicare,
  caps, budget); then Claude ends the turn with ONE action (template, free-text draft, book / reschedule / cancel, call
  now, hand off, opt out, nothing). A send is its own job that re-checks everything right before posting (two-phase).
  The AI disclosure, brand and STOP line are added by code, never by the model.
- **Code:** `lib/ai-setter/` (pure core, GHL and Claude adapters, server-only store / settings / notify / process), the
  webhook and queue routes, the admin API and panel `/admin/ai-setter` (Bandeja, Leads, Ajustes), Telegram
  `callback_query` buttons, a reconcile block, one `create-contact` line (tags new web leads, off by default),
  `scripts/test-ai-setter.ts` and `scripts/ai-setter-try.ts`, `@anthropic-ai/sdk` pinned. Setup, env, workflows, tests
  and the written do-not-contact policy: `AI_SETTER_SETUP.md`.
- **New callers get one text (2026-12-03, branch `feature/ai-setter-new-callers`).** GHL "AI Setter – Contacto nuevo"
  (Contact Created → webhook `contact_created`) → QStash job `new_caller` 4 min later (up to 3 looks): a brand-new
  contact whose first activity is an inbound call that was missed / under 60 s, with no follow-up yet, no texts and no
  AI message, gets one bilingual `new_caller` template (Isaac's voice; waits for his OK until automatic; reply window
  applies). Code only, no Claude. `ThreadMessage.call` now carries GHL's call length/status.
- **Review mode + enroll everyone (2026-12-03, branch `feature/ai-setter-review-and-enroll`).** Approving a template now
  means "the wording is right": every message still waits for Isaac (Telegram card with the text + [Enviar], or edit and
  send in the Bandeja) until he switches that template to **Envío automático** in Ajustes (`ai_setter_auto_templates`;
  the booking confirmations start automatic). Ajustes shows per template reviewed / sent-unchanged in 90 days, "lista
  para envío automático" at 30+ and 90%+. The AI sees Isaac's 6 latest edits (masked) as style examples each turn.
  `AI_SETTER_ENROLL_ALL=true` answers every contact, no tag needed, except any `legal_shield*` tag and the exclusion
  tags; the GHL workflows must drop their tag filter.
- **Isaac's own voice (2026-11-30, branch `feature/ai-setter-voice`).** Every template rewritten in Isaac's first person
  ("Can I give you a quick call…", "Le llamo…"); a call is always "a couple of minutes" / "un par de minutos". No upfront
  AI note by default (`AI_SETTER_DISCLOSE_AI=false`, Isaac's decision): the first message is greeting + text + STOP line.
  The AI's drafts speak as Isaac too and always wait for his approval. Kept: the AI never claims to be a person, and a
  lead who sincerely asks gets the honest `ai_question` template (new). Guard: in his voice only lies about being a
  person are flagged. Flagged to Isaac: Colorado's AI law may expect an upfront note for Colorado leads.
- **Second review round (2026-11-17), all applied:** a poke during a running turn sets `poke_pending` (new column in
  `0045`) and that turn re-arms when it finishes, so a mid-turn STOP or Isaac's reply is never lost; opt-outs are checked
  by code on every turn reason and every text channel; the ambiguous-opt-out freeze is enforced (yes → opt-out, clear no →
  go on, else frozen); DND lands on every channel even when the confirmation can't go out; compliance texts expire after
  30 min and reach only AI-managed contacts; sends use the turn's read time as the "newer" boundary, go only to the number
  the turn read, regenerate when a held text says today/tomorrow on another day or offers a time under an hour away, and
  give up after 2 h of error holds; one decision path after a guard retry (bookings confirmed); rejections count only when
  the lead declines times; license follows the address or what the lead said, never the area code; shadow mode and the
  CLI make no CRM writes; Telegram cards and buttons only for `TELEGRAM_ADMIN_CHAT_ID`; Claude cost priced per attempt
  in `usage.iterations`. Offline suite: 379 checks, 0 failing.
- **The website form never replaces an existing lead's phone (Isaac, 2026-11-17).** `create-contact`'s duplicate merge
  matched by email and overwrote the phone, so anyone who knew a lead's email could repoint the lead's calls, CRM texts
  and AI replies. Now it only fills a blank phone (`agentCrmMergePhoneDecision`); a different number goes into a contact
  note ("Teléfono distinto en un formulario") for Isaac to change by hand; never GHL's additional-phones list (Isaac's
  2026-10-16 rule: extra phones join duplicate matching). Branch `fix/form-keeps-existing-phone`.

**Isaac's decisions (2026-11-17):**
- **Claude Opus 5.5** (`claude-opus-5-5`), in its own Anthropic workspace with a monthly spend limit. The rest of the
  app stays on OpenAI.
- **Approval first, with once-approved templates sending on their own.** Isaac approves each fixed template once (offer
  times, confirm, "let me see if Isaac is free", …); the approval is a hash of its EN / ES-usted / ES-tú wording, so an
  edited template needs approving again. Approved templates go out at once; only the AI's free text waits for his OK,
  in Telegram or the panel. A reply type turns automatic when its numbers justify it (30+ reviewed, 90%+ unedited), in
  Phase 2.
- **WhatsApp: SMS + a wa.me link + a manual one-tap outbox (Phase 2), never WhatsApp Web automation** (WhatsApp Business
  Terms §5; Meta doesn't deliver marketing templates to US numbers). A lead who writes on WhatsApp is answered there,
  inside the 24-hour window.
- **Call hours (ET, editable in Ajustes):** Mon/Wed/Thu 9:00a–2:00p and 9:30p–12:00a; Tue/Sun 9:00a–12:00a; Fri/Sat
  9:00a–1:00p and 10:30p–12:00a. Leads are offered 9a–9p their time, or the hour they ask for when it fits. Outside
  these hours Isaac doesn't call, but he still reviews and approves.
- **Usted by default** in Spanish; tú only once the lead uses it, remembered per lead.

**Phases:**
- **Phase 0, prep:** Isaac's accounts and settings plus two read-only checks (`--calendars`, `--sources`, which freeze
  the human/automation classifier). Required before Phase 1 goes live.
- **Phase 1, answers and books (this branch):** replies only to leads who write in; the existing GHL workflows still
  send the first text. Shadow mode first, then approval mode.
- **Phase 2, first touch and follow-up:** proactive first text and cadence once recorded consent, a hardened form (bot
  check, Trestle), per-state rules and one texting owner per lead are in place; WhatsApp link + outbox; autopilot.
- **Phase 3, more reach:** reactivating old leads (after a legal review), FB / IG / chat / email, and recovering missed
  appointments.

**Pending from Isaac (Phase 0)**, with every command in `AI_SETTER_SETUP.md`:
1. Anthropic: own workspace + monthly spend limit; a production key (`ANTHROPIC_API_KEY` in Vercel) and a separate
   development key.
2. GHL: a new Private Integration only for the AI (`AI_SETTER_GHL_PI`) with `conversations.readonly`,
   `conversations/message.readonly`, `conversations/message.write`, `contacts.readonly`, `contacts.write`,
   `calendars.readonly`, `calendars/events.readonly`, `calendars/events.write`, `users.readonly`. `AGENT_CRM_PI` is not
   widened.
3. Telegram: a BotFather bot (`TELEGRAM_BOT_TOKEN`), `/start` from his account, `pnpm telegram:webhook --set` after the
   deploy.
4. `pnpm ai-setter:try --calendars`, plus by hand: notice ≤ 1 h, a 7-day range, open hours ≥ his schedule, Google
   Calendar connected.
5. `pnpm ai-setter:try --sources <his contact>` after one message of each kind (manual web + mobile, workflow SMS,
   calendar confirmation, API, WhatsApp from his phone, a Kixie call) → freeze `classify.ts`.
6. Inventory of the `AGENT_CRM_WORKFLOW_*` and tag workflows (Telegram and Senior Life cadences included): what each
   sends and when. A simple first text in GHL if new leads get none.
7. Booking test: `pnpm ai-setter:try --book <contactId> --yes` (his contact in `AI_SETTER_TEST_CONTACT_IDS`). Do API
   bookings fire the reminders (else add the "Appointment Status (Modified By: API)" trigger)? Keep ONE confirmation,
   the AI's or GHL's.
8. SMS/A2P: the 10DLC campaign, GHL's SMS compliance settings (does it add its own STOP line?), whether the number
   already answers HELP; GHL Conversation AI off on SMS and WhatsApp.
9. Security: confirm the public `/api/test-agent-crm` is gone (it returned the first 20 characters of `AGENT_CRM_PI`);
   AI vars Production-only in Vercel; MFA on his Clerk account.
10. Then: `pnpm db:migrate 0045`, the three GHL workflows, the env vars, template approvals in the panel, shadow →
    approval mode.
11. For Phase 2, not blocking: % of last-90-day web leads with "SMS Consent: Yes"; is the CRM's WhatsApp 540-681-3507
    in coexistence; the QStash plan (delay limit); the legal review; does Isaac sell Medicare Advantage / Part D?

Done: **Quote before the application on `/impact`** (branch `feature/impact-guide-quote-gate`, merged `6bc6e10`, no
migration).
A visitor of the self-serve guide could tap Next past "Choose your plan" without quoting and reach "Apply now".
Now a visitor must see their prices first: Next, swipe, arrow keys, the browser's Back/Forward and a `#11` link all
stop at the quote screen until it has prices, with a nudge to tap "See my prices". If Impact's price service fails,
the gate opens (the screen already points to WhatsApp) so nobody is stuck. A signed-in admin (Clerk
`role: admin`) skips it. Remembered per tab (sessionStorage), so a language switch keeps it open. The CrankWheel
deck is unchanged (the agent drives it).

Verified: `tsc` and `pnpm build` pass; headless Chrome at 390×844 (quote API mocked): a visitor stays on 10/11 after
Next, ArrowRight and a direct `#11` link, with the nudge showing; after "See my prices" Next reaches 11/11 and an
EN reload stays open; a failed quote opens the gate; the admin view (temporary harness with `canSkipQuote`) walks
from 10 to 11 without quoting.

Done: **"Your plan" on the Health Coverage form + security hardening** (branch
`feature/impact-plan-field-security`, merged `74ea792`, no migration).
- **"Your plan"** (`impactPlan`, required, first on the coverage step) + `impactMonthly` (money, beside it): four
  cards priced live for the form's household (`/api/impact/quote`), Esencial recommended; the chosen plan's price
  follows the quote (add a family member, it re-prices); the agent can type a price when there's no quote. Shown in
  both views and in the summary. A plan picked on the CrankWheel deck lands live in the agent's open form
  (BroadcastChannel `impact-plan:<token>`); the one shown on `/impact` is carried into the client's new application
  (localStorage `impact-plan:guide`), never over a plan already chosen. App-only (`ha_plan_selected` was never
  created in GHL); the agent notes' free-text "Plan selected" is gone for this line.
- **Security review** (2026-11-17): AES-256-GCM field encryption, HTTPS/HSTS, 24-char device-bound 30-day intake
  links, single-use secure links, no SSN/bank in the CRM for this line — all already in place. Fixed:
  - **No third-party scripts on any page with client data** (`lib/private-pages.ts`): every line's intake (dashboard,
    form, summary, deck), secure/document links, the ACA signing page, /admin. Meta Pixel, GA and the CRM's chat,
    tracking and form capture loaded on the forms where clients type an SSN; none fired conversions. Middleware marks
    them `x-private-page`; the Pixel page view, CRM chat/tracking and GA (opt-out flag) also stand down after a
    client-side navigation into one.
  - **Browser protections**: `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` site-wide
    (next.config); private pages also refuse other sites' frames (`X-Frame-Options: SAMEORIGIN`,
    `frame-ancestors 'self'`) and send `X-Robots-Tag: noindex`.
  - Isaac's choices: keep sensitive data encrypted (no purge), no masking change while presenting. His to do: 2FA on
    his Clerk account; mark `INTAKE_ENCRYPTION_KEY` as a Sensitive env var in Vercel.

Verified: `tsc` and `pnpm build` pass; config/sanitize/private-path checks (15 private paths, 10 public ones incl.
`/es/seguro-de-vida`, `/impacto`); headers on a form vs public pages; the form's HTML carries no Pixel, GA or CRM
script while `/impacto` keeps GA; headless Chrome (APIs mocked): the agent form receives Plus from a deck pick and
saves `plus|364.00`, a client form opens with the `/impact` pick and saves `esencial|306.00`.

Done: **Impact quote slide, member-portal slide, Urgent Care fee** (branch `feature/impact-quote-portal`, merged
`60ff5db`, no migration). Both presentations (CrankWheel deck and `/impact` guide) now run: … fees → ID card → **portal** →
**quote** → next steps (11 screens).
- **Urgent Care $75** gets its own fee tile (Impact's FAQ, 2026-11-17: office $50, specialist/outpatient $75, urgent
  care $75, ER/inpatient $150); the specialist tile no longer says "urgent care".
- **Quote ("Choose your plan")**: the four programs named Esencial / Plus / Premium / Total (PRA $10k / $7.5k /
  $5k / $2.5k, Isaac's names), the cheapest marked "★ Recommended" and biggest; "every plan includes every benefit"
  first; per-day price; PRA, 90/10 and annual max (PRA + $5,000) per plan; "+ $79 once per family".
- **Prices from Impact's own quote service** (`api.impacthealthsharing.com/api/v1/price?dateOfBirth&groupTypeId`, what
  Impact's public quote page calls; not a published partner API — Isaac chose it 2026-11-17, with typed prices as the
  fallback). `lib/impact-quote/server.ts` (6 s timeout, cached a day per input, fails soft) behind public
  `GET /api/impact/quote?dob&members`. groupTypeId 1/2/3 = 1, 2, 3+; 65+ = Impact's Senior Program, one person.
- **Deck**: the page quotes the intake's household on render (applicant + added people, oldest birth date). The
  agent's form has an "Impact quote" panel (one click to re-quote, four editable prices); it publishes to the
  presentation tab over BroadcastChannel + localStorage, so typed prices show at once on the shared screen.
- **Guide**: the quote screen asks two things (how many people, the oldest's birth date) and shows the plans; on
  failure, WhatsApp.
- **Portal slide**: a drawn phone (labelled illustration, sample member "María Ejemplo") + five features, all from
  Impact's Help Center: digital card (print/PDF), bill submission and tracking with the EOS, telehealth + Rx price
  tool, payments/AutoPay + Wellness Rewards receipts, ShareStream. PRA progress is NOT shown: Impact says it has no
  visibility into whether a PRA was paid. No Impact app exists (web portal at impact.mysharable.com).

Verified: `tsc` and `pnpm build` pass; the local route returned Impact's real prices for the screenshot household
($306/$364/$421/$479, oldest 39) and rejects a bad date; headless Chrome (quote API and intake mocked): deck fees,
portal and quote slides in ES/EN at 430×900 and 1280×800, a typed-price broadcast updating the open deck, the
guide's form → plans and portal screens at 390×844, the agent panel reading "2 personas · Mayor: 39 años" and
publishing.

Done: **Self-serve Impact presentation** (branch `feature/impact-self-serve-presentation`, merged `5df1a78`, no
migration). For
leads Isaac can't get on a call: one general link (`isaacplans.com/impact`, es `/impacto`) he shares by WhatsApp or
text, which anyone opens on a phone or computer and walks through alone, then applies.
- **Separate from the CrankWheel deck**, same words and pictures (`components/impact-presentation/copy.ts`), so an
  Impact change is made once. Not the 9:16 canvas: a normal responsive page, **one screen at a time** (Isaac's
  choice) with a big "Next" button, "3 of 9" progress, Back, swipe on phones, arrow keys, and the phone's back
  button going to the previous screen (the step lives in the URL hash).
- Self-serve wording where the deck assumed an agent: the welcome says it's a 2-minute presentation; the next
  steps start with "Fill out your application"; the last screen's button is **Apply now**, into the existing
  self-start flow (`/health-alternative/apply/start` → a new intake, the form in its new order).
- A WhatsApp button on every screen for questions. ES/EN through the header switch (keeps the screen).
- Public: slim header, no CRM chat bubble (it would sit on the Next button), Pixel/GA kept. Not indexed.
- WhatsApp share preview: `public/images/impact/presentation/og-impact.jpg` (1200×630, the welcome photo + white
  Impact logo).

Verified:
- `tsc` and `pnpm build` pass;
- headless Chrome at 390×844 (phone) and 1280×800: all 9 Spanish screens, the welcome in English; Start/Next move
  forward, the hash follows (`#9` on the last), the browser Back button returns to `#8`, a reload in the other
  language lands back on screen 8 (sessionStorage), arrow keys work;
- "Apply now" (bar and screen) links to `/es/alternativa-de-salud/aplicar/start`; WhatsApp opens wa.me with the
  question prefilled; no CRM chat bubble; `x-is-ads-landing` on `/en/impact` and `/es/impacto`, no
  `x-private-page`; noindex and the OG image in the HTML.

Previous: **Health Coverage intake reorder + secure link** (branch `feature/impact-intake-reorder-secure-link`,
merged `a1af2c4`, migration `0044` creates one new table). Isaac found asking for the SSN/ITIN on the first screen too aggressive.
- **New step order:** 1 About you (no SSN) → 2 Who else to cover → 3 Home address → 4 Coverage → 5 Your ID (now
  "Which number will you use?" + the SSN/ITIN, then the photo ID) → 6 Payment → agent notes. Field keys are
  unchanged, so saved answers and CRM fields carry over.
- **Payment is bank-only.** Impact only drafts a bank account: "How would you like to pay?" and every card
  question are gone, and bank name, routing, account number and account type are required. "Are you the one
  paying?" stays (someone else can pay).
- **Secure link, admin only, on steps 5 and 6** — the IUL secure capture, rebuilt for the shared intake engine
  (`config.secureCapture`). The agent ticks what to ask for (SSN/ITIN, ID number, bank account), copies the
  link or sends it through the CRM; the client types the numbers on their own phone at `/secure/<token>`
  (es `/seguro/<token>`), and the agent's form shows only the last four digits. One live link per intake, single
  use, valid until the intake is completed. The SSN/ITIN and ID groups need their type picked first, so the
  client page can say which number it wants. Sending reuses the CRM field `iul_secure_capture_link` (no new
  custom field) with tag `ha_secure_capture_sent` for a GHL workflow.
- **Deploy safety:** the capture state lives in a new table (`intake_secure_captures`); `intake_sessions` is not
  touched, so deploying before `pnpm db:migrate 0044` breaks only the secure link, never the intake itself.
  The 15 s post-capture grace window reads `submitted_at` from that table, and only when an agent's save would
  change a captured value (a failed lookup skips the window, never the save).
- Setup for Isaac in `IMPACT_ENROLLMENT_SETUP.md` → "Secure link": the migration, and an optional GHL workflow on
  tag `ha_secure_capture_sent` sending `{{contact.iul_secure_capture_link}}`.

Verified:
- `tsc` and `pnpm build` pass;
- a config check against the real config: step order, the SSN moved to step 5 (still `ha_ssn`), payment fields
  (bank four required, no method or card questions), capture groups, the type-first rule, server validation
  (ITIN accepted, bad checksum / short account / "Cash" rejected, an empty bank link refused), link URLs;
- headless Chrome with every API mocked (no DB writes): the agent form shows the new steps, the panel on steps 5
  and 6 with that step's items ticked, pending → received with the SSN field turning into `•••••6789`, and the
  client page at `/es/seguro/<token>` (bare header, no chat, Impact logo, "ITIN" / "Licencia de conducir" chips,
  bank name from the routing number) posting exactly the asked keys;
- `/secure` and `/seguro` get `x-private-page` + the bare header and footer.
Not verifiable locally: the real DB round trip (prod writes are blocked) and the GHL workflow.

Previous: **Impact sales presentation + CrankWheel on the Health Coverage intake** (branch
`feature/impact-presentation`, no migration). Isaac sells Impact over the phone and screen-shares with CrankWheel;
99% of clients watch on a phone, so the deck is vertical (9:16). A cloud Claude session built the deck as one
HTML file (`Impact_Presentacion.html`, 9 slides, ES/EN); this brings it into the site.
- **Agent's form** (`/health-alternative/intake/[token]`, owner view): the same CrankWheel panel as the IUL
  intake (meet now / schedule, copy or text the link, "client joined" badge), anchored to the CRM contact the
  way `/admin/meet` does, so `crankwheel_meetings` needs no new column. Beside it a **Presentation** button that
  opens the deck in a new tab; it lights up once the client joins. Opt-in per line (`impactPresentation`).
- **Deck route** `/health-alternative/intake/[token]/presentation` (es `/alternativa-de-salud/admision/[token]/presentacion`),
  admin + session owner only. The button opens it in the **client's** language (CRM `spanish` tag, else the
  session's locale, same rule as the meeting link). The header's language switch flips the deck and keeps the
  slide. Slim header (logo, phone, theme, language), no footer, no chat bubble / admin gear / trackers, since
  the tab is on the client's screen.
- **Filled from the intake**: the client's first name on the welcome slide, the chosen start date (else the
  earliest valid 1st) on the last slide, and the licensed-state count from Sanity on the agent slide. The
  HTML's agent panel (⚙) goes away.
- **"Confirm my details"** on the last slide turns the same tab into the intake form, without agent chrome
  (no breadcrumb, meeting panel or owner-only questions); "Back to the presentation" returns to the deck.
  An intake form reloads the saved answers when its tab comes back into view, so filling in one tab and then
  the other never writes stale data over newer answers.
- Agent IBO # lives in env `IMPACT_AGENT_IBO` (the repo is public, same rule as the NPN). Content is in code
  (Isaac's choice); images from the HTML go to `public/images/impact/presentation/`. The sample member card is
  fictional ("María Ejemplo").

Verified (temporary harness page + headless Chrome over CDP, intake and meeting APIs mocked, no DB writes):
- `tsc` and `pnpm build` pass;
- all 9 slides in ES and EN at a 430×900 window, and letterboxed at 1280×800;
- the slide survives a language switch (sessionStorage), the stage fits under the header, page scroll is locked;
- "Confirm my details" shows the form with no breadcrumb, meeting panel or agent-notes step (6 steps, not 7), and
  "Back to the presentation" returns to the deck;
- the agent's form shows the meeting panel and the Presentation card, idle and "client joined"; the button links to
  `…/presentation?lang=client` in a new tab;
- returning to the form's tab reloads the saved answers once;
- middleware sets `x-private-page` + `x-is-ads-landing` on the EN and ES deck URLs only, and a signed-out request
  redirects to sign-in.
Not verifiable locally: CrankWheel's "client joined" hook (needs a public https origin) and the CRM `spanish` tag
lookup behind `lang=client`. Merged `aa326c7`.

Follow-up (branch `fix/impact-welcome-photo`): the welcome slide's photo (557×380, from the HTML) was too small for a
full-bleed vertical slide. Isaac's replacement was a watermarked Dreamstime preview (not licensed, so not used); it
is now Letícia Alvares' Pexels photo 36393879 (free for commercial use), pre-cropped to 9:16 at 1080×1920 with the
faces in the top 40%. The slide's shade was retuned: light over the faces, dark under the text, dim at the top for
the logo. Checked in ES and EN at 430×900; build passes.

Previous: **Impact intake trim** (branch `fix/impact-intake-trim`, merged `9e11a1a`, no migration). Isaac checked with Impact
and doesn't need some of the questions. Removed from `/health-alternative/intake` (config only,
`lib/intake-configs/health-alternative.ts`):
- "Another phone number";
- "Do you have coverage right now?", and the carrier question it opened;
- the photo ID for added people: **only the applicant needs a valid ID**, so the spouse no longer gets the five ID
  questions;
- both uploads on the "Your ID" step (photo of the ID, current insurance card). The step is now just the
  applicant's five ID questions.

Old answers to these stay in the database and on the CRM contact, but the form and summary no longer show them.
Verified:
- `tsc` and `pnpm build` pass;
- a config check confirms the 5 questions are gone, the spouse completes without an ID, and the applicant's ID is
  still required;
- the form at 390 px shows none of them and has no console errors.

Previous: **Impact enrollments on the Health Coverage intake** (branch `feature/impact-intake-fields`, no
migration, merged `20afb93`). Isaac now uses `/health-alternative/intake` mainly to enroll clients in Impact Health Sharing, and
Impact's enrollment needs things the form didn't ask.
- **Impact logo** on the client form header and the thank-you screen (`public/images/impact/`, from Isaac's files;
  on a white chip in dark mode because the wordmark is navy).
- **Height and weight for every member**: the applicant and each added person. Height is feet + inches selects.
- **SSN or ITIN, required**: the applicant picks which one and must enter it. Added people pick SSN, ITIN or
  "doesn't have one".
- **Email and phone for every added person**, required (the applicant already had both).
- **Start date = the 1st of a month only**: a select of the next 6 months' 1sts. After the 28th, next month's 1st
  is gone, since no payment day could still fall before it.
- **Payment day, 1 to 28.** The first payment is due in the month before coverage starts. So on Nov 10 a Dec 1
  start needs a day from 10 to 28; the 3rd would mean a first payment on Dec 3 and a Jan 1 start. The form says
  this live under the question, and an impossible combination blocks submission until it is fixed.
- **$79 note** on the Payment step: one-time enrollment fee for new members, once per family, on top of the
  monthly payment, never again when family members are added later.
- **Valid photo ID** for the applicant (the Documents step, now "Your ID") and for a spouse or domestic partner
  (in their person row). Children are not asked. Fields:
  - type: driver's license, state ID, passport, permanent resident card, military ID;
  - ID number (encrypted like the SSN);
  - issuing state, asked only for a driver's license or state ID (50 states + DC + Puerto Rico);
  - issue date (not in the future);
  - expiration date (an expired ID shows "This ID has expired" right away and blocks submission).
- "Today" for these date rules is US Eastern on both browser and server, so they never disagree near midnight.

**Engine additions (generic, opt-in per config):**
- field types `height`, `monthStart` and `dateParts` (month/day/year with its own year range and a `past` or
  `notExpired` rule);
- `showIf` takes a list of conditions (all must hold);
- field hooks `liveNote` (a note under a field, recomputed live) and `isValid` (a cross-field check that runs in
  the step gate and at completion);
- section `callout`;
- config `brandLogo`. Impact's rule lives in `lib/intake-configs/impact-schedule.ts`, the calendar
helpers in `lib/intake-core/month-start.ts`.

**CRM:** no new custom fields (Isaac's rule for Impact data). The applicant's height, weight, ID type and payment
day live in the app and show on the client summary; the CRM `SSN` field may now hold an ITIN. An added person's
new answers go into the existing `ha_dependent_N` lines.

**Verified:**
- `tsc` and `pnpm build` pass. (`pnpm lint` can't run: the repo has no ESLint config. That predates this branch.)
- A scratch script ran the real config: options on Nov 10/28/29 and Dec 31; ok, late, "today counts", year rollover;
  a stale start; the completion check (payment day 3 blocks a Dec 1 start but not Jan 1); per-person required
  fields; the CRM line for an added person.
- The real form on `pnpm dev`, driven over CDP at 390 px with only the intake API mocked: EN + ES, light + dark,
  logo, height selects, SSN/ITIN, the person row, the 6 start dates, all 3 payment notes, the $79 callout, the
  thank-you screen. A client pressing Next with an impossible day stays on the step. No console errors.

- Second round (photo ID): the same script plus ID cases:
  - required for the applicant and a spouse, never for a child;
  - state only for state-issued IDs;
  - expired yesterday is blocked, expires today passes;
  - a future issue date and Feb 30 are rejected;
  - a row changed from Spouse to Son drops the ID from both the questions and the CRM line.
- The browser pass covered: the "Your ID" step, the state question appearing for a driver's license and going away
  for a passport, the expired message appearing and clearing, and the spouse row (ES, dark) with ID versus the child
  row without it.

**Isaac's answers (2026-11-10):**
- a child can use a parent's email and phone;
- 6 start dates is right;
- added people keep "doesn't have one" for SSN/ITIN, but a spouse needs a valid photo ID.

**Still to confirm:** whether Impact's form asks an issuing state even for a passport, green card or military ID.
The form asks it only for a driver's license and state ID.

Previous: **ACA application review confirmation: the CMS e-signature, sent by email** (branch
`feature/aca-application-confirmation`, migration `0043`, merged `f4279f1`).
CMS (45 CFR 155.220(j)(2)(ii)(A), in force since June 2023) requires a record that the client reviewed their
Marketplace eligibility application and confirmed it is accurate. It must be captured **after the application is
complete and before it is submitted**, again for every new application, update or plan change, and kept 10 years.
It must show the date reviewed, the client's name, that the attestations were explained, and the agent's name.
Isaac's first CMS consent (agent of record) stays in his Agent CRM workflow, untouched.
- **How:** a **Confirmación** button on `/aca/intake` (session rows and CRM search results, like Impact). The app
  emails the client through the CRM Conversations API. The client reviews a one-page bilingual form at
  `/aca/confirmation/[token]` (es `/aca/confirmacion/[token]`) and signs it, drawn or typed. The dialog shows
  Sent → Opened → Signed live, so Isaac submits only after it is signed.
- **After signing** (QStash job, daily reconcile as backstop): render the PDF (form page + signature trail page),
  archive it in Cloudinary (`authenticated`), upload it to a File Upload field (GHL lists those in the contact's
  Documents → Internal → Custom Fields; GHL has no API for the Documents "+ Add" button), add a note and the
  `aca_confirmation_signed` tag.
- **Isaac's calls (2026-11-09):** always Isaac + NPN (the NPN comes from env, never the repo); dashboard only;
  draw or type, Draw by default; note + tag + Documents, no copy emailed to the client; CMS model wording
  (Model Eligibility Application Review Form, OMB 0938-1438, EN + ES).
- **Heads-up:** from plan year 2028 (enrollments from Aug 1, 2027) CMS requires its own HHS form word for word,
  for both consent and review, and typed signatures stop counting. The form text is a versioned template so the
  HHS text drops in as a new version.

**Code:** `lib/aca-confirmation/` (form-text = the versioned wording; server; finalize; pdf; email; storage;
evidence), `components/aca-confirmation/`, `hooks/use-aca-confirmation-status.ts`, routes under
`app/api/aca-confirmation`, `app/api/admin/aca-confirmation`, `app/api/queue/aca-confirmation-finalize`, page
`app/[locale]/aca/confirmation/[token]`. `lib/agent-crm-email.ts` is the Conversations API sender, now shared with
Impact (same requests and messages). Middleware sets `x-private-page` on the signing route, and the layout drops
Meta Pixel, GA and the CRM chat/tracking there. Setup: `ACA_CONFIRMATION_SETUP.md`.

**Hardening from an independent review:**
- one pending request per contact (partial unique index; expired ones superseded);
- a finalize lease, so QStash duplicates never post twice;
- copies are always the archived bytes, and the download refuses a re-render once archived;
- the tag waits for every copy;
- the signer's IP is compared with the agent's (flag on the dialog and PDF);
- history survives a merged or deleted contact;
- non-Latin-1 names are transliterated in the PDF;
- the typed signature starts empty.

**Verified:**
- `tsc` passes, and so does `pnpm build`.
- `pnpm test:aca-confirmation` passes all its checks:
  - PDFs in EN and ES, drawn and typed, are 2 pages, including a 120-character name with the logo header;
  - all 4 CMS elements and the NPN are on page 1;
  - email escaping;
  - the evidence hash;
  - PNG validation, the sign schema and the formatters.
- The migration runner's parsing was simulated: 7 statements, and the partial index keeps its `WHERE`.
  drizzle-kit 0.20 drops `.where()`, so the SQL was hand-fixed.
- The real signing page on `pnpm start`, driven over CDP at 390 px with touch input, with only the API mocked:
  - noindex and no-referrer, no og:url, bare chrome;
  - **no** GA, Pixel or CRM scripts (a normal page has them);
  - Sign is disabled until signature + checkbox;
  - the EN/ES toggle and the typed tab work;
  - the drawn signature posts as a cropped PNG with strokes;
  - the done and expired screens work. The done screen scrolling under the header was fixed.

**Not verified, needs Isaac (no DB table yet, Clerk-gated dialog):**
- the admin dialog in a browser;
- a real send via the Conversations API;
- Cloudinary raw/authenticated upload and read-back;
- the File Upload field upload showing in Documents → Internal → Custom Fields;
- the note and tag;
- QStash delivery.

**Not done, needs Isaac:**
- `pnpm db:migrate 0043`;
- the PI scopes `conversations/message.write` + `forms.write`;
- `pnpm aca-confirmation:field`;
- env `ACA_AGENT_NPN` and `ACA_CONFIRMATION_FILE_FIELD_ID` in Vercel + `.env`;
- a test on his own contact (checklist in the setup doc).

Previous: **Fix: AI call summaries for calls dialed from the CRM** (branch `fix/ghl-call-summary-recordings`, no migration, merged `fa24d02`).
Kixie calls kept getting notes, but calls dialed from the GHL number stopped on 2026-09-21: GHL stopped
producing transcripts for them (the API answers `CONVERSATIONS_MSG_RECORDING_NOT_FOUND` for every call since,
while every earlier call has one), so the "Transcript Generated" trigger of the "AI Call Summary → Website"
workflow never fires. Recordings are still there.
- **Fix (Isaac's call: the app transcribes, not GHL):** the workflow fires on **Call Status = completed** and sends
  only `contactId`; the app finds the contact's `TYPE_CALL` that just ended (≥ 60 s, last 2 h) and queues GHL's
  recording into the Kixie job queue (`source: ghl_native`) → Whisper → same summary → note (`lib/ghl-call-jobs.ts`).
- **Bugs found on the way:** the daily backfill compared `messageType` to `"CALL"` (GHL sends `TYPE_CALL`), so it
  marked every call `skipped: not_a_call` and would have overwritten completed rows. It now only queues missed CRM
  calls, and only back to the first live one (Isaac: new calls only, no catch-up of Sept 21 → today). The long
  recording splitter never found its own chunk files, and stream-copied WAV into `.mp3`. That broke every
  recording over 24 MB, which is about 25 min of GHL WAV.
- **Isaac in GHL:** change the workflow trigger to Call Status (completed). Webhook body is just `{"contactId": "{{contact.id}}"}`.

Previous: **Impact enrollment welcome** (branch `feature/impact-enrollment`, migration `0041`).
Isaac now sells Impact Health Sharing. After enrolling a client he must send a set of instructions
by email, two SMS and WhatsApp: member ID, start date, monthly payment, payment day, the portal
login, the dental ID timing, how to set up a primary care doctor, provider fees, and what needs
pre-eligibility. Every channel must also carry the client's **member ID card**, a 2-page PDF from
the Impact portal.

**Constraint (Isaac's call):** no new CRM custom fields. Four of the values (member ID, start date,
monthly payment, payment day) exist nowhere in the CRM.

**How:** an **Impact enrollment** button on `/health-alternative/intake`, on intake rows and on CRM
search results. It is gated by `impactEnrollment: true` on the line's intake config, so ACA and FE
are untouched.

The dialog loads the contact from the CRM:
- name;
- email, which is also the portal username;
- phone;
- language: `spanish` tag → es, otherwise en. It's read-only in the dialog. This is the exact
  condition Isaac's GHL workflows branch on. His filter also checks field `GMoZ4zoXvtcSmBhCy6P9`,
  but that field no longer exists (it's not in any custom-field list), so in practice it's
  tag-only. The email (app) and the texts (workflow) therefore always match.

Isaac types the four values and picks the card PDF. pdf.js (`pdfjs-dist@4.10.38`) renders it in the
browser into one JPG, front over back, with a preview. The PDF is vector, made with IronPdf, so
there is no embedded photo to extract. Send then:
1. Uploads the PDF and the JPG to the CRM media library. A resend can reuse the stored card.
2. **Email:** the app sends it through `POST /conversations/messages` (type Email, html,
   `attachments: [pdf]`). The HTML is in `lib/impact-enrollment/email.ts`, in ES and EN. A GHL
   workflow cannot attach a different file per contact. The portal password comes from
   `IMPACT_TEMP_PASSWORD`.
3. **Texts/WhatsApp:** POSTs a flat payload with `member_card_image_url` and `member_card_url` to
   the single GHL **Inbound Webhook** workflow (`IMPACT_WELCOME_WEBHOOK_URL`). The workflow
   branches ES/EN on the `spanish` tag. The WhatsApp utility template uses only contact fields
   (first name, email), because GHL binds template variables to contact fields when the template is
   created and can't use `inboundWebhookRequest`.
4. Upserts `impact_enrollments`, one row per contact, which also keeps the card URLs. Then posts a
   plain-text note on the contact.

If the email fails, the workflow is not called, so a retry never doubles anything. Checkboxes let
the agent resend one channel only.

**Code:**
- `lib/impact-enrollment/`:
  - `format.ts`: isomorphic. Zod schema, formatting, payload.
  - `email.ts`
  - `card-render.ts`: browser, pdf.js.
  - `server.ts`
  - `api-client.ts`, `types.ts`, `ui-strings.ts`
- `app/api/admin/impact-enrollment/`: admin-gated. Multipart POST; checks the PDF and JPG by their
  first bytes.
- `components/intake/impact-enrollment-dialog.tsx`
- `scripts/impact-welcome-sample.ts`
- `IMPACT_ENROLLMENT_SETUP.md`

**Verified:**
- `tsc` passes, and so does the production build, with and without the harness.
- `format.ts` gives the expected ordinals, amounts, dates and payload.
- The email renders in ES and EN, and a client's name is HTML-escaped.
- Harness with stubbed fetch, run in dev and against `pnpm start` (production):
  - the real sample card renders in 0.27–0.55 s to a 1200×1646 JPG of 346 KB;
  - the PDF is posted byte-identical;
  - the card is required on a first send and reused on a resend;
  - the channel checkboxes work;
  - the partial-failure warning shows;
  - no console errors.

**Not verified, needs Isaac (a real send):**
- the Conversations API email itself: version header, attachment, sender;
- the `conversations/message.write` scope on `AGENT_CRM_PI`;
- GHL's SMS attachment field taking `{{inboundWebhookRequest.member_card_image_url}}`.

**Not done, needs Isaac:**
- The live table exists, but it was created from an early draft of `0041` without the card columns,
  so opening the dialog failed with "Failed to load the enrollment". `0042` adds them with
  `ADD COLUMN IF NOT EXISTS`. Isaac runs `pnpm db:migrate 0042`: Claude's prod write was blocked by
  the permission check. `apply-migrations.ts` now takes a file prefix, because a full re-run is
  unsafe (0029 updates a column 0030 drops).
- The PI scope.
- The two workflows: SMS and WhatsApp only, no Send Email step.
- Env vars in Vercel and `.env`: both webhook URLs, `IMPACT_TEMP_PASSWORD`, and optionally
  `IMPACT_EMAIL_FROM`.
- A test send to his own contact.

---

Paused (uncommitted on disk, not part of this branch's work): **The IUL script in English** (branch `feature/iul-script-english`). Isaac wrote the
IUL sales script in Spanish in Studio; every English field was a one-letter `"s"` placeholder,
and all 20 IUL objection cards were Spanish-only, so `visibleIn()` hid them in English and the
live listener had no English IUL phrases.

**Scope (Isaac's call):** the script's Spanish-only fields (Complete Script, Objection Handling)
plus all 20 IUL cards: English title, answer and live-listener triggers. The carrier chart image
with Spanish labels is reused as-is. No code path changes: it is content written into the English
twin of each field, so the page, the PDF export and the live listener pick it up on their own.

**How:** `pnpm translate:iul-script export | check | apply [--dry-run]`
(`scripts/translate-iul-script.ts`). Each Portable Text block is serialized to tagged text
(`<b> <i> <u> <hl> <good> <bad> <fill>`). The translation is checked block by block against the
Spanish: same style, same set of marks, same line breaks, same fill-in blanks, phone/NPN intact,
no Spanish punctuation left. Then it is rebuilt into blocks with fresh keys. Apply refuses to run if:
- a Studio draft exists,
- the Spanish changed since the export,
- an English field already has real content (unless `--force`).

It backs up the documents, writes in one transaction with `ifRevisionId`, and reads the result back.

**The working files are gitignored** (`scripts/data/private/`). The repo is public, and the script
carries Isaac's phone number, his NPN and his sales playbook. Only the content-free tool is committed.

**Worth knowing:** when a product has cards in the viewed language, the free-text Objection
Handling section is hidden (`presentations-dashboard.tsx`), so in English, as in Spanish, the cards
replace it. It is still translated, for parity.

**Translation:** Claude wrote it against a shared glossary (aporte → "contribution", never
"premium"; licencia nacional → National Producer Number; "God forbid", "Does that make sense?").
Two independent bilingual reviewers then went through it:
- The script review made 41 targeted fidelity, consistency and naturalness fixes.
- The card review made 3 text fixes. It also reworked the triggers against the real `scoreWindow`,
  run over about 70 ordinary-chatter sentences, because apostrophes split into tokens and short
  phrases fired on chatter.

Wherever the cards and the Objection Handling section translate the same Spanish passage, they now
match. Isaac's claims are translated faithfully and never softened.

**Written 2026-10-29:** 21 documents in one transaction, read back identical. The backup is in
`scripts/data/private/iul-script-en/backups/`.

**Verified:**
- All 114 units pass `check`.
- The Spanish fields are byte-identical in all 21 documents after the write.
- The real reading-view renderer produces identical line-break and highlight counts in both
  languages (272/272 and 108/108; Objection Handling identical on every count).
- The PDF payload in English has 83 script items and 20 cards, the same as Spanish.
- All 20 cards are visible in English.
- `pnpm check:objections --lob iul --lang en` passes 16/23 phrasings, up from 0. The 7 misses need
  cards that exist in neither language (already covered, never called, shopping around), except
  "no thank you", which was left out on purpose because it fires on polite chatter.

**Not verified, and it needs Isaac:** reading the English on `/en/presentations` signed in, both
the cards and the Complete Script.

**Claims worth a compliance look, in both languages:**
- 9–12% growth in the script vs 12–15% in Objection Handling.
- "regulated under the United States Department of Finance / the Constitution".
- "withdraw as much as you want after the first year", which ignores surrender charges.
- "I don't gain anything from how many people I qualify".

---

Done: **Phone Finder** (merged to main `fca511f` 2026-10-17, migration `0040` applied, verified
live end to end). Tick a "Find More Phones" checkbox on a GHL contact and the contact's other
phone numbers are written into Isaac's multi-line text field **Additional Possible Phones**
(`contact.additional_possible_phones_multiline`). Isaac then copies them into Kixie.

**Why.** Ad-form leads often carry a mistyped phone number, or a number that came pre-filled from
someone else's profile.

**Vendors (Isaac's choice):**
- EnformionGO Contact Enrichment finds the person's phones: name + email/address/DOB/phone in,
  top 5 phones out. Billed only on a match.
- Trestle Real Contact checks each number: is it registered to this name, is it active, is the
  subscriber a TCPA litigator.

**Rejected:**
- TruePeopleSearch has no API; only scrapers exist.
- TLO, IDI, Accurint and CLEAR need a GLBA/DPPA permissible purpose, and sales prospecting isn't
  one.

**Nothing is added to GHL's phone list.** This was Isaac's call after the review showed two problems
with extra phones:
- **Duplicate merges.** GHL counts extra phones when checking for duplicates. A spouse submitting a
  form with the household landline would be merged into this contact, and `/api/create-contact`
  overwrites the name.
- **Automation.** Deleting a contact's primary number makes GHL use the first extra phone for
  automation.

A text field has neither problem. The found numbers carry no consent, so they are for manual calls
only.

**Flow:**
1. The checkbox triggers a GHL workflow.
2. The workflow's Custom Webhook calls `/api/webhooks/agent-crm/phone-finder` (Bearer secret),
   then its "Clear field data" step unticks the box.
3. The webhook arms one run per contact (an atomic upsert) and queues it on QStash.
4. The job runs:
   - Trestle checks the number on file.
   - EnformionGO tries up to 4 name variants, which matters for Hispanic double surnames.
   - Trestle checks each new number.
   - The numbers are ranked and written into the field, one per line (it's multi-line).

The field value lists:
- **✓** numbers: Trestle says they are registered to this name.
- **•** numbers: found, but Trestle has no name for them.
- **⛔** numbers: TCPA litigators, marked DO NOT CALL.
- One line on whether the phone on file is theirs.
- The required source line ("EnformionGO + Trestle"), because Trestle's terms require tagging data
  merged into other records.

A litigator number on file also tags the contact `tcpa_litigator_risk`.

**Name handling is the part most likely to matter.** The intake engines write both surnames into
GHL's `lastName`, and ad forms put the whole name in the first-name box. A three-word name is
ambiguous: "Juan Carlos Perez" has two given names, "Maria Garcia Lopez" has two surnames. So the
search tries, in order:
1. The name as typed.
2. The paternal surname alone.
3. Without the phone, when its owner is unknown.
4. The last surname, with the rest as a middle name.

EnformionGO bills only a match, so the misses cost nothing.

**Retries never pay twice in practice:**
- A failed Trestle check degrades: the number shows without ✓.
- Only a transient GHL read or EnformionGO error retries the search. At that point at most the
  $0.035 check of the number on file has been paid.
- The field text is saved on the run row before the CRM write, so a failed write retries with no
  vendor call. The text is cleared when the run finishes; only PII-free counts are kept.

**The DB guards are single statements.** The Neon HTTP driver has no transactions, so each guard is
one statement:
- **Arm:** `ON CONFLICT (contact_id) DO UPDATE … WHERE` the previous run has finished.
- **Daily cap:** `… DO UPDATE … WHERE runs < limit`.
- **Claim:** a conditional `UPDATE … RETURNING`. `attempt_count` is the fencing token for every
  later write.

The rendered SQL was checked with `toSQL()`.

**What the webhook does:**
- No GHL call. It authenticates, arms the run, queues it, and answers.
- A timing-safe compare of SHA-256 digests, header only.
- With QStash off, or signing keys missing, the run goes inline.

**Same-input cooldown (24 h):**
- It hashes only the search inputs, never extra phones, tags or fields.
- It applies only to searches that actually ran.

**The output write is a single-field PUT** (the pattern `lib/intake-core/server.ts` and
`lib/crankwheel/crm.ts` already use), never the whole customFields array, and the server never
writes the trigger box.

**Provisioned:** `pnpm phone-finder:fields` created **Find More Phones** (CHECKBOX, option
"Search", id `Iarh5XQk5wCCRjfYKn9r`). It sits in the folder of Isaac's **Additional Possible
Phones** (LARGE_TEXT, `contact.additional_possible_phones_multiline`, id `AgQ9ETAfJCGtq6770XXE`).
The script resolves the field by key because a deleted single-line field had the same name. A
re-run is a no-op.

**Files:**
- `lib/phone-finder/`
  - `inputs`, `classify`, `format`, `webhook`: pure.
  - `trestle`, `enformion`, `ghl`, `http`: I/O, with timeouts, and they never log URLs or bodies.
  - `pipeline`: DB-free.
  - `store`, `process`, `config`, `log`, `ghl-field-ids`.
- Routes:
  - `app/api/webhooks/agent-crm/phone-finder`
  - `app/api/queue/phone-finder`
- The reconcile block, last in `app/api/cron/queue-reconcile`.
- Scripts:
  - `scripts/create-phone-finder-fields.ts`
  - `scripts/phone-finder-try.ts` (dry run, never writes)
  - `scripts/test-phone-finder.ts`
- `PHONE_FINDER_SETUP.md`
- Migration `0040_cuddly_maverick.sql`, two tables, all `IF NOT EXISTS`.

**Verified:**
- 119/119 offline checks (`pnpm test:phone-finder`).
- `tsc` clean.
- Full `pnpm build` green, 239/239 pages.
- The guard SQL rendered with `toSQL()`.
- The field script run live, and re-run as a no-op.

**Verified live (2026-10-17):**
- **End to end.** Isaac built the GHL workflow and ticked the box on a real contact. The run row
  shows:
  - `completed` on attempt 1 in 3.6 s, from webhook to field written.
  - EnformionGO matched on the "full" attempt, identityScore 90.
  - The number on file confirmed as the lead's.
  - 4 new numbers, 1 ✓.
  - Cost $0.425, also counted in `phone_finder_daily_usage`.
  - `result_text` cleared after the write.
- **Accounts.** Trestle and EnformionGO accounts and keys are set locally and in Vercel.
- **Trestle — verified live 2026-10-17.** Key works. Sandbox scenarios parse correctly:
  - grade A → `nameMatch: true`
  - grade F → `nameMatch: false`
  - litigator → `add_ons.litigator_checks.phone_is_litigator_risk: true` → `litigator: true`

  The sandbox returns `add_ons: null` on non-litigator numbers even with `add_ons=litigator_checks`.
  The parser maps that to `null` (unknown), and the ranking doesn't gate on it.
- **EnformionGO — login rejected 2026-10-17.** HTTP 401 with
  `{requestId, requestType, requestTime, isError: true, error: {code: "Invalid Galaxy Token", message: "Access denied.", technicalErrorMessage: "Access Denied (Code 1)", inputErrors, warnings}}`.
  - The same result with name and password swapped.
  - The values load intact from `.env` (no quotes, `#` or `$`).
  - So it's on the account side: wrong values copied, or API access not active yet.
  - The parser classifies this as `auth`, and the field would read "EnformionGO account problem".
  - **Resolved the same day.** `.env` held the wrong password. The Access Profile Password is 32
    hex characters, like the name. With the right one, a made-up person returns HTTP 200
    `"message": "No strong matches"` with no `person` key. The parser reads that as a free miss, and
    the body is now a test fixture.
- **First live search — 2026-10-17** (`pnpm phone-finder:try <id> --yes`, nothing written).
  - Inputs: name, email, phone, state only.
  - EnformionGO matched on the first ("full") attempt with identityScore 89.
  - Trestle confirmed the number on file is registered to this lead.
  - 4 new numbers: 3 ✓ registered to the name (activity 100 / 60 / 20), 1 unconfirmed landline.
  - Ranked as designed. Cost $0.425 (5 Trestle checks + 1 match).
- **Migration — done 2026-10-17.** `0040` applied to the main Neon database (its three statements
  only). Both tables and the status index were confirmed present.
- **The production endpoint** answers the health check and returns 401 without the secret.

**Still open:**
- Worth a glance on the first few contacts: confirm the single-field PUT leaves their other custom
  fields untouched.
- **EnformionGO's written OK.** Their self-serve terms (API item 7) restrict storing or merging
  their data without an addendum, even though their docs sell CRM enrichment. Isaac should get
  written confirmation before relying on it.

---

Done: **Illustration Studio** (branch `feature/illustration-studio`, migration `0039`). An
admin tool at `/admin/illustration-studio` that turns any carrier's IUL illustration PDF into the
two pages that sell National Life Group's FlexLife illustration: a photo cover, and "My Planned Life
Insurance Offers" (premium banner, *If I Die Tomorrow*, *If I Need Cash* bar chart, *If I Become
Ill* living-benefit table) — branded with the source carrier's logo and colors.

**Why.** Isaac shows clients only NLG's "My Planned Life Insurance Offers" page and it closes deals;
Americo, American Amicable, F&G, Mutual of Omaha and Transamerica don't produce one. Private use
(screen-share), so no compliance constraints. Decisions: English only; carrier's own logo + colors;
when the illustration prints no living-benefit dollar amounts, show "Up to" = rider max % × death
benefit (no % → "Included"), all editable; presentations saved to the DB for reopening.

**Pipeline.** The browser reads the PDF's text with `unpdf` (the PDF is never uploaded, so Vercel's
4.5 MB body cap never applies) and rebuilds table rows by y-coordinate → OpenAI (strict
`json_schema`) pulls premium, death benefit, the current-scale ledger and the living-benefit riders →
every number is grounding-checked against the text → deterministic defaults → saved to
`illustration_summaries` → editable → `@react-pdf/renderer` renders the two pages server-side.

**Admin UI.** `/admin/illustration-studio` is the drop zone plus the saved list;
`/admin/illustration-studio/[id]` is the editor (`components/admin/illustration-studio/`): every
field on both pages, with the AI's numbers flagged amber where grounding couldn't find them. Edits
autosave (`hooks/use-illustration-summary-autosave.ts`, one request at a time so an older save can
never land after a newer one), and the preview beside it is the real PDF from the same route as
Download, re-rendered after each completed save. The chart's ages are picked from the extracted
ledger (the value fills in), and the living-benefit "at age" offers only ages the illustration prints
amounts for — changing it refills the amounts, keeping show/hide choices and labels. A collapsed
"What the AI read" panel shows every rider amount and ledger row with its grounding verdict. The
layout limits (`MAX_PRESENTED_BY_LINES`, `MAX_BENEFIT_ROWS`) moved to `pdf/theme.ts` so the editor
can warn before a row falls off the page without importing the renderer.

Verified: 72/72 offline checks; live extraction on the Americo, Transamerica and Mutual of Omaha
samples (14–22 s each) matches the fixtures exactly, saved through the real store; the editor's
interactions driven in headless Chrome against a temporary unauthenticated harness (since deleted) —
money input formatting, debounced autosave firing, chart age pick + re-sort, living-benefit age
refill, carrier switch; desktop + 500 px layouts; full `pnpm build` green, 239/239. Migration `0039`
was applied to the main Neon database on 2026-10-13 (its two statements only). The three live test
summaries are saved under Isaac's account, so the list isn't empty on first visit.

**Not verified, and it needs Isaac (signed in as admin):** dropping a PDF in a real browser, the
preview iframe rendering, an autosave reaching the database, and Present / Download / Delete.

Done: **IUL lead-magnet opt-in** (branch `feature/iul-guia-optin`). A Spanish-only direct-response
opt-in at `/iul/guia` for Meta Ads traffic, giving away the *Dinero, Riqueza, IUL* guide and
bridging into the existing IUL consultation funnel.

**Why a new route instead of changing `/iul/get-covered`.** The two differ in exactly one
structural way: this page asks for the email in step 1 because it has a guide to deliver, while
get-covered asks for it last (commit `1d06e29`, 2026-09-07, which deliberately cut step 1 to
name + phone). Running both at once is the only way to find out whether that field order costs
conversion — and it keeps the September experiment accruing data instead of destroying it. Point
the new creative here, leave the existing video on get-covered, same ad set and same budget:
destination is an ad-level setting, so nothing fragments.

**Built on the LegalShield opt-in architecture, not the get-covered funnel.** `/iul/get-covered`
is 1,334 lines in one client component with its copy spread across three shared next-intl
namespaces — `iulQuote.form.steps` (shared with `/iul/quote`) and `contactPage.info.form` (shared
with ~16 forms). Editing either to fit a lead-magnet page silently changes pages nobody asked to
change. This funnel hardcodes its Spanish and splits server copy from client state the way
`components/legal-shield/` does.

Files:

- `lib/iul-guia/constants.ts` — assets, lead source, quiz label maps (ES for the visitor, EN for
  the CRM), disclosures. No JSX: imported by the client funnel, the server sections and two route
  handlers.
- `lib/analytics/iul-guia-ga.ts` — GA4 events. `iul_guia_field_started/_completed` on the email
  field is the first-party evidence for the field-order question, directly comparable to the same
  pair on get-covered.
- `components/iul/guia/iul-guia-sections.tsx` — server component: hero (book mockup) + persuasion
  sections + FAQ + disclosures.
- `components/iul/guia/scroll-cta.tsx` — the repeated CTA, scrolls to `#formulario`.
- `components/iul/guia/iul-guia-funnel.tsx` — client funnel. Step 1 (name/apellido/email/phone +
  two TCPA consents) → 5 quiz questions → success screen.
- `app/[locale]/iul/guia/page.tsx` — noindex, Spanish-only.
- `app/api/iul/guia-email/route.ts` + `lib/email/iul-guia.ts` — authenticated guide delivery.
  `IUL_GUIA_EMAIL_VIA_CRM=1` hands delivery to GHL without a deploy.

Wiring changes: `i18n/routing.ts` (route entry), `middleware.ts` (ads-landing + iul-bare),
`lib/ads-landing.ts` (`IUL_BARE_LANDING_PATHNAMES` — the header reads this list, NOT the
middleware header, which is why the first render still showed the full site nav),
`app/api/create-contact/route.ts` (`iul_guia_ads` source → `allowDuplicateMergeCapi`,
`lead_event_source`, and the `iul_guia_funnel` / `iul_guia_solicitada` tags).

**The tags are the delivery hook.** `iul_guia_solicitada` is applied on step 1, before any quiz
answer, so a GoHighLevel workflow built on that tag can send the guide within seconds. The Sanity
`leadFormSettings.agentCrmWorkflowId` field does NOT work here — it is read only by
`/api/lead-magnets/download`, whose only caller is the `/lead-magnets/[slug]` page.

Open items before the ads run:

1. **`IUL_GUIA_PDF_URL` is empty.** Paste the Cloudinary URL in `lib/iul-guia/constants.ts`. Until
   then the success screen hides its download button and the email route no-ops — the page ships
   and converts regardless.
2. **The `BULLETS` in `iul-guia-sections.tsx` have not been reconciled against the real PDF.**
   Read its table of contents and make them match, or a lead opens the guide and feels misled.
3. End-to-end submit test (creates a real CRM contact and enrols the IUL workflow) — not run here.
4. UTM / `fbclid` capture still is not wired for IUL; `create-contact` discards `campaign` outside
   the `finalExpenseData` branch. Without it, "did the guide funnel beat the video" is unanswerable
   from CRM data.

Done: **LegalShield opt-in funnel** (branch `feature/legal-shield-optin-funnel`). A Spanish-only
direct-response funnel at `/legal-shield/proteccion-legal` for Meta Ads traffic, giving away the
*Guia Preventiva para Familias Latinas* and selling LegalShield legal-service memberships (which
are NOT insurance). Plus `/legal-shield/apply` for the lead who would rather self-enroll.

**The requirement that shaped the whole form** is one line of the sales script: *"veo aqui en tu
formulario que te interesa especificamente el tema de \_\_\_. Ademas, me indicaste que \_\_\_."*
Those two blanks are the ad brief's screens 2 and 3, and if they do not reach the CRM the script
breaks on the first call. Step 1 creates the contact; screens 2 and 3 save fire-and-forget with
`keepalive`, so someone who answers screen 2 and closes the tab is still a lead with an opening
line.

**No new custom fields**, at Isaac's request. The answers land in two places that already exist:
tags (`ls_area_*`, `ls_urgencia_*`) carry the structured half for smart lists and workflow filters,
and `lead_source_details` — the shared field every lead type already writes to — carries the
readable half, so `{{contact.lead_source_details}}` still renders a sentence in the advisor's
notification. The readable block is *replaced* rather than appended on each save, or a partial and
then a final save would stack two contradictory copies on the record.

**The bug worth knowing about**: `/api/create-contact` early-returns on the duplicate-contact path
(~line 1128, *"no workflow enrollment - early return"*) and the workflow ladder does not start
until ~1468. Every existing lead type survives that because GHL drives them off tags. A paid
retargeting funnel does not: most clickers already exist as contacts, so without the enrollment
added *inside* that branch they would merge and then sit there. `incomingTags` had the same hole.
Both are fixed, and the GHL workflow should still trigger on **tag added: `legal_shield`** so
neither code path is a single point of failure.

**Branding is structural, not a disclaimer.** LegalShield's advertising rules for Independent
Associates require identifying as independent, not reading as an official LegalShield property, and
never calling the plans insurance. So: a third header variant rendering the LegalShield lockup with
"Asociado Independiente . Ysmael Orraiz" in the same DOM block as the mark, a `legal-shield-bare`
footer carrying the full disclosure server-rendered, no JSON-LD, noindex, and a CRM lead block that
opens with "NO es un lead de seguros". The phone is Ysmael's (540) 376-1831 — `nav("phone")` would
have rendered Isaac's.

**Every asset is a Cloudinary derivation of one original**, so there is a single source of truth and
the sizing happens at the CDN. All three logo files ship with a solid white background baked in, so
`e_trim` strips the padding, `co_white,e_make_transparent` knocks the white out, and the dark
variant adds `e_colorize,co_white` over the black original — after trimming both land at ~365x72,
the same ratio, so the light/dark swap cannot shift the layout. The landing cover is page 1 of the
PDF itself (`pg_1`), which means the image on the page is guaranteed to be the cover of the file
that actually arrives. Ysmael's headshot is `g_face` cropped.

**The landing copy was rewritten against the real guide.** The bullets are its actual eight
chapters, read off the PDF, and the palette moved from the placeholder green to the brand purple
`#8124BC` sampled from the logo. The guide opens with *"el objetivo de esta guia no es generar
miedo"*, so the page now sells preparedness rather than dread — a fear-first headline would have set
up a lead who opens the PDF and feels sold to.

Consent checkboxes were removed at Isaac's request. Consent is captured by submission instead: the
disclosure sits above the button and its verbatim text, timestamp and client IP are written to the
CRM record, so there is still an evidentiary trail.

Verified: full `pnpm build` green, 236/236 pages, `tsc --noEmit` clean. Both routes render the
LegalShield header and disclosure footer with **zero** Isaac Plans logo or phone number in the
visible DOM (the matches are all inside the serialized next-intl payload). Light AND dark mode
checked by screenshot — the white logo swaps in correctly and the phone field needed the same
`[&_.PhoneInputInput]:bg-transparent` override the ACA and FE funnels already carry, or it showed a
pale box in dark mode. The success screen was verified by temporarily forcing the `done` phase.
`/en/legal-shield/*` 308s to `/es/`. The Agent CRM chat widget and external-tracking script are both
absent.

**Not verified, and it needs Isaac:** the whole CRM leg — nothing here has touched a live contact.
Set `AGENT_CRM_WORKFLOW_LEGAL_SHIELD`, build the workflow on the `legal_shield` tag trigger, then
submit a test lead and a *second* one with the same phone (that is the duplicate path, the risky
one). Still placeholders, each with a designed fallback: Ysmael's vCard, the LegalShield referral
link and the walkthrough video. And the page needs LegalShield pre-approval before any ad spend.

---

Done: **The call page plays the redacted copy, not the original** (branch
`fix/call-study-play-redacted`). Studying a call means scrubbing back and forth through it, often
with someone else in the room or a screen being shared, so the safe rendering is the one that should
come out of the speakers. When a beeped copy exists the player now uses it; the original stays in
Cloudinary and is still what a rebuild reads from, it is simply not what this page plays.

**The download route had to learn to stream.** It was minting a Cloudinary URL with
`flags: attachment`, which sets `Content-Disposition` — point an `<audio>` element at that and the
browser saves the file instead of playing it, silently. The attachment flag is now behind
`?download=1`, which the Share panel's Download button passes and the player does not.

**The two files share a timeline**, because the beep replaces the speech rather than removing it, so
every transcript timestamp still seeks to the right moment. Measured on the 113-minute call: 6798.76s
against a reported 6799s, which is mp3 frame alignment and ElevenLabs rounding, not drift.

The player now always states which recording is loaded — a green "Redacted copy" or an amber
"Original — has sensitive audio". Both failure directions matter: playing the original while
believing it is safe, and hearing a beep and thinking the call itself was cut.

Verified against the live asset: playback URL returns 200 `audio/mpeg` with no `Content-Disposition`
and `Accept-Ranges: bytes`, a range request returns **206** so seeking works, and the download URL
still returns `attachment; filename="…-shareable.mp3"`. 218/218 tests, full build green.

**Not verified, and it needs Isaac:** pressing play in a real browser.

---

Done: **ffmpeg was missing from nine deployed functions** (branch `fix/ffmpeg-tracing`). The Call
Study sharing button failed in production with
`spawn /var/task/node_modules/.pnpm/ffmpeg-static@5.3.0/node_modules/ffmpeg-static/ffmpeg ENOENT`.

`ffmpeg-static` is spawned by path rather than imported, so Next's file tracing cannot see it and
each route that needs it has to be named in `outputFileTracingIncludes`. That was already understood
here — the config carried three routes and a comment explaining exactly this — but **seven other
routes could already reach ffmpeg and none were listed**: `/api/cron/queue-reconcile` and
`/api/webhooks/kixie/calls` (Whisper chunking for recordings over the 25 MB API cap) and the whole
Social Media Studio video pipeline (chroma-key detection). They had simply not been exercised on a
path that reached the binary yet. All thirteen are listed now.

**The reason this shipped quietly is that the config could not be verified locally.** The glob named
only the Linux binary, `ffmpeg`; on Windows the file is `ffmpeg.exe`, so a local build traced nothing
and the config looked equally broken whether or not a route was listed. Both names are listed now —
a glob that matches nothing is ignored, so it costs nothing and makes the setup checkable on either
machine.

**`pnpm check:ffmpeg`** walks the import graph from all 197 API routes, reports which reach ffmpeg,
and exits non-zero if any is missing from the config. `--traced` additionally reads the build's
`.nft.json` files to confirm the binary really is in each bundle. Its static analysis independently
reproduced the same set of thirteen routes found by hand. `redactAudio` now also checks the binary
exists before spawning, so the failure names its cause instead of surfacing a raw ENOENT.

Verified: 13/13 routes listed and **binary traced into all thirteen bundles**, confirmed from real
build output; 218/218 tests; full `pnpm build` green.

---

In progress: **A copy of a call that can be sent to another agent** (branch
`feature/call-study-shareable-audio`, migration `0038`). Isaac wanted to share recorded calls with
other agents without the sensitive parts. The premise he started from was that the sensitive data
was already being omitted. It largely is not.

**Scribe redacts the TRANSCRIPT, never the audio**, so the Cloudinary recording has always been the
untouched original — there was no version of a call that could be handed to anyone.

**And the transcript redaction cannot be relied on either.** On digits dictated one at a time —
which is how every account number on a real call arrives — it mostly fails. The same 113-minute
Spanish call, transcribed twice through the same API: **22 markers on one run, 10 on the other, with
133 spoken digits sitting in the clear across all 18 dictated-number runs.** Alternating within a
single number: `uno {ROUTING_NUMBER_3} uno {ROUTING_NUMBER_4}`. So beeping only what the vendor
marked would have produced a file labelled safe that still contained most of the account number,
which is worse than no feature at all.

**Detection is therefore ours, from the word timings.** Every word — including each `{SSN_0}` marker
— carries exact `start`/`end`, which is what makes beeping a four-digit span possible at all;
turn-level timings would mute thirty seconds of conversation to hide four digits.

**Context-gated, on Isaac's explicit choice**, so that premiums, ages and dates survive: digits are
masked when a cue phrase named the field first, plus every vendor marker unconditionally. The cost
of that choice is recall, so `findUnmaskedRuns` returns every dictated number the rules deliberately
let through and the panel lists them — a redaction tool that shows only its successes is claiming a
guarantee it does not make.

**The cue list had to be rewritten after testing on a real call.** The first version carried
`ahorros`, `banco`, `cheque`, `tarjeta` and a bare `social`, and it beeped the product itself:
*"tú tengas tu dinero [redacted]"* and *"la mayoría de las familias [redacted] dólares"*. On an IUL
call savings and banking ARE the subject. Every cue is now a multi-word phrase naming a FIELD
("número de cuenta", never "cuenta"). Result on the same call: 19 spans → 12, and money false
positives 2 → **0**. The two independent transcripts of that call now agree (12 vs 11 spans, 80 vs
79 seconds), where the vendor's own markers differed by more than two to one.

**Masking replaces words in place and removes nothing.** `wordsToTurns` groups on speaker changes
and the stored analysis addresses the result by index — `CallPhase.startTurn`, every
`objection.turnIndex`, every snippet. Dropping masked words would merge two turns wherever a
dictated number crosses a speaker change, which it does constantly because the agent reads the
digits back. Verified on the real call: **797 turns before and after.**

Also added `dob` and `phone_number` to the entity list. Both are valid types the API accepts and
neither was being requested, so a date of birth read out loud sat in the transcript in plain text.
`date` stays out for the same reason `money` and `age` do.

Verified: **218/218 offline tests**, `tsc` clean, **full `pnpm build` green**, and the whole path run
against the real 113-minute recording — 12 spans, 80s beeped, 797 turns preserved, uploaded
`type: "authenticated"`, signed URL returning 36.6 MB, and the tone measured present at every masked
span while speech is untouched elsewhere. The stored transcript for that call was rebuilt with the
corrected rules, which repaired the dollar figures the first pass had masked.

**Not verified, and it needs Isaac:** listening to the beeped file, and the panel in a browser.

---

Done: **IUL leads now arrive from Telegram automatically** (branch `feature/telegram-iul-leads`).

A new lead provider, Empiregrowth, delivers only over Telegram — each lead forwarded from their
channel as a private DM to Isaac's personal account. They refused to add him to the channel, so
every lead would otherwise be copy-pasted by hand.

**A plain bot cannot read DMs sent to a personal account.** The way through is Telegram's connected
business bot ("Chatbots" in Telegram Business): Isaac attaches his own bot to his own account and
scopes it to that one chat, and the DMs then arrive as `business_message` updates. Verified against
Telegram's docs: this does NOT require Telegram Premium, and only one business bot may be connected
at a time.

**This is a new front door on the Leads-the-Way machine, not a new machine.** That pipeline already
does inbound → parse → phone-first GHL upsert → tags → note, with QStash retries and a daily
reconcile. Roughly 80% of it is transport-agnostic and was reused.

**Two of its habits were deliberately NOT copied, because they lose paid leads:**

- The email webhook returns 200 and stores *nothing* when its flag is off or the sender fails the
  allowlist. Gmail still holds the message, so that is survivable. Telegram has no history API and
  discards undelivered updates after 24h, so here the raw update is persisted *before* every gate
  except the secret check. The feature flag gates the CRM write, not the capture — a backlog
  captured while disabled is drained by the daily reconcile when it is switched on.
- An unparseable email is marked `skipped`, which is permanent, never retried, never reconciled, and
  which nothing in the app ever queries — the lead evaporates silently. Here `needsReview` is a
  boolean *orthogonal* to status, so a lead can be `completed` and still imperfect, and everything
  needing a human is listed at `/en/admin/telegram-leads` and pushed to Isaac as a Telegram DM.

**The parser is built for a format we have seen exactly once.** Resolution is three-tier and
position-independent: label synonyms first (survives emoji changes), then the emoji (survives label
renames), then shape — a line that looks like a phone/email/name claims that field even with both
gone. Anything unclaimed is surfaced for review rather than guessed at. 70 assertions in
`pnpm telegram:test-parse` cover emoji removal, label renaming, shuffled lines, and a personal DM
that must never be mistaken for a lead.

**The phone validator is strict on purpose.** The existing `toE164` accepts any string with 10+
digits and keeps the last 10, so a policy number or a concatenated date becomes a "phone" the
automation then dials. The Telegram path requires a real NANP number and rejects N11 codes, the
555-01xx fictional range and repeated digits. OpenAI is a fallback only, and every value it returns
must actually appear in the source message or it is dropped — schema-shaped output is not the same
as correct output.

**"Don't restart the cadence" is deterministic**, not a bet on GHL's retrigger behaviour: tags are
diffed against the contact's live tags and only genuinely-missing ones are POSTed, so an
already-worked lead cannot be re-enrolled. If the tag read itself fails, the tags are added anyway —
a paid lead that never enters the cadence is worse than one extra touch.

Verified end to end with a synthetic message against a real Neon database and real (read-only) CRM
searches, in dry-run mode: parse → `AR` → `America/Chicago`, savings → `$100 - $200`, call time →
`Afternoon (2pm - 6pm)`, both tags, note formatted — and zero contacts created. Test rows removed
afterwards.

**Still needs Isaac** (nothing works until these are done): create the bot with @BotFather and
enable Business Mode; connect it in Settings → Telegram Business → Chatbots scoped to the provider's
chat; put the provider's chat id in `TELEGRAM_ALLOWED_CHAT_IDS` **before** enabling, because content
from a non-allowlisted chat is deliberately discarded; run `pnpm telegram:webhook --set`; then flip
`TELEGRAM_LEADS_ENABLED=true`. Also worth pressing the provider on TrustedForm/Jornaya — the
messages carry no consent evidence, and the automation calls and texts these people.

---

In progress: **Real Presenter story ads — Isaac on camera, an AI story cut around him** (branch
`feature/real-presenter-story-ads`).

Isaac records himself delivering a message, uploads it, and the studio builds an AI b-roll *story*
that dramatizes what he said, then cuts the two together: him full-frame, cutaways to the story,
karaoke captions, music bed, hook card and CTA end card. EN and ES. The point is that the presenter
is **him** — not a HeyGen avatar, not an ElevenLabs voice.

Nearly all of it is existing machinery. New: ingest + transcribe his clip, a GPT "cutaway director"
that plans b-roll windows against real word timestamps, and an A-roll/B-roll timeline in the
Shotstack renderer. No new vendor, no new env var name, no DB migration.

**His speech rides its own audio track.** The `ac_mp3` rendition of his upload (the trick
`lib/call-study/cloudinary.ts` already uses) is the master clock, the caption source Shotstack
auto-transcribes, and the video's exact length. His video sits full-frame underneath, muted, with
the cutaways layered on top — so a cutaway can never drift against his voice.

**Cuts are snapped to word boundaries in code, not trusted to the model.** Same philosophy as
`script-narration.ts`: GPT proposes beats, deterministic validation clamps them into
`[hook hold, duration − CTA hold]`, enforces 2.5–8 s windows and a 1.5 s minimum gap, de-overlaps
them, and re-slices each beat's narration verbatim from the words actually inside its window.

**Character consistency is the risky part.** One cast reference shot is generated first and every
later cast beat goes through `images.edit` against it. Detail shots (hands, keys, a windowsill) skip
the reference — there is no face to match. Asset-library reuse defaults OFF in this mode: a recycled
image from another post would hand you a different person mid-story.

**Two rebuild traps closed.** The render job's "re-sync narration to the latest script" step and the
image job's "build a storyboard from the script" step would both have replaced a cut timed against a
real recording with an evenly-weighted slideshow — silently throwing the edit away. Both now detect
`storyboard.aRoll` and leave it alone; the images job loads the saved storyboard rather than
rebuilding one.

**`pnpm test:aroll`** pins the edit rules against deliberately awful director output and asserts the
Shotstack timeline shape (track order, the muted take, the aliased audio spine, silent cutaways) —
no keys, no network, no spend. It found two real bugs before anything was rendered: a `null` entry in
the model's JSON crashed the planner, and the fallback could place a cutaway over the opening hold.

**Still to do:** a real end-to-end run. Nothing here has been through a live transcription, image
generation or render — build, typecheck and the rule tests are green, but the first real take is the
first proof. Suggested first pass with `SHOTSTACK_ENV=stage` so it doesn't burn production credits,
and set `OPENAI_IMAGE_MODEL=gpt-image-2` for materially better recurring-character fidelity.

---

Done: **IUL get-covered — less Step-1 friction, and the Step-2 CRM fields back** (branch
`feature/iul-step2-friction-fields`).

**Step 1 now asks for name + phone only.** The email moved to the LAST quiz question, so the
form the ad traffic lands on is three fields instead of four. This is the same shape the Final
Expense funnel already ships, and it reuses that funnel's mechanism exactly:
`shortTermMedicalFormSchema.omit({ email: true })` derived locally — the shared schema is never
touched, so the other fifteen forms that require an email are unaffected.

**The "What are your current investments?" question is gone** from this funnel. Its translations
(`iulQuote.form.steps.2.*`) stay, because `/iul/quote` still asks it — only
`iulGetCoveredPage.funnel.quiz.investmentsError`, which was exclusively the funnel's, was deleted.
Quiz order is now age → state → savings → retirement → email.

**Moving the email late broke every partial save, and that was the real work.** The whole Step-2
path was email-gated: `saveStep2Partial` early-returned without one, and `/api/contact-append-iul`
400'd without one and then called `email.toLowerCase()` unguarded. Since the client swallows those
errors, this would have silently dropped every answer rather than failing visibly. Phone is now the
credential end to end — the route requires `contactId + phone`, and the `Boolean(crmEmail) &&`
prefix on the email check is load-bearing (without it, an absent email would match an absent email
and make any contact writable by anyone holding an id).

**The email is written to the NATIVE contact field, not a custom one,** and only when the contact
has none yet — never overwriting. A duplicate-email conflict retries the PUT with the email
stripped, so it can never cost us the quiz answers. Deliberately NOT a second `/api/create-contact`
call: that path fires a second Meta CAPI `Lead` with a different eventId (double-counting the
conversion) and can retarget the write to a different contact record.

**Saved on blur, not just on submit.** The last question never runs `handleQuizNext`, so an email
typed and then abandoned would only have reached the CRM on final submit. It now saves on blur like
every other answer.

**A final "best time to call" question** closes the quiz: In the morning / Around midday / In the
afternoon / A specific time, where the last option reveals a native time picker (mirrors the
retirement "Other" pattern). The picked time is normalised to `3:30 PM` before it reaches the CRM.
The Spanish copy is in `tú` to match the quiz questions around it — the page chrome stays `usted`.

**CRM fields re-provisioned** (Isaac had deleted them): `IUL Step 2 - Current Age`,
`Monthly Savings`, `Retirement Timeline`, plus the new `Best Time to Call`, all live under the
existing "IUL Step 2 Ads Form" folder. No investments field, and no email field — email and state
go to native contact fields.

**`pnpm iul:step2-fields` no longer trusts dead ids.** It used to reuse whatever id was saved in
`ghl-field-ids.ts` without checking, which is precisely why deleting the fields in the GHL UI left
the app writing to ids that no longer existed. It now validates each saved id against the live CRM
and recreates what is gone. The folder is verified by a direct GET, because the list endpoint
returns only fields in this workspace (279 records, zero folders) — matching a folder by name from
that list was never possible.

**Open item for Isaac:** IUL ads leads still enrol in `AGENT_CRM_WORKFLOW_IUL`. If that workflow's
first action sends an email, a phone-only Step-1 contact now hits it with nothing to send.

---

Done: **Live objection listener was only firing one objection in Spanish** (branch
`fix/live-objection-coverage`). On real IUL calls in Spanish, "no tengo tiempo" fired and almost
nothing else did. Measured with the new `pnpm check:objections`: **IUL/es fires 1 of 32 phrasings.
Final Expense/es fires 18 of the same 32.**

**The cause is scoping, not matching.** Every objection is pinned to exactly one product —
`linesOfBusiness` is never empty, so nothing is universal. All the classic objections (quiero
pensarlo, hablar con mi esposa, ya tengo seguro, no me interesa, llámame luego, no llamé,
información personal, solo comparando, mándeme por correo) live on **finalExpense only**. IUL's
fourteen are IUL-specific scenarios written as long ALL-CAPS talking points. So on the IUL tab the
matcher has 109 triggers that describe situations rather than the sentences clients actually say,
and the one that overlaps is "no tengo tiempo" — exactly the one that worked.

**Price is missing in Spanish everywhere.** `"I can't afford it / I'm on a fixed income"` and
`"Can you give me a better price?"` have no Spanish title, no Spanish answer and zero Spanish
triggers, so `visibleIn(o, "es")` excludes them entirely. Price is the most common objection in
this business and it cannot fire in Spanish on any product.

**Two code fixes, both measured:**

- **The recency guard was eating objections mid-sentence.** A match had to end within the last 12
  of 24 tokens, but nobody objects in four words and then stops talking. "Déjame pensarlo y después
  yo te llamo para darte una respuesta porque ahorita no estoy seguro" carries **100% of the
  trigger's words** and fired nothing. Widened to 20. Verified: identical results on every short
  phrase, and the rambling case recovered (20/35 → 21/35 on Final Expense). It stays a guard rather
  than a removal, and it is safe to be this permissive because `ObjectionFireGate` already refuses
  to show the same objection twice per session.
- **The "closest match" line could never show a near-miss.** It was fed from `scoreWindow`, which
  has already discarded everything below the firing bar — so a genuine near-miss displayed as
  "ninguna objeción se pareció aún", the opposite of the truth and precisely when it is worth
  reading. It now uses a separate `nearestCandidate` that ignores the threshold and the recency
  floor, and reports **coverage plus the words that did not match** — which is the wording to add
  in Studio.

**New: `pnpm check:objections`** runs the real matcher over the live corpus so coverage can be
audited without making a call. `--lob iul --lang es` for one product, `--phrase "..."` to test a
single sentence. It also runs ordinary chatter through as a false-positive check.

**The remaining fix is content, not code, and needs no deploy:** clear `linesOfBusiness` on the
universal Final Expense objections so they apply everywhere. That alone should take IUL/es from
1/32 to roughly 18/32.

---

Done: **Long calls could never finish transcribing** (branch `fix/call-study-long-calls`, migration
`0036`). A 113-minute call sat on "transcribing" forever. It was two independent bugs, and each one
alone would have been survivable.

**1. The id we stored was the wrong one, so the backstop had never worked.** The async ack returns
BOTH `request_id` (32 hex) and `transcription_id` (20 chars) — verified live:
`{ request_id: "59296e04…", transcription_id: "TJGolCb3A5hdZ9vFx8Jy" }`. `startTranscription` did
`request_id || transcription_id`, so the request id always won. The webhook body echoes the request
id, so inbound lookup worked and everything looked fine — but
`GET /speech-to-text/transcripts/{id}` accepts ONLY the transcription id and answers 404 for the
other. Checked against the two calls that had previously *succeeded*: both 404. The daily reconcile
has therefore never recovered a single call since the feature shipped. Both ids are now stored.

**2. The webhook payload is too big for Vercel.** ElevenLabs sends the entire transcript in the POST
body — 3.84 MB of word objects for this call — which is at Vercel's serverless request-body limit,
so it came back **413** before the handler ran. The account has `retry_enabled: false`, so one
rejection loses it permanently. Confirmed from the account: `most_recent_failure_error_code: 413` at
17:13:08Z, matching the stuck row to the second. Short calls deliver fine, which is exactly why this
looked like a working feature — the two calls that succeeded were 55 and 88 minutes.

**The fix is to ask rather than only wait.** A QStash job published when transcription starts polls
`GET /transcripts/{transcription_id}` on a widening backoff (2, 5, 10, 20, 35, 55 min cumulative).
The webhook stays as the fast path for calls small enough to deliver; the two race and
`saveTranscript` is already guarded on the row being `transcribing`, so whichever loses is a no-op.
Event-driven, so nothing runs and Neon is untouched unless a transcription is actually in flight.

All three arrival paths — webhook, poll, reconcile — now go through one `ingestTranscript`. They
used not to: the reconcile skipped the speaker-naming pass, so a call recovered that way came back
labelled "Agent"/"Client" while the same call by webhook came back "Will"/"Dennis".

**Both stuck calls were recovered** from ElevenLabs (797 and 793 turns, Spanish, 113 min) — they are
the same call uploaded twice, so one is a duplicate and can be deleted.

**`QSTASH_ENABLED` must be `true` in Vercel or the poll never publishes.** It is `false` in local
`.env`, with all credentials present. Without it a long call now waits for the daily reconcile
instead of hanging forever — degraded rather than broken, which is what the id fix bought.

---

In progress: **Call Study — the transcript as something you can actually read** (branch
`feature/call-study-reader`, no migration). The transcription was already right; what came back was
one monochrome `<pre>` of `Name: text`. Isaac asked for speakers he can tell apart at a glance, the
call broken into the parts of the script he was working, occasional time points rather than a
timestamp per line, every objection highlighted however small, and a PDF of the finished thing.

**The rule everything else is built around: the words never change.** Highlights are wrappers, not
rewrites. `splitByHighlights` cuts a turn into runs and a test asserts the runs rejoin into the
original string character for character — on every turn of the real Scribe fixture. Copy and the
`.txt` download still go through the untouched `renderDialogue`.

**Two silent bugs found by reading the code, both of which this feature would have made visible.**
`analyzeCall` numbered its windows with `offset += window.length` while `windowTurns` starts each
window with the previous one's last two turns — so on any call long enough to need a second window,
every phase boundary and every snippet drifted **+2 per seam**, and `clampIndex` piled the overflow
onto the final turn instead of erroring. `windowTurnsWithIndex` now carries each window's true start
and `windowTurns` is a one-line wrapper over it, so the existing five assertions were untouched.
Separately, `numberedDialogue` numbered `renderDialogue(...).split("\n")`, so one newline inside a
single turn would have shifted every number after it — permanently, inside a stored analysis. It is
now built one line per turn by construction and lives in `dialogue.ts` where it can be tested.

**The stage segmentation paints SHORTEST SPAN LAST, and the first implementation was wrong.** The
model reliably returns one broad stage with precise pockets inside it — `presentation` over turns
10-60 containing an `objection` at 32-36. An earlier-start-wins walk read as reasonable and silently
swallowed every pocket: verified, a nested objection came back as a single `presentation [0-69]`.
The objection stretch is the most valuable thing on the page. Painting longest-first (so the
narrower claim keeps its turns) fixes it, and is also order-independent, which latest-arrival-wins
would not be — the same call re-analysed with a different window size would otherwise segment
differently. Gaps carry the previous stage forward; a gap before the first stage carries it back.
No usable phases returns NOTHING rather than inventing an "opening".

**`lib/objections/live-match.ts` is not touched, and the offline scanner does not reuse its
tokeniser.** Its doc comment at :50-51 and its tests-in-comments at :377 both claim
`normalizeSpokenText("I can't afford it.")` yields `"i cant afford it"`. **It does not** — verified
by running it, the apostrophe becomes a SPACE and you get `["i","can","t","afford","it"]`. That
leaves triggers compiled with a bare `t`, `s` or `m` as a content token, which live is masked by the
recency floor, the 12s cooldown and fire-once, and offline — where all three are gone — fires on
"I don't need to decide right now". The scanner folds apostrophes AWAY instead, so "can't" and
"cant" are one word on both sides and the whole class cannot occur. Measured against the five real
false-positive sentences: all five clean, all four genuine objections still detected.

**A weak library match cannot stand on its own.** Against the live corpus the trigger "i don't want
it" reduces to the content pair `[dont, want]` and fired on *"My daughter mostly, I don't want her
stuck with a bill"* — a buying signal, labelled "I'm not interested". No matcher can separate those
two uses of the same words, so the split is by role: a weak match on a turn the model ALSO called an
objection still attaches the library link (the model judged the meaning; only the rebuttal was
missing), while a weak match alone does not put a new row on the page. After that rule: 5/6 genuine
objections found standalone, **0 false positives** on six pieces of ordinary call chatter.

**Analysis now runs itself.** The transcript webhook publishes a QStash job rather than analysing
inline — that route is capped at 120s and a long call is several model calls, so doing it there
would make ElevenLabs time out and redeliver. Published after the naming pass so the analysis sees
real names. With QStash off it is a no-op and the button still works; the daily reconcile picks up
anything left unanalysed for an hour.

Verified: **190/190 offline tests** (up from 71), `tsc --noEmit` clean, **full `pnpm build` green**,
the objection scanner measured against the real 30-objection Sanity corpus, and the PDF rendered at
two sizes — 40 turns → 5 pages in 0.5s, 600 turns → 29 pages in 5s, with no pagination runaway. The
reader itself was screenshotted in light and dark against a synthetic call; dark mode caught the
transcript text having no explicit colour token of its own, which is now set rather than inherited.

**Not verified, and it needs Isaac:** the page signed in with a real recording (it is behind Clerk +
an admin check, so it can only be screenshotted through a throwaway route, which was deleted), how
the PDF actually looks on paper (no PDF rasteriser on this machine — structure is confirmed, visual
layout is not), and audio playback, which needs a real Cloudinary recording.

**Two corpus gaps worth ten minutes in Sanity, no deploy needed:** "I already have coverage through
my job" matches no trigger on any objection, and "i don't want it" is loose enough to be worth
lengthening to something like "i don't want it right now".

---

Done: **Live objection listener** (branch `feature/live-objection-listener`, merged). Phase 2 of the
objection work: while Isaac is on a call, the client's speech is transcribed live and a matching
objection card is suggested on screen. Clicking it opens the existing answer dialog.

**Why browser capture rather than the phone system.** Kixie's entire documented API is nine
metadata-only webhooks; GHL has no mid-call voice webhook and its number lives in GoHighLevel's own
Twilio subaccount. Neither can hand us live audio. Isaac talks through a headset with calls in
Chrome, so `getDisplayMedia({audio:true})` on the softphone TAB captures the client directly.

**ONE stream, not two.** The tab's audio output is what the softphone PLAYS — i.e. the remote party
— so tab capture IS the client, with perfect separation and no diarization. Isaac's mic contributes
nothing (every seeded trigger is a thing the client says) and dropping it halves the bill, removes
the getUserMedia permission, and deletes the echo cross-contamination risk class rather than
mitigating it.

**The wire protocol was verified by running it, and the design's version was wrong.** Synthesised an
objection with ElevenLabs TTS, decoded to PCM16, and streamed it through the real socket. First
attempt: every frame rejected with `input_error: "Could not parse the protocol message."` The field
is **`audio_base_64`**, not `audio_chunk`, and the query param is **`language_code`**, not
`language`. Corrected, the socket returned the sentence verbatim. Also confirmed live: `POST
/v1/single-use-token/realtime_scribe` returns `{token}` (15-minute TTL, consumed on use), so the
browser connects directly and never sees `ELEVENLABS_API_KEY` — which is the only shape that works,
since Vercel serverless cannot hold a long-lived inbound socket.

**No resampler.** `audio_format` is an enum covering pcm_8000 through pcm_48000 and every chunk
carries its own `sample_rate`, so when the AudioContext comes back at 48 kHz we declare pcm_48000
and send it. That deleted ~120 lines of hand-rolled windowed-sinc DSP from the design.

**Matcher accuracy, measured against the real 29-objection library:** 10/12 objections detected
(83%), 5/5 pieces of ordinary call chatter correctly ignored, 0 false positives — better than the
50-65% the design predicted. The two misses are corpus gaps, not algorithm failures ("discuss THIS
with my daughter" breaks contiguity against the seeded "discuss with my daughter"; "I never called
anybody" is not among the didnt-request-this phrasings). Both are fixed by editing triggers in
Sanity with no deploy, which is exactly why the algorithm stays dumb — the corpus is the tuning
surface.

**Nothing is persisted.** No Neon, no Sanity, no localStorage, and no API route ever receives
transcript text, so nothing can land in a Vercel log either. Transcript lives in a ref and dies on
stop or unmount. This does NOT remove the consent obligation — wiretap statutes cover interception,
not storage — but it means there is no archive.

**Cost: $0.39 per live call-hour**, billed per audio minute. Silence is streamed to hold the socket
open, so an open socket bills wall-clock: the Stop button, the 60-minute hard cap
(`LIVE_OBJECTIONS_MAX_SESSION_MINUTES`) and the silence watchdog are load-bearing, not decoration.

Verified: `tsc --noEmit` clean, full `pnpm build` green, token endpoint and socket exercised against
the live API, matcher measured against production content.

**Not verified, and it needs Isaac:**
- Whether Kixie PowerCall and the GHL softphone render call audio in a Chrome TAB or a detached
  popup WINDOW. A window share carries no audio at all — this is the one thing that could make the
  feature unusable, and it cannot be tested from here.
- The consent wording, which he says aloud. It is `DISCLOSURE` in
  `components/objections/live-listen-control.tsx`, EN and ES.
- `LIVE_OBJECTIONS_ENABLED=true` must be set in Vercel; it is already set in local `.env`.
- Zero-retention / no-training and accepted Scribe terms in the ElevenLabs account. Unaccepted terms
  fail at the SOCKET with `unaccepted_terms`, not at the token mint, so it looks like a bug.

---

**PDF gains an objection appendix** (follow-up, branch `feature/pdf-objection-appendix`). The
Complete Script is still the body, but every objection that applies to the product now prints after
it, so the printed sheet is the whole mid-call toolkit. `objectionsFor()` uses `appliesToLob()` in
plain JS rather than a GROQ filter — in GROQ `count(undefinedField) == 0` is false, so a "no
products ticked" universal objection would silently vanish. The download button's gate widened from
"has a Complete Script" to "has a script OR objections".

Verified against production content: Final Expense EN 9 -> 15 pages (12 objections), ES 12 -> 22
(14), IUL ES 21 pages (12). IUL EN prints 0 objections and that is CORRECT, not a bug — all 12 IUL
objections are Spanish-only, with an empty `titleEn` and zero `answerEn` blocks, so `visibleIn()`
rightly excludes them.

**PDF export narrowed to the Complete Script only** (follow-up, branch
`feature/pdf-complete-script-only`). Isaac only wants the "Complete Script (All-in-One)" on paper —
the per-section script and the objection cards are for reading on screen, where they are searchable
and collapsible. The variant concept is removed rather than left as dead branches: the section
renderer, tips panels, objection cards and the masthead contents list are gone from `pdf.tsx`, the
route no longer queries objections at all, and the split button is now a single Download PDF whose
language follows the dashboard toggle. Final Expense EN went 21 pages -> 9, ES 38 -> 12.

Note: IUL's English `completeScript.contentEn` is a single block containing the literal character
"s" — the same placeholder junk as its objections — so that button produces a near-blank page until
it is written. No length threshold was added to hide it; masking the real state of the content is
worse than showing it.

Done: **Script polish — dark mode, image sizing, PDF export** (branch `feature/script-polish`,
merged). Three fixes plus one new feature on `/presentations`.

**The dark-mode highlight bug was not a colour problem.** `@portabletext/toolkit` sorts a span's
marks by occurrence count and then by `knownDecorators.indexOf()` — the list is
`["strong","em","code","underline","strike-through"]` (dist/index.js:28), so a CUSTOM decorator
returns -1 and sorts BEFORE `strong`. `buildMarksTree` then makes the highlight the OUTER node and
`<strong class="text-foreground">` its child, and a direct colour on the child beats the parent's
inherited one: near-white text on an amber highlight. Every broken highlight in the screenshots was
on bold text. Fixed by letting `strong`/`em` inherit colour rather than setting it — which also
stops a bold word inside `agentNote` or `blockquote` from jumping to full foreground. Every block
style sets a colour on its own wrapper, so nothing is left unstyled; a future block style added
WITHOUT one would leave bold text at the browser default.

**The objection badges were a Tailwind purge**, fixed separately in `d7d8997`: `content` did not
include `./lib`, so all sixteen dark-mode classes from `lib/objections/types.ts` were never
generated. Light mode worked only because those shades appear elsewhere under `components/`. The
dark treatment was then rebuilt properly — `bg-<hue>-950` was 1.14:1 against the card, effectively
invisible, so chips are now a translucent 500/20 fill + 400/50 inset ring + 200 text. Three hues
moved (sky→blue, teal→cyan, indigo→fuchsia) taking minimum hue separation across the eight
categories from 14° to 28°; safe to do now precisely because the dark badges had never rendered.

**Images.** The renderer hardcoded `width(500)` and a fabricated `width={500} height={600}` box, so
a dense underwriting grid was unreadable and every image reserved the wrong space while loading. A
`size` field (small / standard / wide / full, labelled by what the image IS, radio layout) now
drives both a CSS cap and what is requested from Sanity's CDN at 2x. Real dimensions are parsed from
the asset id, which works without dereferencing `asset` — the GROQ queries project block arrays raw.
Images with no value set render as `wide`, deliberately not the old 500px. Click-to-enlarge opens a
lightbox with fit/actual-size toggle.

**PDF export** follows the repo's `@react-pdf/renderer` precedent (`lib/mailing-labels/`), NOT
html2canvas or jsPDF.html() — those rasterise. `lib/presentation-scripts/` holds the theme, the
Portable Text→PDF converter, the document, and server-side content gathering; the route mirrors
`app/api/admin/mailing-labels/print/route.ts` exactly. Verified against live data: Final Expense EN
21 pages / ES 38, IUL EN 7 / ES 10, objections-only 7, ~2s each, real Helvetica in four weights and
PDF bookmarks.

> **Do not wrap the section list in `pdf.tsx` back in a `<View>`.** It reintroduces a SYNCHRONOUS
> runaway loop in @react-pdf's pagination — not a slow render, an event-loop block that a timeout
> cannot catch. Reproduced at 1.5 GB RSS and climbing. On Vercel that is an OOM'd lambda, not a 504.
> The Fragment structure and the comment above it are load-bearing.

Verified: `tsc --noEmit` clean, full `pnpm build` green, six PDF variants generated from production
Sanity data.

**Not verified, and it needs Isaac:** how a rendered PDF page actually looks (no PDF rasteriser on
this machine — structure is confirmed, visual layout is not), and the dark-mode result in a browser.

---

Done: **Objection Library — cards + instant search** (branch `feature/objection-library`, merged).
Objections lived inside one long rich-text blob in `objectionHandling`, rendered in a
one-at-a-time accordion — so reaching them mid-call closed whatever Isaac was reading, and finding
the right rebuttal meant scrolling a wall of text while a client waited.

**Objections are now their own document type, shared across products.** `sanity/schemaTypes/
objectionType.ts` holds title / type / triggers / answer per language, plus a `linesOfBusiness`
checkbox list where **empty means every product**. "I can't afford it" is written once. Answers
reuse `scriptBlockArray`, so a rebuttal gets the same toolbar as the scripts.

**The reading view puts the cards above the accordion and opens answers in a Dialog.** Not inside
the accordion, because that accordion is one-section-at-a-time and closing the section he was
reading is the actual problem. The overlay means the page keeps its scroll position and its open
section — close it and he is exactly where he was. Ctrl+K (or `/`) opens a cmdk palette that
searches titles and triggers; `preventDefault()` on Ctrl+K is mandatory or Chrome takes focus to
the address bar, and the palette closes any open answer first so two focus traps never fight.

**`count(undefinedField) == 0` is FALSE in GROQ** — Sanity stores an empty array as undefined.
Verified against the live dataset: `{"undef": null, "eqZero": false, "guarded": true}`. Every
product filter in `sanity/structure.ts` therefore leads with `!defined(linesOfBusiness) ||`, or
every "all products" objection silently vanishes from all six panes. The reading view sidesteps it
by bucketing in plain JS (`appliesToLob`).

**Search strips diacritics, and that is not polish.** The live Spanish content has "cotización",
"información", "opción"; nobody reaches for the accent key mid-call. The palette runs
`shouldFilter={false}` and uses the same `matchesObjection()` as the grid — cmdk's own scorer is
not diacritic-insensitive, so it would disagree with the grid about what exists.

**17 objections migrated** from the Final Expense script: 9 bilingual, 3 EN-only, 5 ES-only. EN and
ES were written independently and do not line up (12 vs 13, each with objections the other lacks),
so `scripts/migrate-objections-to-library.ts` parses only the answer blocks and takes titles, types
and triggers from a hand-written pairing table. Spanish #1 is deliberately used twice — its heading
enumerates both "just shopping" and "mail me something". Answer blocks are copied verbatim, so the
`strong` "Response A (…)" labels and the numbered list under "I want to think about it" survive.
**Join every child when reading a heading, never `children[0]`** — 5 of 13 Spanish headings hide
their text behind a `"\n\n"` first child and one splits across five children.

**Two bugs fixed on the way through.** The language toggle was per-tab state, so choosing Spanish
in Final Expense and clicking IUL silently dropped back to English; it now lives on the dashboard.
And the migration's own idempotency report was wrong — `_createdAt === _updatedAt` is true for a
freshly seeded row too, so a re-run claimed to create all 17 again (it had not; `createIfNotExists`
is safe and the dataset held exactly 17 with no duplicates). It now queries existing ids first.

**IUL deliberately keeps the old free-text section**: its `objectionHandling.contentEn` is the
single character "s", so there was nothing to migrate. `hideObjectionHandling` is computed per
product *and per language*, so a product with English cards but no Spanish ones falls back to the
old blob in Spanish automatically. Nothing was deleted from the schema, the query or the data.

Verified: `tsc --noEmit` clean, full `pnpm build` green, migration idempotent on re-run
(`0 written, 17 left alone`), and `OBJECTIONS_QUERY` against production returns 17 — 12 visible in
English, 14 in Spanish.

**Not verified, and it needs Isaac:** the cards, the dialog and Ctrl+K in a real browser.

**Live-call objection detection was researched and deliberately deferred.** Kixie's documented API
is nine metadata-only webhooks — no audio, no transcript stream; its "real-time transcription" is
an in-product dashboard with no integration surface, and Listen/Whisper/Barge has no API. GHL has
no mid-call voice webhook and its transcription endpoint is keyed to a post-call `messageId`; the
number lives in GoHighLevel's own Twilio subaccount, so there are no credentials to attach a stream
with. The viable path needs no telephony change at all: Isaac uses a headset with calls in Chrome,
so `getUserMedia` (his mic) plus `getDisplayMedia({audio:true})` on the call tab gives two separate
streams — perfect speaker separation, no diarization needed — fed to ElevenLabs Scribe v2 Realtime
(~150 ms, ~$0.39/hr; `ELEVENLABS_API_KEY` is already set). Gates are a per-session click, Chrome
tab-audio only (not window sharing), and all-party consent law in 11-15 states. The `triggersEn` /
`triggersEs` fields exist now as the seed corpus for that matching.

---

Done: **Script editor formatting tools** (branch `feature/script-editor-tools`, merged). Isaac writes
sales scripts in Studio and reads them at `/presentations` during live client calls. He asked for a
highlighter and "other options to format the text in a better way" — the toolbar only ever offered
Sanity's stock word-processor defaults because all 26 rich-text fields on `presentationScript` were
the bare `{type: 'block'}`.

**The vocabulary is now one shared definition**, `sanity/schemaTypes/scriptPortableText.tsx`, used by
every field via `scriptBlockArray()`. `presentationScriptType.ts` went from 804 lines of copy-pasted
array definitions to ~150; a tool added there now appears in all 26 fields at once. Note that
`defineField()` cannot type these array fields (TS2345, and `of: [...] as any` does not help) — the
same limitation already worked around in `iulPresentation/helpers.ts` — so the helpers return plain
object literals.

**Sanity REPLACES the default styles/decorators/annotations rather than merging them** (plain `||`
fallbacks at `@sanity/schema@4.18.0` Rule.js:421,431,444-446). Everything existing content uses is
therefore re-declared explicitly: `strong`, `em`, `underline`, `normal`, `h1`-`h4`, both list types,
and the `link` annotation. Dropping one would not just hide a button — the editor auto-strips
orphaned marks the moment a document is edited, so the formatting would be permanently gone.

**New tools:** three highlighters named by meaning rather than colour (Emphasize / Good news /
Careful — Isaac's choice over a single yellow marker), a "Fill in the blank" mark for values
substituted live, and four block styles: Say word for word, Ask then stop talking, Client says /
objection, Agent note — do not read. Removed `code` and `strike-through` after confirming zero uses.
Kept `underline` — a census found 62 of them.

**The census had to be re-run.** The first query defaulted to the published perspective and missed a
draft; `perspective=raw` gives the true picture — 3 documents, 1518 blocks, `strong` x687,
`underline` x62, `em` x55, and exactly 2 blockquotes (the same block in a published doc and its
draft).

**That blockquote is why "Client says" got its own style value instead of reusing the built-in.** Its
text is "(Slow down here. Pause often. Let them answer.)" — an agent stage direction. Repurposing
`blockquote` would have put a rose "CLIENT SAYS" badge on it in the Final Expense Product
Presentation section, i.e. attributed Isaac's own pacing note to the client, on a page read aloud
during calls. `clientSays` is a new value; `blockquote` stays neutral and no content changed meaning.

**Three silent drops on the reading view were fixed at the same time**, all pre-existing: 62
underlines rendered unstyled (the renderer only mapped strong/em/link), level-2 sub-bullets rendered
identically to top-level ones (`list-inside` with no per-level indent), and the `prose prose-sm`
classes on the wrappers are inert because `@tailwindcss/typography` is not installed — so there was
no fallback catching any of it. Body text went from ~12px to ~15-16px; `unknownMark` and
`unknownBlockStyle` fallbacks now catch anything unmapped. The component map moved to module scope
behind a `useMemo` keyed on language, so PortableText's own memo works again.

**Studio-specific gotchas worth remembering:** the style dropdown renders custom style components
with *only* `children` (`sanity/lib/index.mjs:30423`, `jsx(CustomComponent, {children: title})`), so
label pills must be guarded on `props.block` or the menu shows tall coloured boxes with doubled
labels. `DEFAULT_DECORATORS`/`DEFAULT_ANNOTATIONS` are not exported by `sanity@4.18.0` despite the
docs, and the `component` property only exists via a `declare module` inside `sanity`, so definition
types must be imported from `sanity`, never `@sanity/types`.

Verified: `tsc --noEmit` clean, `Schema.compile()` clean with every existing mark and style still
declared, full `pnpm build` green. `components/portable-text-components.tsx` was left untouched — it
serves the blog, whose schema still uses Sanity's defaults.

**Not verified, and it needs Isaac:** the toolbar and the reading view in a real browser. Restart
`pnpm dev` (a soft refresh is not enough — the mounted Studio memoizes its compiled schema) and hard
reload `/studio`.

**Known, deliberately not fixed here:** `accent` in `tailwind.config.ts:28` is a flat hex string
shadowing the shadcn accent token, so `hover:text-accent-foreground` compiles to nothing and
dark-mode hover on ghost buttons is white-on-cyan at ~2.4:1. Pre-existing and site-wide; fixing it
means sweeping every `bg-accent`/`text-accent` use.

**Worth doing next:** the AI script generator (`lib/script-generator/`) only ever emits
`normal`/`h1`-`h4`/`bullet`/`strong`, so generated scripts arrive nearly unformatted and the new
tools only apply to hand-edits. Its list regex `/^[-*]\s+(.+)$/` also never matches "1. ", so
numbered call steps collapse into one run-on paragraph.

---

In progress: **Call Study — recorded calls as readable dialogue** (branch `feature/call-study`,
migration `0035` applied). Isaac studies recorded IUL and life calls to build a better sales script.
What he needs from each file is a conversation he can read line by line — "Will: … / Dennis: …" —
not a subtitle file with timestamps.

**The engine is ElevenLabs Scribe, not the Kixie Whisper pipeline, and that removes most of the
work.** `lib/whisper-transcribe-long.ts` splits audio with ffmpeg only because Whisper caps at 25MB,
and Whisper cannot separate speakers at all — which is the entire point here. Scribe takes files up
to 10 hours / 5GB in one call, diarizes natively, and runs async via webhook. No chunking, no
function timeout, no ffmpeg. It also reads the audio from a URL, so recordings never pass through
Vercel (which caps request bodies at 4.5MB anyway — hence the signed browser→Cloudinary upload
lifted from `components/admin/page-media-client.tsx`).

**The finding that justified probing the API before writing code.** Passing the `pii` entity
*category* for redaction also redacts `name` and `name_given` — verified live, it turns "Hi, this is
Will" into "Hi, this is {NAME_0}" and destroys the one thing the feature exists to produce. The
redaction list is therefore narrow and explicit. `money` and `age` are deliberately absent too: a
premium figure and a client's age are the substance of a life call, not incidental PII.

**`speaker_id` comes back as the literal strings `agent` and `customer`** when `detect_speaker_roles`
is on — undocumented, and it means the transcript reads sensibly before any naming pass runs. GPT
then proposes real names from the introductions, and a rename control fixes what it misses. Renaming
rewrites a two-entry `speakerMap`, never the turns, so a correction is instant on an hour-long call.

**The snippet library is the part that serves the actual goal.** One call's analysis is interesting;
twenty calls' rebuttals filtered to "price objections on IUL calls that closed" is how a script gets
written. Quotes are required verbatim — a paraphrase cannot be said out loud on the next call.

Verified: 71/71 offline tests (turn grouping incl. interruptions and stray attributions, rendering,
metrics, windowing, redaction policy, and 16 webhook-signature cases). Live against the real API:
diarization, role detection, and redaction — SSN and card masked, names intact. Full webhook path
against the real database: bad signature 401, stale timestamp 401, valid 200 with 5 turns stored,
duplicate delivery a no-op, GPT correctly naming Will and Dennis. Analysis on a real transcript:
price objection caught with both sides verbatim, 3/3 quotes verbatim. **Full `pnpm build` green.**

**Not yet verified, and it needs Isaac:** a real multi-hour call end to end, which needs the webhook
registered in the ElevenLabs dashboard (Developers → Webhooks → "Transcription completed" →
`/api/webhooks/elevenlabs/transcript`, HMAC) and `ELEVENLABS_WEBHOOK_SECRET` set locally and in
Vercel. It is deliberately left blank rather than holding a placeholder: an empty secret fails
loudly, a wrong one would 401 every delivery and only surface a day later via the reconcile.

**Cost:** Scribe is ~$0.22/hour of audio. The ElevenLabs allowance is ~65k credits/month at roughly
330 credits/minute — on the order of three hours of audio, shared with the video studio's voiceover
and music. `payg` bills overage rather than stopping. Worth watching the counter after the first
few real calls.

---

In progress: **CrankWheel meetings, launched from the app** (branch `feature/crankwheel-meetings`,
migration `0034` applied). CrankWheel's in-page CRM button does not render on LeadConnector custom
domains, so Isaac could only start a screen share from the browser extension while sitting on a
contact page. This moves that button into our app, where the domain is ours and the problem does
not exist.

**Two link types, because there are two different moments.** `make_noauth_link` is "meet now": the
client taps the text and is in, with no number to read back. `schedule_meeting` is a durable link
safe to send days ahead, where the handshake is the point rather than the friction. Both are minted
from the same panel, which the IUL intake form and the standalone `/admin/meet` launcher share.

**The hazard that shaped the design.** A noauth link binds to the *first session joined with it*,
and the account has one presenter. Mint a link for client A, then mint one for B and start sharing,
and A clicking their still-live link lands in **B's session** with no handshake. `truncate_older_links`
is the documented fix and is passed unconditionally, never as an option — the consequence, that only
one instant link is live at a time account-wide, is stated in the panel rather than left to be
discovered.

**No polling of CrankWheel and no new cron.** `create_hook` / `viewer_hook` are HTTPS URLs
CrankWheel GETs when the session starts and when the client joins, so the "client joined" badge is
event-driven. They are unauthenticated GETs with no signature, so the 32-char secret in the path is
the whole credential — the blast radius is deliberately two timestamps and nothing else, and an
unknown secret answers 200 rather than 404 so it cannot be used as an oracle. The post-meeting CRM
note is a QStash job fired from `create_hook`, with the existing daily reconcile as the backstop for
scheduled links (which have no hook) and hooks that never arrived.

**A surprise worth recording:** this account's links come back as `hl=es` by default, so rewriting
the viewer language matters for *English* clients too, not only Spanish ones.

Verified: 27/27 offline tests (URL parsing, session matching, note formatting in both languages);
`make_noauth_link` and `schedule_meeting` both minted and deleted against the live account; the hook
receiver stamps both timestamps against the real database and is idempotent on replay; signed-out
callers get 401 on the API and the admin page behaves exactly like its peers. **Full `pnpm build`
green.**

**Not yet verified, and it needs Isaac:** an actual meeting — link on a second device, sharing
started from the extension, badge flipping to "client joined". Hooks need a public https origin, so
this cannot happen on localhost. Also outstanding: `pnpm iul:fields` to provision the `meeting_link`
CRM field, and the two GHL workflows (`meeting_now_sent`, `meeting_scheduled_sent`). Until those
exist, "send by text" reports a clear error and the copy-link path is the working one.

---

Completed: **Document previews, and one upload path for every file** (branch
`feature/document-previews`, merged to `main`). Isaac asked that every uploaded document reach the
CRM, appear on the admin form however many there are, and show a preview where possible, without
restricting file types.

**A flaw in the previous session's work, found while doing this.** The document link uploaded each
file to Cloudinary and then **never stored the resulting `public_id`**. Every document a client sent
created an asset that was unreachable and unpurgeable, and it made previews impossible. `FileRef`
now carries `cloudinaryId`, `resourceType` and `format`, and deleting a file destroys the Cloudinary
copy too.

**One pipeline, both paths.** The agent's own uploader and the client's link now call the same
`ingestIntakeFile`: Cloudinary for a previewable copy, then the CRM's dedicated upload endpoint for
the copy the agent opens. Before this they stored different things, so whether a document had a
thumbnail depended on who had attached it.

**The bug that had to be designed around, because it fails silently.** The CRM is authoritative
about *which* files exist — it echoes the whole field back after every upload, which is exactly what
makes several documents accumulate correctly — but it knows nothing about Cloudinary. Storing its
list naively would erase the `cloudinaryId` of every file already attached and kill their thumbnails
on the *next* upload, with no error anywhere. `mergeCloudinaryMetadata` matches existing entries
back by URL; 17 tests cover it, including three uploads in a row, deletion, and files predating
previews.

**Previews.** Images and PDFs get a real thumbnail (`pg_1` for page one of a PDF — note the contrast
with the conversion allow-list, which deliberately excludes PDFs: a thumbnail of page one belongs in
a list, replacing the stored document with page one would destroy it). Anything Cloudinary cannot
draw falls back to an icon rather than a broken frame, as do files attached before today.

**The preview route is the security-sensitive piece.** Documents use `authenticated` delivery, so
something must sign a URL — and signing whatever id it is handed would make it an oracle for every
asset in the Cloudinary account, including the agent's licence images. The requested id must appear
on *this session's own* file list. Proven: the same authorized caller gets 302 for their own
document and **404 for an id they do not own**.

**No file-type restriction anywhere.** The agent's uploader carried
`accept="image/*,application/pdf"`; removed. The server enforces size and a short executable
blocklist, nothing else.

Verified: 17/17 merge, 6/6 preview signing, 3/3 authorization. **Full `pnpm build` green** — which
also retroactively clears the ESLint gate that was unproven when `feature/iul-document-capture` was
merged.

**Still unverified: the live CRM upload**, which would mean creating a real contact in the
production CRM and deleting it again. The call itself is unchanged from the one the Documents step
has used in production all along. One real upload settles it.

---

Completed: **Secure document upload link** (branch `feature/iul-document-capture`, merged to
`main`, migration `0033` applied). The same idea as the SSN/bank capture link, for the Documents step: the agent issues a
link, the client photographs a licence, a green card or whatever was asked for, and it lands on the
CRM contact beside the documents the agent uploaded themselves.

**A sibling table, not a `kind` column on `iul_secure_captures`.** The lifecycles are opposites.
That link is single use — the first submit closes it, which is right for four numbers typed once.
This one stays open until it is revoked or the application completes, because the agent rarely
knows upfront whether they need a licence, a green card, both sides of one card, or a page the
client forgot. Sharing a table would have put an `if (kind === …)` inside the single-use check that
protects an SSN link, which is the last place in this feature that should grow a branch.

**Two destinations, and they are not redundant.** Cloudinary with `authenticated` delivery — the
same footing as the agent's licence images — is what the app can render from without handing anyone
a URL that works on its own; verified that an unsigned URL is refused and only a signed one
resolves. Then the same bytes go to the contact's `attachment_other` field through the identical
helper the agent's own Documents step uses, because Isaac submits applications out of the CRM and a
document only in our database is one he has to remember to go and find.

**The reason Cloudinary is in the path at all:** a client photographing a green card on an iPhone
produces HEIC, which plenty of software will not open, and "they sent it and I cannot read it" is
the same dead end as not sending it. Cloudinary converts it to JPEG on the way through.

**The bug that conversion nearly caused:** Cloudinary classifies a **PDF as an image**, so a
blanket `f_jpg` would have silently flattened a multi-page PDF into a picture of page one — losing
pages of a document somebody needs. Conversion is narrowed to an allow-list of formats that
actually need it (HEIC/HEIF/AVIF/TIFF); everything else passes through byte-for-byte. Covered by a
test that would fail if anyone widens it.

Client page: two buttons, no form. "Take a photo" carries `capture="environment"` so the camera
opens directly rather than asking Camera-or-Files; "Choose a file" carries **no `accept`** at all,
because any allow-list shows a client a file they cannot select. Uploads run **one at a time** —
a client who picks four photos should not watch a bar and then learn the fourth failed. The page
never lists what is already on file: a forwarded link that reads back someone's identity documents
is a worse leak than the upload it was protecting.

Any file type, minus a short list of executable extensions. Nothing a client photographs is on that
list, and an endpoint that stores any executable a stranger sends is an invitation however
unguessable the token.

Verified end to end against the real database and Cloudinary: **20/20** — authenticated storage,
unsigned URLs refused, PDF not flattened, filenames made safe without becoming useless, link
lifecycle, revoke, completed-application closes it, a new link revoking the previous one,
executables and empty files rejected. Throwaway sessions and Cloudinary assets cleaned up.

**Not verified: the CRM upload leg.** Exercising it means creating a real contact in the production
CRM, which is not something a test should leave behind. The call itself is the same one the
existing Documents step already uses in production.

**Local build gate not met, merged on Isaac's explicit call.** `pnpm build` compiles successfully
and then dies in the lint/typecheck phase with `Fatal process out of memory: Zone` — five attempts
across 3/4/6 GB heaps, cold and warm cache. The cause is the machine, not the code: ~1.3 GB free of
7.9 GB, with Chrome, Edge and VS Code holding most of it. Asking V8 for a heap the OS cannot back
turns the clean OOM into an access violation, which is what made this look like a code fault at
first. `tsc --noEmit` passes on the final state and compilation succeeds; **ESLint is the one gate
never proven** — there is no standalone `eslint` binary in the project and `next lint --file` drops
into an interactive setup prompt. Watch the Vercel deploy, which builds with far more memory.

**Pending from Isaac:** `pnpm iul:fields` to create the "Document Capture Link" field (until then
copy-link works and send-by-text returns a clear error), and a GHL workflow on the tag
`iul_document_capture_sent`. Its own field and tag deliberately — both links can be live at once,
and a workflow texting "the link" would have no way to know which one it meant.

---

Completed: **Secure link gets its own unbranded preview card** (branch `feature/secure-link-og`,
merged to `main`).
Isaac wanted the capture link to unfurl with his own artwork, deliberately as a utility page — no
branding, no product, no mention of insurance.

**The page previously had no Open Graph on purpose**, with a comment arguing a preview card would
put "send us your SSN" into a chat thread anyone could read. That reasoning was sound but the
conclusion did not hold: a page with no OG tags still unfurls, because WhatsApp and iMessage fall
back to `<title>` and the meta description — and the old title was
"Send Your Details Securely | Isaac Plans Insurance" with a description naming both the SSN and the
bank details. So the choice was never "card or no card", only what the card would say. The new copy
is strictly less revealing than what was already shipping.

Now: **"Secure Information" / "A private, encrypted link to send your information safely."** and the
Spanish equivalent, with Isaac's per-language artwork. No `siteName` (its only job is branding), and
no `og:url` or canonical — both would echo the tokenised URL into the page body and every preview
cache, and a canonical is meaningless when each link is unique. `noindex` and `no-referrer` stay.

**The Cloudinary transform is pinned to JPEG**, not `f_auto`. Measured on these exact images: a
modern `Accept` header gets a 50 KB WebP, a crawler sending a wildcard gets a 72 KB JPEG — two
derived assets, two cold-start transcodes, and a blank card on any crawler that advertises WebP but
cannot render it in a preview. `f_jpg,q_auto:good,w_1200,h_630,c_fill` gives every recipient the
same 72 KB file. Same reasoning as `HERO_VIDEO_TRANSFORM`. Size matters independently: the sources
are 1.5 MB PNGs and WhatsApp demotes a link to a small thumbnail above roughly 600 KB. The
1731×909 originals are within a rounding error of the 1.91:1 card ratio, so nothing is cropped.
Both derived images are warmed and serving from CDN in under 0.22 s.

Two things verified rather than assumed:

- **A preview fetch does not mark the link opened.** `openedAt` is stamped by the client page's own
  call to the capture API, which only runs in a browser, so a crawler rendering no JavaScript never
  reaches it. Checked against the real database: HTML fetched, `og:image` present, `openedAt` still
  null. This matters because the agent's panel reads "opened" as "the client is looking at it now".
- **Clerk does not intercept crawlers in production.** In dev, a crawler `User-Agent` plus
  `Accept: text/html` gets a 307 to a Clerk handshake (`__clerk_hs_reason=dev-browser-missing`),
  which would break the preview entirely. That reason is development-instance-only; confirmed
  against live production, where the same crawler request to a public page returns 200 with OG tags
  intact.

Noted, not changed: `OG_IMAGE_TRANSFORM` in `lib/page-media/cloudinary-urls.ts` still uses `f_auto`
and has the same crawler problem. It is only read by the admin page-media upload route, which bakes
the transform into the stored URL at upload time — so changing the constant would not fix images
already uploaded, exactly the trap the hero-video work hit.

---

Completed: **Secure capture links ask for only what is missing** (branch
`feature/scoped-secure-capture`, merged to `main`). Isaac often already holds half of this — the client read their
bank details off a cheque but went quiet at the SSN, or the reverse. Sending a form that demands
both again means asking someone to retype a number the agent already has correct, which is exactly
how a correct value becomes a wrong one.

Three named scopes — **both / SSN only / bank details only** — chosen over Isaac's suggested pair
of checkboxes because two checkboxes have four states and one of them means "ask the client for
nothing", which is a link that wastes a phone call. The set of useful requests is genuinely three,
so it is modelled as three, as a `ChoiceCard` radiogroup that costs a glance rather than a decision.

**No migration.** `iul_secure_captures.field_keys` already existed as a per-link frozen snapshot of
what a link may write — added so a later code change could not widen a link already sitting in
someone's text messages. Scoping is just letting the agent choose what goes into it, which means
the narrowing is enforced by the same mechanism that was already the security boundary: an SSN-only
link physically cannot write an account number.

Where the work actually was, none of it in the picker:

- **`validate()` in the client PATCH route required all four fields**, so a scoped link would have
  been unsubmittable. It now validates only the keys in the frozen snapshot — plus an explicit
  guard rejecting an empty snapshot, because "validate whatever turns up" would let a link close
  having collected nothing at all.
- **The agent's poll masked all four fields regardless of scope.** With a bank-only link out, the
  agent typing the SSN themselves would watch it turn into dots and get told "the client replaced
  what you typed" — which never happened. Masking is now scoped to the live link's keys. Sessions
  that never had a link keep the old behaviour, so nothing unrelated shifts.
- **The CRM note hardcoded "SSN and bank details" and listed all four fields.** A note claiming an
  SSN arrived on a bank-only link is worse than no note: the agent stops chasing the thing still
  missing. It now names what actually landed.
- The client page renders only the fields asked for, and the intro says which — a client promised
  one question and shown four is the reason they hesitated in the first place.

Verified end to end against the real database and a running server: **19/19 checks** — scope
round-trips, snapshot contents, the GET the phone renders from, scoped submissions accepted,
out-of-scope keys silently dropped rather than stored, incomplete submissions still rejected, and
single-use still closing the link. Screenshots confirm all three scopes render correctly. Throwaway
sessions cleaned up.

One test expectation was wrong rather than the code: `isValidSsn` is a length check by design,
since the field also accepts ITINs, so `111111111` is accepted. Left as is — tightening it risks
rejecting a legitimate ITIN.

Still unverified: the **agent-side panel**, which needs a Clerk admin session and cannot be
exercised headlessly — the same gap as the original secure-capture work.

---

Completed: **Routing lookup runs on free Fed data, no provider** (branch
`feature/local-ach-directory`, merged to `main`). Isaac asked why the lookup needed a paid API
when Google answers "what is the Bank of America routing number for Texas" for free. Investigating
it changed the decision, so the answer is worth keeping.

**Paying would not have fixed his example.** The Fed's directory carries a state for every
institution, but it is the bank's *administrative* address. Measured against the real file: 103 of
Bank of America's 106 routing numbers say Virginia, 83 of Wells Fargo's 86 say Minnesota, all 70 of
Capital One's say Virginia, all 44 of U.S. Bank's say Minnesota. Searching that data for
"Bank of America" + "Texas" returns nothing useful — and every paid routing-search API is built on
the same file. Google answers because sites assemble those tables from each bank's own
customer-service pages, which is a different source entirely.

**And the key was never premium anyway.** `API_NINJAS_KEY` was on the free tier, the search
endpoint is premium-only, so `providerUnavailable` latched on the first call and the panel hid
itself. The feature did not exist in production while looking present in the code — the failure
mode that removing the provider was meant to end. `API_NINJAS_KEY` is now unused and can come out
of `.env` and Vercel.

What replaced it:

- **`lib/iul-intake/data/ach-directory.generated.ts`** — the FedACH participant directory, 16,592
  institutions, embedded as gzip+base64 (187 KB gzipped, 250 KB of source). Embedded rather than
  read from disk on purpose: a data file has to be named in `outputFileTracingIncludes` for every
  route that reads it, and a route added later that forgets the entry breaks in production only.
  Regenerate with `pnpm build:ach-directory`; 1,606 retired numbers (merged banks carrying a
  replacement number) are dropped so a dead number can never be suggested.
  Vintage is 2018-12-04 — the last public release, since the Fed moved the bulk file behind FedLine.
- **`lib/iul-intake/data/bank-state-routing.ts`** — 250 hand-verified numbers across 26 big banks,
  the part the Fed file structurally cannot answer. Two gates, both of which rejected real published
  numbers rather than being decoration: the ABA checksum caught `081000033` (published as Bank of
  America Missouri, simply wrong) and directory presence caught `064103707` (published as U.S. Bank
  North Carolina, absent from the Fed entirely). A third caught `122000496`, added by hand as
  Comerica Arizona and actually MUFG Union Bank. `pnpm check:ach-directory` re-runs all of it.
- **`lib/iul-intake/ach-directory.ts`** — replaces both `routing-lookup.ts` (paid search) and
  `bank-lookup.ts` (free reverse lookup); both files are gone, and with them the last third party
  that saw any part of a client's bank details. 51 ms to inflate and index on cold start, ~1 ms per
  search after.

**The 84% that makes free data good enough:** 8,842 of 10,520 institution names register exactly one
routing number, so for regional banks and credit unions the state is irrelevant and the answer is
confident whatever state the client names. Verified end to end — Randolph Brooks TX, Suncoast FL,
Langley VA, Security Service TX all resolve to a single correct number, and Bank of America Texas
now returns `111000025`, which is both Isaac's original example and a number the old free reverse
provider could not find at all.

Results are labelled `curated` / `single` / `candidates`, because "this is the number" and "one of
these three is the number" are different things to say out loud to a client. Nothing is ever
auto-filled: the client confirms against their own cheque or app, which is the only verification
step the feature has.

---

In progress: **IUL intake — Final Expense look, SSN moved, secure capture link, routing lookup**
(branch `feature/iul-intake-restyle-secure-capture`). Isaac fills this form while the client
watches over a video call, which is the premise behind all four changes.

- **The look.** The visual language that made the Final Expense wizard readable — 2px borders,
  generous radii, 18px values, brand-coloured focus, tappable choice cards — moved out of that
  1652-line component into `components/intake-ui` and both forms import it. The six class strings
  are byte-identical to what was there (verified against `git HEAD` by comparing the extracted
  values), so FE renders unchanged. IUL keeps its **step structure** — this is a restyle, not FE's
  one-question-per-screen flow — and uses a middle-density `FIELD_INPUT`, because at FE's exact
  `px-5 py-4 text-lg` the 18-field personal step runs ~2500px and the agent scrolls *more*.
- **SSN moved** from step 1 (eighth question a client ever sees) to the top of the last step,
  retitled "Payment & sensitive info". No migration — same jsonb key; validation, CRM mapping and
  encryption all derive their key lists from the section list.
- **Secure capture link** (`iul_secure_captures`, migration `0032`): the agent issues a one-shot
  link, the client types SSN + routing + account + type on their own phone, and the agent's screen
  fills with the last 4 digits within ~3s. See the commit body for the full concurrency story; the
  short version is that the poll hands the agent **masks**, which makes every later autosave a
  no-op through the existing merge, plus a 15s server grace window and a focus guard.
- **Routing-number lookup** (`API_NINJAS_KEY`): bank name + the state the account was **opened**
  in → candidate ACH numbers, which Isaac reads back for the client to confirm. Suggests, never
  auto-fills — a wrong routing number is a failed draft and a lapsed policy.

Bugs fixed in the blast radius: `routingNumber` had no `maxLength` and no validator (the only line
of business without one — now capped at 9 with an ABA checksum, verified against real bank
numbers); the SSN rendered as raw `123456789` (now `123-45-6789` with a live digit counter); and
sensitive fields defaulted to **visible**, which is the wrong default when a client is watching the
screen share.

**Applied already:** `pnpm db:migrate` (migration 0032) and `pnpm iul:fields` (created the CRM
field `IUL Intake - Secure Capture Link`, id `gxdgRe5RV1nCFyb6YxUe`).

**Pending from Isaac:**
1. A **GHL workflow** keyed on the tag `iul_secure_capture_sent` that texts
   `{{contact.iul_secure_capture_link}}`. Until it exists, "copy link" works and "send by text"
   returns a clear error. There is no direct SMS API in this repo — GHL does the sending.
2. **`API_NINJAS_KEY`** in `.env` (premium tier). Without it the routing-lookup panel does not
   render and the form behaves exactly as before.
3. Manual verification of the **agent-side** capture panel, live poll and grace window — they
   require a Clerk admin session, so they could not be exercised headlessly. The client-side half
   was verified end to end against the real database.

---


In progress: **Pinned hero video format, site-wide** (branch `feature/hero-video-pin-format`) —
the same Cloudinary cold-start fix applied to `/agent-crm`, now applied to every hero video on the
site, starting from the Spanish Final Expense apply hero Isaac asked about.

`lib/page-media/cloudinary-urls.ts` `HERO_VIDEO_TRANSFORM` was
`f_auto,q_auto,vc_auto,w_1280,c_limit` — chosen so modern browsers got VP9/AV1 and older ones
H.264. Sound for a short clip, wrong for a hero: Cloudinary derives a separate asset per browser
family and transcodes each on the first request for it. Measured on the 11-minute FE apply hero:
Chrome got `webm; vp9` at 30.4 MB (etag `bff9e3ec`), Safari on iPhone `mp4; hvc1` at 37.7 MB (etag
`5ad46c02`). Two files, two cold starts, above the fold. Now `f_mp4,vc_h264,q_auto:good,w_1280,c_limit`.

**The part that nearly got missed:** an override saved in /admin/hero stores the FULL delivery URL
with that day's transform baked in, so changing the constant fixes the built-in defaults and
silently skips every video Isaac actually uploaded — exactly the ones most likely to be cold. The
`final-expense/main/hero/es` override was still on `f_auto,q_auto,w_1280`. `parseMedia` now runs
stored video URLs through `withPinnedVideoTransform`, so old and new overrides normalise on read
with no data migration. Its segment detector is an allow-list of Cloudinary parameter prefixes,
not a "letters then underscore" test, because the naive version eats a folder called `my_videos`
and turns a working URL into a 404 — covered by a case in the throwaway check.

Verified after warming: both FE videos return an identical ETag, byte count and content-type to
Chrome, iPhone and Android, every request under 0.12 s.

`pnpm warm:media` now covers page-media too — it reads every hero cell's live media (override when
set, default otherwise) straight from the database, so an admin upload is warmed without anyone
maintaining a second list. It runs with `--conditions=react-server` so a plain script can import
the real `settings.ts` (which pulls in `server-only`) instead of a driftable copy of it. Current
run: 36 assets, all generated and CDN-served.


In progress: **Agent CRM affiliate page** (branch `feature/agent-crm-affiliate`) — a shareable
page at `/agent-crm` (same slug in both languages) that Isaac sends to other insurance agents to
promote his Agent CRM affiliate link, `https://www.agent-crm.com/?fpr=isaacplans`.

Aimed at producers, not clients, so it deliberately looks nothing like the site's lead funnels:
dark hero, no quote form above the fold, and the primary action is an outbound link rather than a
capture. Full site header and footer stay on for credibility.

- **`lib/agent-crm-affiliate.ts`** — the affiliate URL, the per-language walkthrough video, the
  per-language OG card, and a small standalone YouTube/Vimeo/direct-file URL parser. Every piece
  of creative that lands later is a one-line constant here rather than a literal in the page.
  The affiliate URL is used **verbatim, with nothing appended**: `fpr` is the FirstPromoter
  referral parameter, no per-button UTM would ever surface in that dashboard, and the one link
  that pays must not carry avoidable risk.
- **`components/agent-crm/agent-crm-cta.tsx`** — every "Start with Agent CRM" button. Analytics
  fire without intercepting the click, so a blocked or slow pixel can never eat the referral.
  `placement` (hero / under_video / bonus / final) rides on the event, not the URL.
- **`components/agent-crm/agent-crm-video.tsx`** — three states: a designed "coming soon" frame
  while `url` is null (not a dead play button), a click-to-play facade once a URL is set, then the
  real player. Same reasoning as the blog hero: an iframe on load would drop several hundred KB of
  third-party JS into the LCP path for visitors who never press play.
- **`components/agent-crm/agent-crm-lead-form.tsx`** + **`app/actions/agent-crm-affiliate.ts`** —
  the quieter "ask me anything first" capture below the FAQ, for the agent who reads everything
  and still isn't buying software today. Writes its own contact with source `agent_crm_affiliate`
  and tag `agent-crm-affiliate`, deliberately **not** through `/api/create-contact`: that route
  fires the consumer workflows, and an agent asking about a CRM must never land in a
  "thanks for your health insurance inquiry" sequence.
- FAQPage JSON-LD, per-language `og:image` / canonical / hreflang, and the FTC affiliate
  disclosure on the page itself.

- **Free trial** (branch `feature/agent-crm-free-trial`): every account gets 14 days free, which
  is the page's strongest lever, so it leads rather than hiding in the FAQ. All five CTAs read
  "Start my 14-day free trial", the `og:description` opens with it in both languages, and a
  dedicated emerald "No risk" band sits directly after the walkthrough — an agent who just watched
  the video has exactly one question left, and it is what this costs to find out. Emerald rather
  than brand blue so it reads as a separate promise from the "why through my link" card below it.
  The third card is the one that matters commercially: book the setup call *inside* the trial, so
  the fortnight is spent judging a configured system instead of an empty account.
  Copy deliberately never claims "no credit card required" — that was not established, and it is
  the one trial claim that damages trust if wrong. Everything written is true either way.

- **Spanish walkthrough + price** (branch `feature/agent-crm-video-and-price`): the hero-media slot
  now holds either a video or a still, per language, via `AgentCrmHeroMedia` in
  `lib/agent-crm-affiliate.ts`.
  - **ES** plays the real 8m 06s walkthrough. The master is a 493.9 MB screen capture at
    1994×1080, so it is delivered as `w_1600,c_limit,f_auto,q_auto` → 40.7 MB, a 92% cut.
    Measured, not guessed: `w_1280` gives 32.1 MB and `q_auto:eco` 27.3 MB, both rejected because
    this is a recording of a CRM and downscaling a 1994 px capture softens exactly the small UI
    text somebody pressed play to read. Verified in a real browser — zero video elements before
    the click, then playing at `readyState 4`, `seekable` across the full 486.5 s immediately
    (faststart MP4, so viewers can scrub without downloading it) and buffering ~44 s ahead rather
    than pulling 40 MB up front. Poster is the Spanish card, so the slot is branded before play,
    and the caption states the runtime, which lifts play rate.
  - **EN** has no clip yet, so the slot renders the English card as a plain still with **no play
    button** — a dead play control is worse than no control. Its section copy was rewritten to
    match: "See it before you buy it / a tour of the exact system" would be a broken promise over
    a static image, so English reads "A look inside / This is what you're actually getting", and
    the hero's secondary button says "See what you get" rather than "Watch the walkthrough".
    When the English clip lands, set `videoUrl` in `AGENT_CRM_MEDIA_EN` and put that wording back.
  - **$97** appears in four places — trust row, the trial card ("if you stay, it's $97 a month"),
    the bonus note, and the "does it cost more through your link" FAQ. Naming the price inside the
    trial block matters: a free trial with an unstated price after it reads as a catch. The
    framing throughout is that the price is identical either way, so going direct means paying the
    same $97 and getting none of the setup call.
  - Same `autoPlay` correction as the blog player: the `<video>` sits behind `started`, so
    playback had depended on React committing before the frame callback rather than on the
    browser. ES uses a native file, so this is the path that actually runs.

- **Standard form + guaranteed video availability** (branch `feature/agent-crm-standard-form`):
  - The capture form was rebuilt on the site's shared lead-form pattern rather than its own
    bespoke one: `PhoneInput` normalising to E.164, the SMS and marketing consent checkboxes
    (which the first version lacked — that is the TCPA opt-in record), localized privacy/terms
    links, and the same field/error styling as `health-alternative-lead-form`.
  - It now posts through `/api/create-contact` like every other form, added there as a
    first-class `agentCrmData` lead type: `lead_source_details`, consent capture, locale tags,
    duplicate-safe creation, and the tags applied on the duplicate-merge path too. Tagged
    `agent_crm_affiliate` + "Agent CRM Affiliate Lead", and its note opens by stating the contact
    is a fellow agent, not a client — that is what keeps a recruit out of an insurance sequence.
    Excluded from the generic notification workflow like every other specialty lead, but with a
    deliberate difference: `AGENT_CRM_WORKFLOW_AGENT_CRM_AFFILIATE` **falls back** to the
    notification workflow when unset, because a recruit with no automation at all is a silent
    lead. Meta CAPI stays off for it by construction — the helper only fires when the client
    passes a pixel `eventId`, and non-ads forms don't, so agent recruits can't skew the
    insurance-Lead optimisation.
  - **Video format is now pinned, and this matters.** `f_auto` was deriving a separate asset per
    browser family — measured: VP9 WebM for Chrome/Firefox/Android (31.5 MB), HEVC MP4 for Safari
    on iPhone (38.7 MB), and an H.264 MP4 for Save-Data clients that was caught mid-transcode.
    Each is generated on the first request that asks for it, from a 493.9 MB master. Warming the
    page in Chrome would have done nothing for the first iPhone visitor. Pinned to
    `f_mp4,vc_h264,q_auto:good` so exactly one derived asset exists; verified identical ETag,
    size and content-type across Chrome, Firefox, Safari (iPhone/Mac), Android, Samsung
    Internet, Save-Data and iOS 12, every one answering in under 0.3 s from CDN.
  - `pnpm warm:media` (`scripts/warm-cloudinary-media.ts`) generates every derived asset ahead of
    visitors and reports size and response time. Its URL list is derived from the same constants
    the page renders from, so it cannot go stale against production. Run it after changing a
    transformation or swapping a video. Images still use `f_auto` and can derive a webp variant on
    first request — harmless at 0.1–0.2 MB, unlike a 40 MB video.

**Pending from Isaac:** the English walkthrough clip; whether the trial requires a card at signup
(if it does not, saying so is worth another lift); confirmation that $97 is monthly — it is
written as "$97/month", which is the natural reading, but it is a price on a public page; and
whether to create a dedicated GHL workflow for `AGENT_CRM_WORKFLOW_AGENT_CRM_AFFILIATE` (until
then recruits ride the notification workflow).

**Known issue:** the EN/ES OG share cards Isaac supplied read "Agency CRM"; the product is "Agent
CRM". Flagged, not yet resolved — they are live on `main`.

---

In progress: **Blog featured video** (branch `feature/blog-featured-video`) — a blog post can now
carry a video URL alongside its featured image. The image stays the canonical artwork everywhere
it already is (listings, search, `og:image`, newsletter, JSON-LD); the video only replaces it in
the hero slot of the post page itself, with the image serving as its poster frame.

- **Studio**: new collapsible `featuredVideo` object on `post` — a **Video URL** (YouTube, Vimeo,
  or a direct `.mp4`/`.webm`/`.mov`, Cloudinary included; https only, validated against the same
  parser the page renders with) and an **Orientation** radio (landscape 16:9 / vertical 9:16 /
  square 1:1). Nothing is uploaded to Sanity — the clips already live on YouTube or in Cloudinary.
- **`lib/blog-featured-video.ts`**: dependency-free URL parser shared by the schema and the page,
  so validation and rendering can't drift. Unparseable URL → null → the page falls back to the
  plain image, so a bad link can degrade the hero but never blank it.
- **`components/blog-featured-video.tsx`**: click-to-play facade over the poster. The embed only
  mounts on click, so a video post costs the same on first paint as an image post instead of
  pulling ~800 KB of YouTube JS into the LCP path for readers who never press play.

Verified:
- **Parser** — 42 cases through a throwaway harness: every YouTube shape (`watch?v=`, `youtu.be`,
  `/shorts/`, `/embed/`, `/live/`, `m.`, `-nocookie`, extra params), Vimeo including the unlisted
  hash in both its path and `?h=` forms, and Cloudinary video URLs that carry no file extension
  once a transformation is applied. Correctly rejects `http:` (mixed content), `javascript:`,
  channel pages, Cloudinary *image* URLs, and empty input. `isSupportedBlogVideoUrl` agrees with
  `parseBlogVideoUrl` on every case, so the Studio cannot accept a link the page would drop.
- **The LCP claim holds** — with a video set, the initial HTML carries **0 `<iframe>` tags** and
  **0 bytes of YouTube JS**; the embed URL appears only as a serialized prop in the RSC payload.
- **Both orientations render** — landscape full-width 16:9, vertical constrained to 420px and
  centered, posters cropped to 1600×900 and 720×1280 to match each player's shape.
- **No regression** on existing posts: the diff rewrote the featured-image branch, and a post
  without a video still renders its hero image identically.
- Fixed while verifying: `start()` carried a comment copied from `components/media/
  hero-video-player.tsx` claiming the `<video>` is already mounted. It is not — here the element
  sits behind `started`, so autoplay depended on React committing before the frame callback
  rather than being guaranteed. The element now carries `autoPlay`, with the `play()` call kept as
  a caught fallback.

**Not yet exercised end to end:** no post has `featuredVideo` set, so a real clip has never played
on a live page. The video path was verified by injecting a URL locally and reverting. Pasting a
video link into any post in the Studio is the remaining check.

---

In progress: **Apply pages, shared intake engine, and admin-editable hero media (image or
video)** — a three-phase feature. Approved plan saved at
`C:\Users\isale\.claude\plans\i-need-to-do-sleepy-lagoon.md`.

Closes three gaps at once:

1. Only 3 of 8 lines of business have an `/apply` page (ACA, IUL, Final Expense). The other five
   — short-term-medical, dental-vision, hospital-indemnity, life-insurance, health-alternative —
   have no apply page, no intake, and no "Ready to apply now?" CTA on their main page.
2. The intake system is copy-pasted per line of business (~35 files each; the three existing ones
   are 95% identical). Cloning it five more times would mean ~175 files and eight copies of every
   future fix.
3. Hero media is only admin-editable on the five `get-covered` ads funnels, and only as a still
   image. Isaac is standing up a video recording studio and wants to drop a video into any main
   or apply hero — or keep/swap the photo — from the admin dashboard.

**Phase 1 — Apply pages + CTAs** (branch `feature/lob-apply-pages`): a new client-safe LOB
registry at `lib/lob/registry.ts`; collapse the six byte-identical `*-apply-cta.tsx` /
`*-apply-hero-button.tsx` components into two parameterized ones (16 copies avoided); five new
`/<lob>/apply` + `/<lob>/apply/start` pages cloned from `app/[locale]/aca/apply/page.tsx`; ten
message files registered in `i18n/request.ts`; ten `pathnames` entries (`apply` → `aplicar`);
`ctaSecondary={<LobApplyHeroButton …/>}` on the five main LOB pages.

**Phase 2 — Shared intake engine** (branch `feature/intake-engine`): `lib/intake-core/` ported
from the ACA vertical but config-driven, plus `lib/intake-configs/<lob>.ts` ×5 (one shared
"ancillary" field set for STM/dental/hospital/health-alternative, a separate life-insurance set
with beneficiaries and health questions). **One** new `intake_sessions` table with a `lob`
discriminator instead of five tables; one `app/api/intake/[lob]/**` route tree; generic
`components/intake/*` and `hooks/use-intake-autosave.ts`; a generic
`scripts/create-intake-fields.ts <lob>` writing IDs to a committed JSON instead of regex surgery
on a TS file. ACA/IUL/FE are deliberately **not** migrated — they keep working untouched.

**Phase 3 — "Page Media"** (branch `feature/page-media`): generalize `lib/ads-images/` →
`lib/page-media/` over three surfaces per LOB (main / apply / ads) × hero + OG × en/es, and add
video. No DB migration — it keeps using the generic `app_settings` table, and the `ads` surface
keeps emitting today's exact keys so existing overrides survive. Hero media becomes
`{type:"image"} | {type:"video", posterUrl, playback:"loop"|"click"}`, rendered by a new
**server-component** `components/media/hero-media.tsx` using a plain `<video>` — deliberately not
`next-cloudinary`'s video.js-based `CldVideoPlayer`, which would add a large client bundle to
pages whose LCP costs ad money. Video uploads go browser→Cloudinary directly with a signed
request (Vercel's 4.5 MB body cap makes proxying impossible) with an XHR progress bar.
Also fixes two live bugs: `app/actions/ads-images.ts:11`'s hardcoded `VALID_LOBS` (so "Use
default image" currently fails for Life Insurance and Health Alternative) and the
one-query-per-row admin read.

**All three phases are implemented and build clean** (`pnpm build`, `tsc --noEmit`), on branch
`feature/lob-apply-pages`. Not yet committed.

Verified:
- **Phase 1** — all 16 apply routes compile; the 10 new URLs return 200 in both locales with zero
  `MISSING_MESSAGE`; the "Ready to apply now?" button is on all 8 main pages with correctly
  localized hrefs.
- **Phase 2** — apply → start 307s with the device cookie set; resume-by-device returns the same
  token instead of duplicating; autosave writes and flips status to `in_progress`; a real Agent CRM
  contact is created lazily on the first save carrying an email/phone; SSN comes back masked
  (`•••••6789`) and is `enc:v1:…` at rest; **echoing the mask back preserves the real value**
  (confirmed by decrypting from Postgres). Security: a Dental token via the Life route 404s, an
  unknown line 404s, a link opened on a second device gets `403 claimed_elsewhere`, the agent
  dashboard is blocked signed-out, the admin API 401s. A config validator confirms complete
  bilingual labels, correctly prefixed slugs, no cross-line collisions and resolvable `showIf`
  targets across all 5 configs (290 fields, 218 CRM slugs).
- **Phase 3** — a legacy `aca_get_covered_hero_url_en` row written in the old module's format is
  read by the new one and renders on the live page (the no-migration claim, tested). Video renders
  correctly in both modes: loop emits `autoPlay muted loop playsInline aria-hidden` +
  `motion-reduce:hidden` with a poster sibling on `motion-reduce:block`; click emits `controls`
  with a poster and no autoplay. The `so_0` poster and `f_auto,q_auto,w_1280` video URLs both 200
  from Cloudinary. With no override, every page falls back to its original image.

**Open items:**
- **CRM fields are not provisioned.** `pnpm intake:fields --all` must run against production Agent
  CRM before intake sync writes real values — 218 custom fields across the five lines (~44 each,
  in line with ACA's existing ~60). Worth reviewing the field sets in `lib/intake-configs/` first;
  GHL slugs are awkward to rename after creation.
- `INTAKE_DEFAULT_OWNER_USER_ID` is set in Vercel and `.env`; the optional per-line overrides
  (`STM_DEFAULT_OWNER_USER_ID` etc.) are unset and fall back to it, which is the intended default.
- Migration `0031_lumpy_mentor.sql` (`intake_sessions`) is applied locally; **still needs
  `pnpm db:migrate` on production.**
- The intake dashboards' signed-out redirect target (`/${locale}/sign-in?…`) is not a real route —
  an inherited quirk shared with all three original dashboards, not introduced here.
- Apply-page hero photos reuse each line's main-page photo as a placeholder; all are now swappable
  from `/admin/hero` without a deploy.

## Prior feature

Last completed: **Final Expense — Self-Apply Intake + Agent Dashboard**, merged to main from
`feature/final-expense-apply`.

Adds a third self-serve intake pipeline (alongside IUL and ACA): `/final-expense/apply` →
Clerk sign-up → `/final-expense/apply/start` → `/final-expense/intake/[token]`, plus an agent
dashboard at `/final-expense/intake` to create/manage sessions ("the workflow page"). Backend
(session table, field-catalog DSL, AES-256-GCM encryption, autosave, CRM sync) mirrors
`lib/iul-intake/*`/`lib/aca-intake/*` exactly. Scope is deliberately lite — no
tobacco/health/hospitalization questionnaire, single-person only (no owner-vs-insured
branching) — just name/contact, DOB/gender, SSN with a graceful no-SSN path, address, mother's
maiden name, treating physician, and a medication picker backed by NIH's free RxTerms API (drug
name autocomplete) + a static curated condition list (usage/"what's it for").

The client-facing wizard UI is intentionally **not** a copy of IUL/ACA's dense multi-field
stepper — after reviewing Ethos reference screenshots, it's a one-question-per-screen animated
flow (thin progress bar, icon-illustrated selectable cards, sticky disabled→active Next button,
`framer-motion` transitions — already a dependency). The agent dashboard/read-only view stay in
the existing denser style.

Two existing FE success screens (`final-expense-get-covered-funnel.tsx`'s "done" phase,
`final-expense-lead-form.tsx`'s SUCCESS state) get a new "Apply now" CTA pointing at
`/final-expense/apply`, mirroring exactly what ACA did in `aca-get-covered-funnel.tsx:592`.

**Implemented.** New: `lib/fe-intake/*` (fields/schema/validation/encryption/ghl-field-ids/
server/ui-strings/types/share-url), `lib/fe-intake-api.ts`, `hooks/use-fe-intake-autosave.ts`,
`app/api/fe-intake/**` (list/create, `[token]` GET/PATCH/DELETE, complete/reopen/reset/send-link,
`medications/search` — proxies NIH's free RxTerms Clinical Table Search Service, keyless),
`scripts/create-fe-intake-fields.ts` (`pnpm fe-intake:fields`), `fe_intake_sessions` Drizzle
table + migration `0018_plain_sleepwalker.sql`, `components/final-expense-apply-cta.tsx`,
`components/fe-intake/{intake-form,intake-dashboard,client-view,intake-breadcrumb}.tsx`, pages at
`/final-expense/apply(/start)` and `/final-expense/intake(/[token](/view))`, i18n routing entries
(ES: `/gastos-finales/aplicar`, `/gastos-finales/admision`), `messages/{en,es}/final-expense/
apply.json`, `FE_APPLY_HERO_IMAGE` in `lib/get-covered-fast/constants.ts` (reuses the existing FE
get-covered EN hero photo as a placeholder).
- **Verified**: `pnpm tsc --noEmit` and `pnpm build` both clean — all 5 new routes compiled
  (confirmed in the build's route manifest). Dev-server + headless-Chrome screenshots confirmed
  `/en/final-expense/apply` and `/es/gastos-finales/aplicar` render correctly (hero, badge,
  4-benefit grid, 3-step "how it works," secure note, CTA button) with no `MISSING_MESSAGE`
  errors. Confirmed `/final-expense/apply/start` 307-redirects a signed-out visitor back to
  `/final-expense/apply` (Clerk-gated, no session yet). Confirmed `/final-expense/get-covered`
  and `/final-expense` still load cleanly after the CTA edits. **Not verified live** (Clerk-gated,
  same reasoning as every prior LOB's self-apply flow): the actual one-question intake wizard at
  `/final-expense/intake/[token]` and the agent dashboard at `/final-expense/intake` — both
  require a real Clerk session; verified by careful code review instead, consistent with how
  `/admin/hero` and the ACA/IUL intake forms were verified when first built.
- **Known open items**: GHL custom fields not yet provisioned (`pnpm fe-intake:fields` needs to
  run against production Agent CRM before CRM sync writes real values — currently all blank in
  `lib/fe-intake/ghl-field-ids.ts`); new env var `FE_INTAKE_DEFAULT_OWNER_USER_ID` needs setting
  in Vercel (mirrors `ACA_DEFAULT_OWNER_USER_ID`/`IUL_DEFAULT_OWNER_USER_ID`); `FE_APPLY_HERO_IMAGE`
  is a reused placeholder photo, swappable anytime; the intake dashboard/view pages' unauthenticated
  redirect target (`/${locale}/sign-in?...`) doesn't actually exist as a route in this app — an
  inherited quirk copied verbatim from the ACA/IUL dashboards (which have the same latent 404 for
  a signed-out direct visit), not something introduced or fixed here; migration
  `0018_plain_sleepwalker.sql` needs `pnpm db:migrate` on production.
- Merged to main. Still-open items carried into the Phase 2 work above: GHL custom fields for FE
  were never provisioned (`pnpm fe-intake:fields`), `FE_INTAKE_DEFAULT_OWNER_USER_ID` is unset in
  Vercel, and the intake dashboards' signed-out redirect target (`/${locale}/sign-in?…`) is not a
  real route in this app — a latent 404 shared by all three existing dashboards.

Before that: **Health Coverage Alternative** (8th LOB, `feature/health-alternative-lob`) and
**Life Insurance** (7th LOB, `feature/life-insurance-lob`) — both in History below.

## History

- 2026-09-29: **Delaware license preview fix + duplicate-doc hardening** (branch
  `fix/license-preview-duplicate`). The uploaded Delaware license would not preview on
  `/admin/agent-licenses` even though the image was in Cloudinary.
  - **Two `agentLicense` docs existed for Delaware.** `agentLicense-de` (from the upload route,
    `licenses/de-1790698012325`, authenticated delivery) and a hand-made Studio doc
    `7a06a858-…` with a *full Cloudinary URL* pasted into `cloudinaryPublicId`.
    `LICENSE_PUBLIC_ID_QUERY` used a bare `[0]` with no ordering, so Sanity's default `_id`
    ascending sort put `7a06a858-…` first. `fetchAgentLicenseImage` then handed that URL to
    `cloudinary.url()` as a public ID, every candidate 404'd, and the proxy returned 502.
  - **Fixed the data**: deleted the stray doc. Its Cloudinary asset (`SDSDGSD_hptroy`) was a real
    license on *public* `upload` delivery — confirmed reachable unauthenticated — violating the
    `agentLicenseType` invariant that license images stay on authenticated delivery. Deleted with
    `invalidate=true`; origin 404s, but the edge copy carries
    `immutable, max-age=2592000` so it may persist at Fastly for up to 30 days.
  - **Fixed the code**: `| order(_updatedAt desc)[0]` so the newest write wins instead of an
    arbitrary `_id` sort, plus schema validation rejecting a URL in `cloudinaryPublicId` so the
    same paste fails loudly in Studio rather than silently breaking the proxy.
  - **Still open**: the `agent-licenses` tag has the same no-webhook gap states had —
    `/api/revalidate/iul` busts it but its Sanity webhook
    (`_type in ["iulPresentation","agentLicense"]`) was never confirmed configured.

- 2026-09-29: **Licensed-state revalidation + code-less state guard** (branch
  `fix/states-revalidation`). Delaware was added in Sanity and never appeared in the
  `/admin/agent-licenses` license picker. Two causes, both now fixed.
  - **The picker builds each option from `state.code.toLowerCase()`**
    (`components/admin/agent-licenses-client.tsx`), and Delaware was saved with the State Code
    field empty. GROQ returns `null` for an unset field, but all three fetches in
    `lib/licensed-states.ts` typed it `code: string` — a type lie that made a half-filled Studio
    entry a runtime `TypeError` rather than a missing row. The fetch generic is now
    `code: string | null` with `?? ""` at the mapper, and the admin page filters out code-less
    states before handing them to the client (Radix rejects an empty `SelectItem` value).
  - **Nothing ever called `revalidateTag("states")`.** `getLicensedStates`,
    `getLicensedStateCount` and `getStatesWithPages` all cache with
    `{ revalidate: 3600, tags: ["states"] }`, and there were revalidate routes for blog and IUL
    but none for states — so *every* state edit in Studio took up to an hour to show up anywhere:
    the admin picker, the six state landing pages, the map, and the "{count}+ states" copy in the
    hero and footer. Added `POST /api/revalidate/states` (mirrors `/api/revalidate/iul`,
    `REVALIDATION_SECRET` bearer auth) which busts the one shared `states` tag plus
    `/sitemap.xml`. The state landing pages are `force-dynamic`, so the tag is enough for them.
  - **Requires a Sanity webhook** filtered to `_type == "state"` pointing at
    `/api/revalidate/states` — without it the route exists but nothing calls it.
  - Delaware's `order` was `0`, tied with Arizona, so it sorted second instead of last; set to 18.

- 2026-08-04: **Health Coverage Alternative line of business** implemented (pending
  commit/merge). 8th line of business, promoting Isaac's existing Pivot Health STM agent link
  (`PIVOT_DIRECT_QUOTE_URL` in `lib/pivot-direct-quote.ts`) to an underserved audience:
  ACA-subsidy-ineligible, ACA-too-expensive, no qualifying immigration status, freelancers/
  self-employed, college students. Distinct from the existing `/short-term-medical` LOB ("gap
  coverage between jobs" framing) and `/carriers/pivot/shortterm` (detailed compliance-heavy
  carrier page, left untouched) — same pattern as Life Insurance vs. IUL.
  - **Main page** `/health-alternative` (es: `/alternativa-de-salud`): hero, about, a self-enroll
    `PlanEnrollCard` section (reuses `components/SelfEnrollSection.tsx`, linking to
    `PIVOT_DIRECT_QUOTE_URL` with Pivot's real logo), eligibility (4 audience-segment bullets:
    subsidy/cost, immigration status, self-employed, students), "how we find your coverage", FAQ
    (incl. an immigration-status question and a "how is this different from ACA/Short-Term
    Medical" question), CTA banner, JSON-LD. CTA button opens a lead-capture modal
    (`HealthAlternativeButton` → `form-modal-health-alternative.tsx` →
    `health-alternative-lead-form.tsx` → `app/actions/health-alternative.ts`) whose success screen
    includes the Pivot self-enroll CTA (`health-alternative-self-enroll-cta.tsx`, mirrors
    `life-insurance-self-enroll-cta.tsx`'s self-contained-bilingual pattern) alongside "Book a
    consultation" — self-enroll was extended to every surface (main page, CTA modal, ads page) per
    explicit user decision, beyond what was literally requested (ads-page success screen only).
  - **Booking page** `/health-alternative/calendar` mirrors `life-insurance/calendar` exactly.
  - **Meta-ads landing page** `/health-alternative/get-covered` (es:
    `/alternativa-de-salud/obtener-cobertura`): bare chrome, 4-field form
    (`health-alternative-get-covered-funnel.tsx`, mirrors `life-insurance-get-covered-funnel.tsx`),
    admin-overridable hero/OG image via `/admin/hero` (added `"health-alternative"` to
    `lib/ads-images/{shared,settings}.ts`'s `ADS_LOBS`). "Done" screen's self-enroll button links
    to `PIVOT_DIRECT_QUOTE_URL`. Skipped a bespoke GA4 analytics module for v1, same as Life
    Insurance.
  - **Header/footer nav**: new `healthAlternative` entry (icon `LifeBuoy`) in both
    `components/header.tsx`'s `serviceLinks` and `components/footer.tsx`'s `footerLinks.services`.
  - **CRM integration**: new `healthAlternativeData` payload key added throughout
    `app/api/create-contact/route.ts` (16 edit points, mirroring the Life Insurance integration
    exactly — Meta CAPI source/contentName branches, duplicate-merge allowlist, lead-details text,
    CRM tags incl. `Health Coverage Alternative Lead` + `health_alternative_get_covered_funnel`,
    the `contactPayload.source` field, the generic-Notification-workflow exclusion guard, and an
    optional dedicated `AGENT_CRM_WORKFLOW_HEALTH_ALTERNATIVE` workflow step).
  - **Routing/sitemap/JSON-LD**: full dual-locale entries in `i18n/routing.ts` +
    `i18n/navigation.ts`; bare-chrome pathnames added to both `lib/ads-landing.ts` arrays AND
    `middleware.ts`'s independent hardcoded lists; `getHealthAlternativePageLd`/`BreadcrumbLd`
    (locale-aware slug helper, ES slug differs from EN) and
    `getHealthAlternativeGetCoveredAdsPageLd`/`BreadcrumbLd` in `lib/seo/jsonld.ts`; 3 new sitemap
    entries.
  - **Content note**: initially picked hero/section photos from
    `lib/dental-enrollment-carriers.ts`'s stock pool without previewing them — one turned out to
    be an actual dental-checkup scene, thematically wrong for a general health-coverage page.
    Caught via screenshot review and swapped for neutral/family photos already used on ACA's page
    (`tmpfs1tzoqj_1_qqzvsx`, `pexels-emma-bauso-1183828-2253879_1_zd87oq`, `tmp8ukl9fl1_m7udej`)
    plus IUL/Life Insurance's eligibility photo (`pexels-jibarofoto-2014773_wxjikn`). Lesson: don't
    reuse a themed stock-photo pool (e.g. "dental enrollment") for unrelated content without
    checking what's actually in the photos.
  - **Verified**: `pnpm build` + `tsc --noEmit` clean. Dev-server + headless-Chrome screenshots
    confirmed both locales render correctly (hero, self-enroll section, FAQ content all present
    with no `MISSING_MESSAGE` errors) for the main page and both locales of the ads-landing page
    (bare chrome + form + correct Pivot Health hero photo). Calendar iframe URLs resolve correctly
    per locale. Sitemap includes all 6 new URLs. Not verified live: a real `/api/create-contact`
    submission end-to-end against production Agent CRM (GHL) — deliberately skipped, same
    reasoning as Life Insurance (creates a real contact, could fire real automations).
  - Known open items: `/health-alternative/calendar` reuses the generic `/contact/calendar` GHL
    booking-widget IDs as a placeholder (Isaac should create a dedicated calendar and hand over
    EN/ES widget URLs); ads-page hero/OG image is a placeholder stock photo
    (`pexels-august-de-richelieu-4260639_qgzqnk`) — swap anytime via `/admin/hero`;
    `AGENT_CRM_WORKFLOW_HEALTH_ALTERNATIVE` is optional/no-op until set.
  - Not yet merged — awaiting explicit go-ahead to commit (branch `feature/health-alternative-lob`).

- 2026-08-04: **Life Insurance line of business** completed. 7th line of business, distinct from
  IUL/Final Expense, positioned as plain term life insurance for consumers.
  - **Main page** `/life-insurance` (es: `/seguro-de-vida`): hero, about, a self-enroll section
    (reuses the existing `PlanEnrollCard`/`components/SelfEnrollSection.tsx`, already used on
    ACA/Dental-Vision/Hospital-Indemnity, linking to Isaac's Ethos instant-issue term life invite —
    `https://agents.ethoslife.com/invite/d723a`), eligibility, "how we find your rate", FAQ, CTA
    banner, JSON-LD. CTA button opens a lead-capture modal (`LifeInsuranceButton` →
    `form-modal-life-insurance.tsx` → `life-insurance-lead-form.tsx` →
    `app/actions/life-insurance.ts`) whose success screen includes the Ethos self-enroll CTA
    (`life-insurance-self-enroll-cta.tsx`, mirrors `iul-apply-success-cta.tsx`'s
    self-contained-bilingual pattern) alongside "Book a consultation".
  - **Booking page** `/life-insurance/calendar` mirrors `iul/calendar` exactly.
  - **Meta-ads landing page** `/life-insurance/get-covered` (es:
    `/seguro-de-vida/obtener-cobertura`): bare chrome (logo+phone header, minimal footer —
    verified via `x-ads-landing-variant: iul-bare` response header), 4-field form
    (`life-insurance-get-covered-funnel.tsx`, mirrors `aca-get-covered-funnel.tsx`),
    admin-overridable hero/OG image via the existing `/admin/hero` tool (added `"life-insurance"`
    to `lib/ads-images/{shared,settings}.ts`'s `ADS_LOBS`). "Done" screen replaces ACA's "Start
    application" with the Ethos self-enroll button. Deliberately skipped building a bespoke
    funnel-level GA4 analytics module (like `lib/analytics/aca-get-covered-ga.ts`) — relies on
    `ServicePageTracker` + Meta Pixel/CAPI instead; not part of the explicit ask.
  - **Header/footer nav**: new `lifeInsurance` entry (key deliberately distinct from IUL's existing
    `"life"` key/translations) in both `components/header.tsx`'s `serviceLinks` and
    `components/footer.tsx`'s `footerLinks.services`.
  - **CRM integration**: new `lifeInsuranceData` payload key added throughout
    `app/api/create-contact/route.ts` (17 edit points — Meta CAPI source/contentName branches,
    duplicate-merge allowlist, lead-details text, CRM tags incl. `Life Insurance Lead` +
    `life_insurance_get_covered_funnel`, the `contactPayload.source` field, the
    generic-Notification-workflow exclusion guard, and an optional dedicated
    `AGENT_CRM_WORKFLOW_LIFE_INSURANCE` workflow step) — mirrors `finalExpenseData`'s simple shape
    (not IUL's, which carries IUL-only fields).
  - **Routing/sitemap/JSON-LD**: full dual-locale entries in `i18n/routing.ts` +
    `i18n/navigation.ts`; bare-chrome pathnames added to both `lib/ads-landing.ts` arrays AND
    `middleware.ts`'s independent hardcoded lists; `getLifeInsurancePageLd`/`BreadcrumbLd`
    (Final-Expense-style locale-aware slug helper, since ES slug differs from EN) and
    `getLifeInsuranceGetCoveredAdsPageLd`/`BreadcrumbLd` in `lib/seo/jsonld.ts`; 3 new sitemap
    entries.
  - **Verified**: `pnpm build` + `tsc --noEmit` clean. Dev-server + headless-Chrome screenshots
    confirmed both locales render correctly (hero, self-enroll section, FAQ content all present
    with no `MISSING_MESSAGE` errors) for the main page and both locales of the ads-landing page
    (bare chrome + form). Calendar iframe URLs resolve correctly per locale. Sitemap includes all 6
    new URLs. Admin `/admin/hero` registration verified via code review (Clerk-gated, same as every
    other admin route — not logged in live, matching how the ACA feature verified this exact tool).
    Not verified live: a real `/api/create-contact` submission end-to-end against production Agent
    CRM (GHL) — deliberately skipped since it creates a real contact and could fire real
    automations; recommend Isaac do this once ready (submit a real test lead through
    `/life-insurance/get-covered`, confirm tags/source and `capiDispatched: true`).
  - Known open items still outstanding: `/life-insurance/calendar` reuses the generic
    `/contact/calendar` GHL booking-widget IDs as a placeholder (Isaac should create a dedicated
    calendar and hand over EN/ES widget URLs); ads-page hero/OG image is a placeholder stock photo
    (`v1785777580/pexels-freestockpro-12969212_1_xck4cm`, borrowed from `/aca/apply`'s hero) —
    swap anytime via `/admin/hero`; `AGENT_CRM_WORKFLOW_LIFE_INSURANCE` is optional/no-op until set.
  - Merged to main on branch `feature/life-insurance-lob`.

- 2026-08-03: **Ads-image upload + sign-up-first Clerk default** completed. Follow-up to the
  ACA Get Covered work below, same day. Two independent pieces:
  1. **Upload instead of paste-a-URL** for the `/admin/hero` image overrides: replaced the
     Cloudinary-URL text field with a drag-and-drop/click-to-upload tile
     (`components/admin/ads-images-client.tsx`) backed by a new admin-gated
     `app/api/admin/ads-images/upload/route.ts` — uploads straight to Cloudinary
     (`ads-images/{lob}/{kind}/{locale}` folder, `unique_filename: true` so a swap never serves
     stale CDN bytes under a reused public_id), builds an optimized delivery URL (`f_auto,q_auto`,
     width-capped for hero / smart-cropped 1200×630 for OG), and persists it as the override in
     one round trip via the existing `setAdsImageOverride`. Client-side, large photos are
     compressed with the existing `lib/image-compress.ts` (built for the ACA intake's green-card
     photos) before upload — Vercel's serverless request body cap is 4.5 MB, so this isn't
     optional. Also set the `/aca/apply` page's placeholder hero to a real photo
     (`ACA_APPLY_HERO_IMAGE` in `lib/get-covered-fast/constants.ts`).
  2. **Every Clerk entry point sitewide now defaults to the sign-up screen, not sign-in**
     (`SignInButton` → `SignUpButton`, `signUpForceRedirectUrl`/`signUpFallbackRedirectUrl` →
     `signInForceRedirectUrl`/`signInFallbackRedirectUrl` — the symmetric prop for the "already
     have an account" path within the sign-up modal, confirmed against Clerk's actual
     `SignUpButtonProps` type). Rationale: most clicks on an ad-driven "Apply now" CTA are
     brand-new visitors, so defaulting to "Sign In" cost them an extra tap to find "Sign up."
     Applied uniformly per explicit request rather than only on the apply pages: `aca-apply-cta.tsx`,
     `iul-apply-cta.tsx`, `blog-user-auth.tsx` (header button, label updated "Sign In" → "Sign Up"),
     `blog-comments.tsx` (label "Sign in to comment" → "Sign up to comment"),
     `blog-social-actions.tsx` (icon-only, no label to update), `final-expense-leave-behind-landing.tsx`
     and `sale-sticker/sale-sticker-landing.tsx` (internal `LandingSignInButton` helper renamed to
     `LandingSignUpButton` to match what it now renders). `pnpm build` + `tsc --noEmit` clean.
     Not independently verified live (Clerk modal rendering isn't something to screenshot-test
     meaningfully) — verified via Clerk's type definitions and a clean build instead.
  Merged to main on branch `feature/ads-image-upload-and-signup-default`.

- 2026-08-03: **ACA Get Covered ads landing page + self-serve application + unified ads-image
  admin** completed. `/aca/get-covered` (+ `/aca/obtener-cobertura`) mirrors
  `/final-expense/get-covered`/`/iul/get-covered` but single-step only (first/last name, email,
  phone — no second step, per explicit request): `components/aca/aca-get-covered-funnel.tsx` is a
  trimmed clone of the IUL funnel (`Phase = "contact" | "done"` only, no quiz), validated by the
  existing shared `shortTermMedicalFormSchema`, submitting to `/api/create-contact` with the
  existing `acaData` shape (`source: "aca_get_covered_ads"`) rather than inventing a fourth
  per-LOB payload like FE/IUL did — keeps ACA a single unified CRM lead type, distinguished by a
  new `aca_get_covered_funnel` tag and a Meta CAPI duplicate-merge carve-out
  (`trySendMetaLeadCapiLead` in `app/api/create-contact/route.ts`) mirroring the existing FE/IUL
  special-casing. Done screen adds a "Start your ACA application" CTA alongside
  book-appointment/call/WhatsApp, the ACA analogue of IUL's "Ready to apply now?".
  Since ACA intake was previously 100% agent-initiated (no public entry point, unlike IUL's
  `/iul/apply`), built the missing self-serve pair: `/aca/apply` (public marketing page,
  `components/aca-apply-cta.tsx` — Clerk `SignInButton` modal, noindex until launched) →
  `/aca/apply/start` (server page, pulls the Clerk profile, calls new
  `selfStartAcaIntakeForClient()` in `lib/aca-intake/server.ts` — resume/claim/create, reusing the
  already-existing `findUnclaimedAcaSessionByEmail()`/`createAcaIntakeSession()` primitives) →
  redirects into the existing `/aca/intake/[token]` form. New `ACA_SELF_APPLY_TAG` +
  `ACA_DEFAULT_OWNER_USER_ID` env var (mirrors `IUL_DEFAULT_OWNER_USER_ID`) — the fixed agent
  owner self-started sessions land under. The same "Start your ACA application" CTA was also added
  to the shared `components/aca-lead-form.tsx` success screen, cascading to every other ACA
  lead-capture surface site-wide (`ACAButton`/`AcaQuoteModal` on `/aca` + `/aca/[state]`, the
  header quote CTA, blog CTAs, Get Covered Fast funnel's ACA result step) with a single edit.
  Scope decision: the ACA consumer-guide PDF download flow (`guide-unlock-modal.tsx`) does NOT get
  this CTA — different success moment (unlocking a document, not a lead thank-you).
  New i18n: `messages/{en,es}/aca/{get-covered,apply}.json` (split-file convention, registered in
  `i18n/request.ts`), `i18n/routing.ts` pathnames for `/aca/get-covered`, `/aca/apply`,
  `/aca/apply/start`; `lib/ads-landing.ts` + `middleware.ts` bare-chrome pathname lists (the
  latter has its own independent hardcoded list, easy to miss — both needed updating).
  **Second pass**: set the ACA hero/OG default to a real Cloudinary family photo (was a
  placeholder), then generalized the FE-only, hero-only admin override tool into
  `lib/ads-images/` (`settings.ts` server logic + `shared.ts` types/constants split out
  specifically so the "use client" admin component doesn't pull `"server-only"`/`db` into the
  browser bundle — first attempt broke the build this way) covering hero **and** OG images across
  Final Expense, IUL, and ACA. Storage keeps the exact original `fe_get_covered_hero_url_en/_es`
  `app_settings` keys so Isaac's existing FE override keeps working with no migration; IUL and ACA
  hero images, and all three lines' OG images, are newly admin-overridable for the first time.
  Old single-purpose `/admin/get-covered-hero` (page, client component, action, hero-setting.ts)
  deleted and replaced by a tabbed `/admin/hero` (`components/admin/ads-images-client.tsx`) with
  live thumbnail previews per line of business × image kind × locale; `/admin` dashboard card
  updated to match. Verified: `pnpm build` + `tsc --noEmit` clean, live curl round-trip against
  Agent CRM confirmed the new tag/CAPI branch (real "Test User" contact created, `capiDispatched:
  true`, Isaac confirmed leaving the test lead in place), screenshots confirmed bare chrome, the
  single-step form, and the new hero photo rendering correctly. Not verified live (no browser
  automation tooling available): the Clerk sign-up modal on `/aca/apply` and the `/admin/hero`
  page itself (Clerk-protected, same as every other admin route — code-reviewed instead, mirrors
  the already-proven `get-covered-hero` pattern). **Needs `ACA_DEFAULT_OWNER_USER_ID` set in
  Vercel** (already added to local `.env` by Isaac, same value as `IUL_DEFAULT_OWNER_USER_ID`).
  Merged to main on branch `feature/aca-get-covered`.

---

## Prior feature: ACA Client Intake

Mirrored the IUL secure-link intake for ACA ahead of open enrollment: agent creates a session from
`/aca/intake`, a token link syncs to the contact's `aca_intake_link` field, a GHL workflow sends it,
and the client fills an 8-step autosaving form on their phone. Iterated post-merge via
`feature/aca-add-member-button`, `feature/aca-intake-bare-chrome`, and `feature/aca-file-previews`
(see git history) — effectively complete; not re-summarized in `History` below since it predates
this file's per-feature entries.

Field spec (approved, rev 2): [context/features/aca-intake/fields-spec.md](features/aca-intake/fields-spec.md)

## History

- 2026-07-21: **Call-Center Ops: Callback Dashboard + Conversion View + Missed-Call Drafts** completed. Structured call-summary data (disposition, lineOfBusiness, followUpDateIso, full StructuredCallSummary JSON) now persists to `call_summary_processed` (new columns, migration `0014_perpetual_squadron_sinister.sql`) instead of being discarded after the GHL note is written — `lib/openai-call-summary.ts` prompt gained a `followUpDateIso` schema field (model resolves "Tuesday 2pm" using a new weekday+timezone reference-date line from `lib/timezone.ts`, validated by `asIsoDateTime()`'s 2-year hallucination guard in `lib/call-summary-structured.ts`); both `markCallProcessed()` call sites in `lib/agent-crm-call-summary.ts` now pass the structured fields through.
  - **Callback Priority dashboard** (`/admin/call-dashboard`): `lib/call-dashboard.ts::getOpenLoopCalls()` uses `db.selectDistinctOn([contactId])` for true one-row-per-contact "most recent completed call," filtered to open-loop dispositions (follow_up/appointment_set/needs_info/no_decision), sorted by `followUpDateIso` ascending (nulls last). `components/call-dashboard/open-loop-dashboard.tsx` flags overdue follow-ups in red; links out via new `agentCrmContactUrl()` helper (`lib/agent-crm-contacts.ts`, env `AGENT_CRM_APP_URL` override).
  - **Call Metrics view** (`/admin/call-metrics`): first `.groupBy()` query in the codebase (`app/api/admin/call-metrics/route.ts`) — disposition mix, LOB mix, and a contact-rate stat computed from `completed` vs `skipped` rows where `errorMessage LIKE 'call_status_%'` (excludes non-call skips like voicemail/not-a-call from the denominator).
  - **Missed-call SMS/WhatsApp drafts** (`lib/missed-call-drafts/`): triggers when a GHL or Kixie call is gated as a genuine no-answer/busy/failed dial (not voicemail or non-call events) — hooked into `processCallSummary`'s skip branch (GHL, already inside the webhook's `after()`) and a new `after()` block in `app/api/webhooks/kixie/calls/route.ts` (Kixie never resolved contact identity for missed calls before; required extracting `resolveKixieContactContext()` out of `kixieToCallSummaryPayload()` in `lib/kixie-call-webhook.ts` — behavior-preserving refactor, verified against the existing answered-call path). New `missed_call_drafts` table dedupes to one draft per contact per local calendar day (`AGENT_LOCAL_TIMEZONE`, default `America/New_York`) so triple-dialing collapses into a single note — repeat triggers same day just bump `attemptCount`. Drafts personalize from the most recent prior call when one exists (carrier/face/premium + language), else infer language from GHL contact tags (spanish/english) falling back to Spanish, defaulting to `final_expense`. Prompt reuses the exact "never say insurance/policy/premium/underwriting, avoid seguro" compliance rules from `lib/social-media-studio/prompts.ts`; SMS is short/plain/no-emoji, WhatsApp allows 1-2 emoji. Notes post via the existing generic `createContactNote()` (dynamic `import()` from `lib/agent-crm-call-summary.ts` to avoid a circular dependency, matching the existing dynamic-import precedent in `lib/openai-call-summary.ts`). A 48-hour freshness guard prevents the daily backfill/reconcile crons from spamming drafts for stale historical no-answer calls. Feature flag `MISSED_CALL_DRAFTS_ENABLED` (default false, matches every other pipeline flag's env-var-only convention — no admin UI toggle).
  - Both dashboards linked from `/admin` via new "Call Center" section.
  - Test scripts: `pnpm test:missed-call-drafts --formatter-only|--dedup-live|en|es` (mirrors `pnpm test:call-summary`'s two-mode design) and `pnpm seed:call-dashboard` (fabricates `call_summary_processed` rows, contacts prefixed `seed-fixture-`, for local dashboard verification without a real call). Verified live: `followUpDateIso` correctly resolved "Thursday at 3 PM" to an absolute UTC instant against a real transcript; missed-call drafts in both languages passed compliance regex assertions (no insurance/policy/premium/seguro) with real GPT-4o output.
  - Out of scope by explicit user decision: a "never-called fresh leads" queue on the callback dashboard (would need a new GHL contact-list-by-tag integration — good phase 2 candidate).
  - **New env vars to set in Vercel**: `MISSED_CALL_DRAFTS_ENABLED=true` to turn the feature on (starts disabled); optionally `AGENT_LOCAL_TIMEZONE` (default `America/New_York` is already correct for Isaac) and `MISSED_CALL_DRAFTS_NOTE_PREFIX`/`AGENT_CRM_APP_URL` overrides if needed.
  - Merged to main on branch `feature/call-center-ops`.

- 2026-07-18: **Call notes — bold labels + ⭐ key-fact line** completed. `lib/call-summary-note-format.ts`: `toBoldSans()` maps A–Z/a–z/0–9 to Unicode bold sans-serif (𝗔…𝟵; accented chars pass through unchanged) — applied to section headers, row labels, `Quotes given:` label, and status-line chips only; client data values stay ASCII so CRM text search keeps matching. New `buildKeyFactLine()` renders `⭐ carrier — face — premium` under the status line (main policy quote, else first alternative quote with a premium). Ops notes from this session: the Jul 17 push (`ebac159`) silently never deployed on Vercel — production kept writing old-format notes for hours; re-triggered with empty commit `6df832d` on Jul 18 and verified live via a production probe (throwaway contact + fake transcript through the real webhook, note/contact/DB row cleaned up after). Historical notes never restyle themselves; one was regenerated additively for a real lead by locating the true call message via `exportCallMessages` (works even for `wh_` workflow-webhook rows). Merged to main on branch `feature/call-notes-bold-labels`.
- 2026-07-17: **Structured AI call notes** completed. Call-summary notes rewritten from model-generated Markdown (GHL renders notes as plain text, so `##`/`**` showed literally) to structured JSON extraction + deterministic plain-text formatter. `lib/call-summary-structured.ts` — `StructuredCallSummary` contract (language/lineOfBusiness/disposition enums + clientProfile, health, financial, policy, quotes, objections, nextSteps, followUpDate, coaching, otherNotes; all values free-form strings); `normalizeStructuredSummary()` never throws (enum alias maps, Spanish-stopword language fallback, placeholder scrubbing, string→array coercion; worst case degrades to summary-only note); `maskSensitiveNumbers()` compliance backstop (spaced/dashed SSNs → `•••-••-1234`, 13–19-digit cards → `•••• 1234`, 8–12-digit runs within 40 chars of ssn/routing/account/cuenta/tarjeta triggers → last-4; phone numbers untouched). `lib/call-summary-note-format.ts` — `formatStructuredNote()`: at-a-glance status line (LOB emoji + disposition + `📅 Follow-up:` chip, deduped when disposition is follow_up), then emoji sections 📝 SUMMARY / 👤 CLIENT INFO / 🏥 HEALTH / 💰 FINANCIAL / 📋 QUOTE / POLICY (with `Quotes given:` bullets) / ⚠️ OBJECTIONS / ✅ NEXT STEPS (`• [date] action — owner`) / 📌 OTHER NOTES / 💡 COACHING; empty sections omitted; full EN/ES label dictionaries; `formatLocalizedDate()`; `NOTE_SEPARATOR` (`━━━`). `lib/openai-call-summary.ts` — SYSTEM_PROMPT rewritten: embedded JSON schema, per-LOB extraction priorities for all 6 lines (FE underwriting/beneficiary/payment, ACA household/income/APTC/SEP, STM gap/preexisting, D/V needs/waiting periods, HI supplemented plan/daily benefit, IUL goals/contribution), disposition definitions, last-4 sensitive-data rule, coaching retained; `max_tokens` sent + warn on `finish_reason: "length"`; parse → normalize → format; `CallSummaryResult` gains optional `structured` (future hook for contact-field sync). Config: `OPENAI_MODEL` default `gpt-4o-mini` → `gpt-4o` (env overrides), new `OPENAI_MAX_OUTPUT_TOKENS` (default 3000). `formatNoteBody` header date localized to the call language (was hardcoded en-US), `---` → `━━━`, redundant `truncateTranscriptForConfig` removed. Test harness: `pnpm test:call-summary --formatter-only` (masking + normalizer assertions, EN/ES/malformed/degenerate renders, zero API calls) and `pnpm test:call-summary {fe-en,fe-es,aca-es,iul-en}` (live OpenAI on fixtures in `scripts/data/call-transcripts/`; never posts CRM notes). Docs: CALL_SUMMARY_SETUP.md (structured note-format section with sample, QStash corrections replacing stale "3-minute cron" refs, env table) + CLAUDE.md call-summary/Kixie lines. **Deploy note: set `OPENAI_MODEL=gpt-4o` in Vercel — the env var currently pins `gpt-4o-mini`, overriding the new default.** Out of scope by user decision: auto-syncing extracted fields (DOB/address) to the GHL contact record. Merged to main on branch `feature/call-notes-structured`.

- 2026-07-16: **IUL Presentation → Sanity CMS + Clerk-secured license reveal** completed. All 26 slides of `/iul/presentation` now come from the Sanity singleton `iulPresentation` (_id: `iulPresentation`) — 18 slide object types (`sanity/schemaTypes/iulPresentation/`) with EN+ES field pairs per slide (presentationScript convention, decks can't drift); shared `labels`, page `ui` (header/stepper/fullscreen/intake CTA), and `meta` (SEO) objects also localized pairs. New `agentLicense` doc type holds license metadata only (state reference, `cloudinaryPublicId`, active, order) — license images stay in Cloudinary authenticated delivery, never on Sanity's public CDN. Read path: `lib/iul-presentation.ts` (`getIulPresentation` via `sanityFetch` + tag `iul-presentation`, `mapIulPresentation` collapses `xEn/xEs` → `x` per locale and resolves image refs to `{url, alt}`), `lib/slide-accessor.ts` (`createAccessor` mimics next-intl `t()`/`t.raw()` so slide component bodies stayed unchanged), `lib/agent-licenses.ts` (`getAgentLicenseStates` — page-safe query selecting only `{code,name}` so Cloudinary IDs never enter the RSC payload; `getLicensePublicId` — Sanity IS the proxy whitelist). License reveal: password flow deleted (`/api/unlock-licenses`, forgeable `licenses_unlocked` cookie, `PRESENTATION_PASSWORD` fallback); reveal is now Clerk-admin-only — page passes `isAdmin` (`currentUser().publicMetadata.role === "admin"`), image proxy moved to `/api/admin/license-image?key={stateCode|drivers}` (middleware-enforced 401/403 + signed 1h Cloudinary URLs). Locale-coupled logic replaced by explicit data: `scenarioKind` enum drives scenario icons, `investments[].isIul` + `labelPlacement` drive the risk/reward chart, `keyNumbers[].numberType`, `statistics.*Value/*Label` on the company slide. Hardcoded TSX leaks (product/scenario/discovery/hero images, headshot, NLG logo, $57.4B/175+/A+ stats, English fallbacks) absorbed into the Sanity doc; slide images uploaded as Sanity assets. Seeds: `pnpm add:iul-presentation` (`--force` to replace; clobbers Studio edits) + `pnpm add:agent-licenses` from snapshots at `scripts/data/iul-presentation-{en,es}.json` (moved out of `messages/`; `i18n/request.ts` merge block removed). Deleted 14 dead slide components (~1,100 lines) + module-level iconMap/colorMap. `/api/revalidate/iul` (Bearer `REVALIDATION_SECRET`) revalidates tags `iul-presentation` + `agent-licenses` — Sanity webhook filtered to `_type in ["iulPresentation","agentLicense"]` must be added in the Sanity dashboard. `PRESENTATION_PASSWORD` env var can be removed from Vercel. Merged to main on branch `feature/iul-presentation-sanity`.

- 2026-06-11: **Social Media Content Studio — Phase 7** completed. `lib/social-media-studio/sanity-publisher.ts` — `getWriteClient()` (next-sanity `createClient`, `SANITY_API_WRITE_TOKEN`, throws if missing); `generateUniqueSlug(client, title)` (lowercases + slugifies title, fetches all existing `socialPost` slug.current values, increments `-2`/`-3`/... until unique); `publishSocialPost(req)` (maps `SocialPostPublishRequest` → Sanity document: `generatedCopies` array items with `_type: "object"` + `_key: "${platform}_${locale}"`; `videoScript` sub-object maps `onScreenTextSuggestions → onScreenText`; spreads `videoScript` only when provided; `client.create()` with `Record<string, unknown> & { _type: string }` typing; returns `{ sanityDocumentId, slug }`). `app/api/admin/social-media-studio/publish/route.ts` — Clerk-auth POST; `maxDuration = 30`; 401 if unauthenticated; 400 if `source.title` missing, `copies` empty, or `SANITY_API_WRITE_TOKEN` not set; 500 on create error. `app/[locale]/admin/social-media-studio/history/page.tsx` — Server Component (no `"use client"`); `auth()` redirects to `/sign-in` if unauthenticated; GROQ `*[_type == "socialPost"] | order(createdAt desc) [0...50]` fetching `_id`, `sourceType`, `sourceTitle`, `sourceCategory`, `status`, `tags`, `createdAt`, `"platforms": generatedCopies[].platform`, `"locales": generatedCopies[].locale`, `squareImageUrl`; card list with 64×64 thumbnail, title, type badge, category chip, status chip (green if published, gray otherwise), formatted date, unique platform chips, "View in Studio →" deep link to `sanity.io/manage/project/{id}/...`; "No posts yet" empty state; "+ Generate New Post" button links to `/en/admin/social-media-studio`. `app/[locale]/admin/social-media-studio/page.tsx` — header refactored to `flex items-center justify-between` with "View History →" link. No new env vars. `pnpm tsc --noEmit` clean. Merged to main on branch `feature/social-media-studio-phase-7`.
- 2026-06-11: **Social Media Content Studio — Phase 6** completed. `app/[locale]/admin/social-media-studio/page.tsx` — single-file Client Component (`"use client"`), 1,416 lines. `StudioState` interface with `step`, `source`, `copies`, `images`, `videoScript`, `scriptDuration`, plus `isGenerating*`/`*Error` flags per step; `useState<StudioState>` updated immutably throughout. `StepIndicator`: 5-step indicator (Source → Copy → Images → Script → Export) with green ✓ for completed, blue for current, gray for future. **Step 1 `SourcePickerStep`**: tab switcher (Blog Post / Lead Magnet / Direct Topic); search debounced 400ms → `GET /sources?q=`; skeleton loading; result cards with thumbnail + `Select →` button; on select: fetches `/sources/{type}/{id}` then fires `POST /generate-copy` and advances immediately; Direct Topic form builds `SocialPostSource` client-side. **Step 2 `CopyReviewStep`**: loading spinner while generating; error/retry state; platform tabs (5) + EN/ES toggle; editable hook/body/cta textareas with `updateCopy()` rebuilding `fullPost` + `characterCount` live; character counter turns red over platform limit; hashtag pills with × remove + inline `+ Add` input; `CopyBtn` shows 2s "Copied!" feedback; "Regenerate All ↺" with `confirm()` dialog. **Step 3 `ImageStudioStep`**: `useEffect` auto-starts on `state.step === "images"` if `!state.images && !state.isGeneratingImages`; editable headline input; "Shorten ✎" button generates 5/6/7-word client-side chip options; source/AI background radio; 1:1 + 9:16 image previews with download links; "Regenerate Images ↺". **Step 4 `VideoScriptStep`**: `useEffect` auto-starts 30s script on step entry; duration toggle (no auto-regen — explicit "Regenerate for selected duration" button); collapsible full script; on-screen text / b-roll / delivery tips / caption sections each with copy buttons; "Skip to Export" available. **Step 5 `ExportStep`**: read-only platform copy (EN/ES × 5 platforms) with "Copy for Metricool"; image previews + download links; expandable video script preview; Sanity save form (draft/published toggle + tag pills); calls Phase 7 `/publish` route; success banner with Studio link; "Generate Another Post" resets to `{ step: "source" }`. Middleware already protects `/en/admin(.*)` — no changes needed. `pnpm tsc --noEmit` clean. Merged to main on branch `feature/social-media-studio-phase-6`.
- 2026-06-11: **Social Media Content Studio — Phase 5** completed. `lib/social-media-studio/prompts.ts` — `VIDEO_SCRIPT_SYSTEM_PROMPT` (Isaac's talking-head video style, English-only script rules, JSON response shape with "script" key); `buildVideoScriptPrompt(source, duration)` (assembles user prompt with source title/subtitle/category/bodyText/publicUrl, duration-specific word targets — 65–75 words for 30s, 130–150 words for 60s — and scene structure block: 30s: `[0:00–0:03]` HOOK / `[0:03–0:15]` PROBLEM / `[0:15–0:25]` SOLUTION / `[0:25–0:30]` CTA; 60s: adds `[0:40–0:50]` PROOF and `[0:50–0:60]` CTA). `lib/social-media-studio/script-generator.ts` — `generateVideoScript(req)` (GPT-4o JSON mode, `max_tokens: 2000`, `temperature: 0.8`, unwraps `raw.script ?? raw`); `validateVideoScript(raw, duration)` (throws on missing `fullScript`/`hookScript`; normalizes `onScreenTextSuggestions` and `brollSuggestions` arrays with `String()` map; falls back `voiceoverTips`/`suggestedCaption` to `""`). `app/api/admin/social-media-studio/generate-video-script/route.ts` — Clerk-auth POST; `maxDuration = 30`; 401 if unauthenticated; 400 if `source.title` missing or `duration` not 30/60; 500 on generation error; returns `{ success: true, data: { script } }`. `pnpm tsc --noEmit` clean. Merged to main on branch `feature/social-media-studio-phase-5`.
- 2026-06-11: **Social Media Content Studio — Phase 4** completed. `lib/social-media-studio/image-generator.ts` — `CATEGORY_SCENES` (11-entry map keyed by insurance category slug); `buildDallePrompt(sourceTitle, category?)` (constructs DALL-E prompt with category-specific scene, brand color palette, no-text instruction); `encodeCloudinaryText(text)` (spaces→`_`, commas→`%2C`, slashes→`%2F`); `buildTransformUrl(publicId, ratio, encodedHeadline, brandName)` (builds `https://res.cloudinary.com/{cloud}/image/upload/` URL with transformation chain: `c_fill,w_N,h_N,g_auto` → `e_gradient_fade,y_-0.5,b_rgb:000000` → headline text layer `g_south` → Isaac Plans watermark `g_north_east,o_80`; 1:1: 1080×1080, font 52px, textY 120; 9:16: 1080×1920, font 56px, textY 200); `generateSocialImages(req)` returns `{ images: SocialCreativeImages, warnings: string[] }` — if `!req.generateNew && req.sourceImageUrl`: uploads to `social-media/{category}/sources/` via `cloudinary.uploader.upload()`; on failure pushes warning and falls through to DALL-E; DALL-E call: `model: "dall-e-3"`, `size: "1024x1024"`, `quality: "standard"`, uploads to `social-media/{category}/backgrounds/`; if DALL-E also fails returns empty `{ square: "", vertical: "", ... }` with warnings; uses `import cloudinary from "@/config/cloudinary"` (centralized config). Fix applied: `response.data?.[0]?.url` (optional chain for possibly-undefined `data`). `app/api/admin/social-media-studio/generate-images/route.ts` — Clerk-auth POST; `maxDuration = 120`; 401 if unauthenticated; 400 if `headline` missing; always returns `success: true`; warnings surfaced at top level of `SocialStudioSuccess<T>`. `pnpm tsc --noEmit` clean. Merged to main on branch `feature/social-media-studio-phase-4`.
- 2026-06-11: **Social Media Content Studio — Phase 3** completed. `lib/social-media-studio/prompts.ts` — `COPY_GENERATION_SYSTEM_PROMPT` (brand voice, insurance compliance rules, CRITICAL Latin American Spanish section with specific term preferences and tone guidance); `PLATFORM_SPECS` record (per-platform character targets, hashtag rules, tone styles, and hook examples for all 5 platforms); `buildCopyPrompt(source, platforms, locales)` (assembles user prompt with source content, platform spec strings joined by `---`, and explicit JSON shape instructions including `fullPost` assembly rules). `lib/social-media-studio/copy-generator.ts` — `generateSocialCopy(source, platforms?, locales?)` (single GPT-4o call, `response_format: { type: "json_object" }`, `max_tokens: 6000`, `temperature: 0.75`, model from `OPENAI_MODEL ?? "gpt-4o"`; parses `raw.copies` array; throws if empty); `validateAndNormalizeCopy(raw, index)` (throws on missing `platform`, `locale`, `hook`, `fullPost`; strips `#` prefix from hashtags; falls back `characterCount` to `fullPost.length`). `app/api/admin/social-media-studio/generate-copy/route.ts` — Clerk-auth POST; `maxDuration = 60`; 401 if unauthenticated; 400 if `source.title` missing or `OPENAI_API_KEY` not set; 500 on generation error; returns `{ success: true, data: { copies } }`. `pnpm tsc --noEmit` clean. Merged to main on branch `feature/social-media-studio-phase-3`.
- 2026-06-11: **Social Media Content Studio — Phase 2** completed. `lib/social-media-studio/source-fetcher.ts` — `portableTextToPlainText()` (walks Portable Text blocks, extracts plain text via `.children[].text` join); `fetchSourceList(options)` (runs blog-posts + lead-magnets GROQ in parallel via `Promise.all`; blog GROQ: `locale`, `title match $q + "*"`, `category`, ordered by `publishedAt desc`, returns `{ _id, title, slug, excerpt, category, featuredImageUrl: image.asset->url, publishedAt }`; lead magnet GROQ: `status == "published"`, same filters, returns `{ _id, title, subtitle, slug, category, coverImageUrl: coverImage.asset->url, publishedAt }`); `fetchBlogPostContent(id)` (fetches full post, calls `portableTextToPlainText(body).slice(0, 3000)`, builds `SocialPostSource` with `publicUrl: https://isaacplans.com/{locale}/blog/{slug}`; throws `"Blog post not found: {id}"` on null); `fetchLeadMagnetContent(id)` (fetches full lead magnet, builds `bodyText` from targetAudience + keyBenefits bullets + `description` plain text (1,500 char limit), builds `SocialPostSource` with `publicUrl: https://isaacplans.com/en/lead-magnets/{slug}`; throws `"Lead magnet not found: {id}"` on null). Field name fix: blog post uses `image.asset->url` (not `mainImage`). `app/api/admin/social-media-studio/sources/route.ts` — Clerk-auth `GET`; accepts `q`, `category`, `locale` (default "en"), `limit` (default 30) query params; returns `{ success: true, data: { blogPosts, leadMagnets } }`. `app/api/admin/social-media-studio/sources/[type]/[id]/route.ts` — Clerk-auth `GET`; dispatches to `fetchBlogPostContent` or `fetchLeadMagnetContent` based on `type`; 400 for unknown type; 404 if error message includes "not found"; otherwise 500; `params` awaited as `Promise` per Next.js 15 convention. `pnpm tsc --noEmit` clean. Merged to main on branch `feature/social-media-studio-phase-2`.
- 2026-06-11: **Social Media Content Studio — Phase 1** completed. `lib/social-media-studio/types.ts` — all TypeScript contracts for all 7 phases: `SocialPlatform` union ("facebook" | "instagram" | "tiktok" | "threads" | "google_business"); `SocialLocale` ("en" | "es"); `SourceType` ("blog_post" | "lead_magnet" | "direct_topic"); `SocialPostStatus` ("draft" | "published" | "archived"); `PLATFORM_COPY_LIMITS` (min/max char counts per platform); `PLATFORM_LABELS`; `ALL_PLATFORMS`; `ALL_LOCALES`; `SocialPostSource` (normalized AI input from blog/lead magnet/topic); `BlogPostSummary` + `LeadMagnetSummary` (Phase 2 list items); `SocialPostCopy` (hook + body + cta + hashtags + fullPost + characterCount per platform/locale); `SocialCreativeImages` (square/vertical Cloudinary URLs + overlay headline); `VideoScript` (30|60s duration, hookScript, fullScript, onScreenTextSuggestions, brollSuggestions, voiceoverTips, suggestedCaption); `GeneratedSocialPackage` (full output: source + 10 copies + images + optional script); request types (`CopyGenerationRequest`, `ImageGenerationRequest`, `VideoScriptRequest`, `SocialPostPublishRequest`); response shapes (`SocialStudioSuccess<T>`, `SocialStudioError`, `SocialStudioResponse<T>`); `PublishedSocialPost`. `sanity/schemaTypes/socialPostType.ts` — `socialPost` Sanity document schema with 5 field groups: **source** (sourceType, sourceId, sourceTitle, sourceSlug, sourceUrl, sourceImageUrl, sourceCategory); **copies** (generatedCopies array — platform × locale objects with hook/body/cta/hashtags/fullPost/characterCount); **images** (squareImageUrl, verticalImageUrl, imageHeadline); **video** (videoScript object — duration/hookScript/fullScript/onScreenText/brollSuggestions/voiceoverTips/suggestedCaption); **meta** (status, tags, createdAt, updatedAt). `ShareIcon` from `@sanity/icons`, ordered by `createdAt` desc. Pattern fix: used plain object literals (not `defineField`) for `array` and `object` type nested fields — same pattern as `leadMagnetType.ts`. `sanity/schemaTypes/index.ts` + `sanity/structure.ts` updated to register and surface "Social Media Posts" in Studio sidebar. `pnpm tsc --noEmit` clean. Merged to main on branch `feature/social-media-studio-phase-1`.
- 2026-06-09: **Lead Magnet Generator — Phase 7** completed. `app/[locale]/admin/lead-magnet-generator/page.tsx` — 1,123-line single-file multi-step wizard (Client Component, `"use client"`). `StepIndicator` breadcrumb (Prompt → Outline → Generate → Images → Publish). Step 1 `PromptStep`: 6 fields (topic, category, targetAudience, keyTopics textarea, tone radio, additionalContext), calls `/generate-outline` on submit. Step 2 `OutlineStep`: editable title/subtitle/keyBenefits/section titles, add (max 8) / remove (min 4) sections, word count + page count badges. Step 3 `GeneratingStep`: `useEffect` on `[state.step, state.currentSectionIndex]` drives sequential `/generate-section` calls, then `/generate-intro-conclusion`; collapsible completed section cards with Regenerate, progress bar, inline error with Retry without clearing progress. Step 4 `ImagesStep`: `useEffect` auto-starts `/generate-images` on enter, cover image + section image grid with section title labels, "Skip Images" link, "Continue to Publish →". Step 5 `PublishStep`: editable title/subtitle/SEO/lead form fields, draft/published toggle, "Generate PDF" → iframe preview (`<iframe src={pdfUrl}>`), "Save to Sanity →" calls `/publish`, shows 500 errors inline. `SuccessView`: Sanity Studio deep link, public landing page link (if published), PDF download link, "Generate Another Guide" reset. Auth: `useAuth()` redirects unauthenticated to `/sign-in`. TypeScript clean. Merged to main on branch `feature/lead-magnet-generator-phase-7`.
- 2026-06-09: **Lead Magnet Generator — Phase 6** completed. `lib/lead-magnet-generator/sanity-publisher.ts` — `getWriteClient()` (replicated from blog publisher, uses `SANITY_API_WRITE_TOKEN`); `uploadImageToSanity()` (fetch URL → arrayBuffer → Buffer → `client.assets.upload("image", ...)`); `generateUniqueSlug()` (fetches all existing `leadMagnet` slugs, increments `-2`/`-3`/... until unique); `buildSections()` (maps `contentBlocks` → Sanity blocks + optional per-section image upload, non-fatal on failure); `publishLeadMagnet()` (main export: uploads cover image, builds sections, constructs full `leadMagnet` document with all 18 fields, `client.create()`, returns `PublishedLeadMagnet`). `app/api/admin/lead-magnet-generator/publish/route.ts` — Clerk auth (401), `maxDuration = 60`, returns `{ sanityDocumentId, slug, pdfUrl, publicUrl }` or 500 on failure. TypeScript fix: typed doc as `Record<string, unknown> & { _type: string }` for `client.create()` compatibility. Merged to main on branch `feature/lead-magnet-generator-phase-6`.
- 2026-06-09: **Lead Magnet Generator — Phase 5** completed. `lib/lead-magnet-generator/pdf-generator.tsx` — `assemblePdf()` builds Document tree (Cover → TOC → Introduction → Sections → Conclusion → Back page) via `renderToBuffer()`; `uploadPdfToCloudinary()` uploads as `resource_type: "raw"` to `lead-magnets/{category}/{slug}-{ts}.pdf`; `generateAndUploadPdf()` orchestrates both. `lib/lead-magnet-generator/pdf/` — 5 components: `pdf-styles.ts` (brand tokens + StyleSheet), `pdf-cover.tsx` (blue bg, cover image with fallback, title/subtitle), `pdf-toc.tsx` (numbered items with dot leaders + estimated page numbers at `3 + i*2`), `pdf-section.tsx` (markdown parser: `##`→h2, `###`→h3, `- `→bullet, `> `→action step callout, else body; inline bold via regex; float-right section image), `pdf-back-page.tsx` (blue CTA page, white headline, benefit bullets, white CTA box, footer). `app/api/admin/lead-magnet-generator/generate-pdf/route.ts` — Clerk auth (401), `maxDuration = 60`, returns `{ pdfUrl, pageCount }` or 500 on failure. Key fix: used `renderToBuffer()` from `@react-pdf/renderer` v4.5.1 (not the deprecated `pdf().toBuffer()` from older versions). Merged to main on branch `feature/lead-magnet-generator-phase-5`.
- 2026-06-09: **Lead Magnet Generator — Phase 4** completed. `lib/lead-magnet-generator/image-generator.ts` — `generateLeadMagnetImages(outline)`: `selectSectionIndices(n)` selects 3–4 section indices at ~20/45/70/90% positions (all if ≤4); cover image generated via GPT-4o prompt → DALL-E 3 (1792×1024, quality: "standard") → Cloudinary upload to `lead-magnets/{category}/cover-{ts}`; section images via same pipeline (1024×1024) to `lead-magnets/{category}/sections/section-{idx}-{ts}`; each step is non-fatal (try/catch, `""` on failure, warnings array). `app/api/admin/lead-magnet-generator/generate-images/route.ts` — Clerk auth (401), `maxDuration = 120`, always returns `success: true` with warnings for image failures (never 500). Merged to main on branch `feature/lead-magnet-generator-phase-4`.
- 2026-06-09: **Lead Magnet Generator — Phase 3** completed. `lib/lead-magnet-generator/prompts.ts` — extended with `SECTION_GENERATION_SYSTEM_PROMPT` + `buildSectionPrompt()` (passes full outline + all prior completed sections as context to prevent repetition) and `INTRO_CONCLUSION_SYSTEM_PROMPT` + `buildIntroConclusionPrompt()`. `lib/lead-magnet-generator/section-generator.ts` — `generateSection()` (plain completion, `max_tokens: 2000`, throws if `wordCount < 500`, markdown → Portable Text via `textToBlocks()`) + `generateIntroConclusion()` (JSON mode, validates both fields, both → Portable Text). `app/api/admin/lead-magnet-generator/generate-section/route.ts` + `generate-intro-conclusion/route.ts` — Clerk-authenticated POSTs, `maxDuration = 60`. Merged to main on branch `feature/lead-magnet-generator-phase-3`.
- 2026-06-09: **Lead Magnet Generator — Phase 2** completed. `lib/lead-magnet-generator/prompts.ts` — `LEAD_MAGNET_SYSTEM_PROMPT` + `buildOutlinePrompt()` user prompt builder. `lib/lead-magnet-generator/outline-generator.ts` — `generateLeadMagnetOutline()` calls OpenAI with `response_format: { type: "json_object" }`, validates and normalizes all fields (title ≤80 chars, subtitle ≤160 chars, category override from input, keyBenefits sliced to 5, sections 6–8 enforced, word/page counts recomputed locally). `app/api/admin/lead-magnet-generator/generate-outline/route.ts` — Clerk-authenticated POST, `maxDuration = 30`, returns 401 for unauthenticated and 400 for missing `OPENAI_API_KEY`. Merged to main on branch `feature/lead-magnet-generator-phase-2`.
- 2026-06-09: **Lead Magnet Generator — Phase 1** completed. `sanity/schemaTypes/leadMagnetType.ts` — full Sanity document schema with 6 field groups (identity, content, leadForm, seo, generation, dates) and 18 fields; registered in `sanity/schemaTypes/index.ts`; custom sidebar entry added to `sanity/structure.ts` with `defaultOrdering` by `publishedAt` desc. `lib/lead-magnet-generator/types.ts` — all TypeScript contracts for phases 1–8 (`LeadMagnetPromptInput`, `LeadMagnetOutline`, `GeneratedLeadMagnet`, `LeadMagnetImages`, `PublishedLeadMagnet`, `LeadMagnetApiResponse`, etc.). `/lead-magnets/[slug]` + `es: /imanes-de-leads/[slug]` added to `i18n/routing.ts`. Merged to main on branch `feature/lead-magnet-generator-phase-1`.
- 2026-06-05: **Blog Post to Newsletter — Phase 2** completed. `sanity/actions/sendNewsletterAction.tsx` — custom Studio document action with confirmation dialog (live EN/ES subscriber counts, already-sent warning, success/error states); registered in `sanity.config.ts` for `post` type only; added `@sanity/ui` and `@sanity/icons` as direct deps. Merged to main on branch `feature/blogpost-to-newsletter-phase-2`.
- 2026-06-05: **Blog Post to Newsletter — Phase 1** completed. `newsletterSentAt` field added to Sanity post schema; `@portabletext/to-html` installed; `lib/email/portable-text-to-html.ts` (portable text → inline email HTML); `lib/email/newsletter-post.ts` (bilingual email template + `sendNewsletterPost()` orchestrator); `GET /api/newsletter/subscriber-counts` (Clerk-auth); `POST /api/newsletter/send-post` (locale-segmented send, duplicate prevention, force override). Merged to main on branch `feature/blogpost-to-newsletter-phase-1`.
- 2026-06-04: **Blog Generation from YouTube — Phase 1** completed. YouTube data extraction service (`lib/blog-generator/`), Clerk-authenticated API route (`/api/admin/blog-generator/extract`), shared TypeScript types, and CLAUDE.md. Merged to main on branch `feature/blog-generation-youtube`.
- 2026-06-04: **Blog Generation from YouTube — Phase 2** completed. OpenAI content generation service (`lib/blog-generator/content-generator.ts`), portable-text utilities extracted to `lib/blog-generator/portable-text.ts`, API route (`/api/admin/blog-generator/generate`), `openai` package added. Merged to main on branch `feature/blog-generation-phase-2`.
- 2026-06-04: **Blog Generation from YouTube — Phase 3** completed. OpenAI EN→ES translation service (`lib/blog-generator/translator.ts`), Sanity thumbnail upload + bilingual post creation (`lib/blog-generator/sanity-publisher.ts`), API route (`/api/admin/blog-generator/publish`). Posts published as drafts with `relatedPost` linking. Merged to main on branch `feature/blog-generation-phase-3`.
- 2026-06-04: **Blog Generation from YouTube — Phase 4** completed. Protected admin page at `/en/admin/blog-generator` with 6-stage pipeline UI (URL input → extract → generate → review/edit → publish → success). Middleware updated to protect `/admin` routes. Merged to main on branch `feature/blog-generation-phase-4`.
- 2026-06-04: **Blog Generation from YouTube — Phase 5** completed. Field-level regeneration (title/excerpt/body), CTA auto-suggestion with category mapping, publish status control (draft/published), and batch mode (up to 10 URLs). TypeScript check passes. Merged to main on branch `feature/blog-generation-phase-5`.
- 2026-06-04: **Blog Generation from YouTube — Phase 6** completed. DALL-E 3 image generation — 1 featured (1792×1024) + 3 body images (1024×1024) per post. GPT-4o generates prompts, images uploaded to Sanity, body images inserted at 25/50/75% of body blocks. Skippable step with YouTube thumbnail fallback. Committed directly to main.
- 2026-06-09: **Lead Magnet Generator — Phase 8** completed. `app/[locale]/lead-magnets/[slug]/page.tsx` — Server Component ISR landing page (`export const revalidate = 3600`); hero with `coverImage` + dark gradient overlay + "FREE DOWNLOAD" badge; 2-col `keyBenefits` grid with `CheckCircle` icons; `@portabletext/react` `description` body + `targetAudience` callout; `<LeadMagnetForm>` in a sticky card; `downloadCount` trust section with 5-star rating; footer CTA with `NEXT_PUBLIC_PHONE_NUMBER` tel link + "Browse all free guides →". `generateMetadata()` reads `seo.metaTitle/metaDescription` with fallbacks to `title/subtitle`; `og:image` from `coverImage.asset.url`. 404 on missing/draft slugs. `components/lead-magnet-form.tsx` — Client Component; name (required) + email (required, client-side regex validation) + phone (optional); `POST /api/lead-magnets/download`; success state: `window.open(pdfUrl)` + fallback `<a>` + consultation phone link. `app/api/lead-magnets/download/route.ts` — public POST (no auth); validates name + email + slug; fetches Sanity (`generatedPdfUrl` 404 if missing); creates Agent CRM contact with tags `["lead-magnet", "lead-magnet-{category}", "lead-magnet-{slug}"]` using `AGENT_CRM_PI` token (non-fatal); triggers workflow via `leadFormSettings.agentCrmWorkflowId` or `AGENT_CRM_LEAD_MAGNET_WORKFLOW_ID` env var (non-fatal); fires Meta CAPI `Lead` event via `sendMetaCapiEvent` with `content_name/content_category` custom data (non-fatal); increments `downloadCount` via Sanity write client patch (non-fatal); returns `{ success: true, data: { pdfUrl } }`. New env var: `AGENT_CRM_LEAD_MAGNET_WORKFLOW_ID`. Merged to main on branch `feature/lead-magnet-generator-phase-8`.
- 2026-06-09: **Final Expense State Pages + Blog Improvements** completed. `app/[locale]/final-expense/[state]/page.tsx` — 16-state landing pages at `/en/final-expense/[state]` with state-specific hero, FAQs, related Final Expense blog posts, `getFeStatePageLd` + `getFeStateBreadcrumbLd` JSON-LD via `<Script>`, and `generateStaticParams`. `lib/final-expense-states.ts` — `FE_STATE_SLUGS`, `FeStateSlug`, `FeStateInfo`, `FE_STATE_MAP` (16 states). Sitemap entries added. `lib/seo/jsonld.ts` — `getFeStatePageLd` (WebPage) + `getFeStateBreadcrumbLd` (Home → Final Expense → State) + `getBlogCategoryCollectionPageLd` (CollectionPage with hasPart items) + `getBlogCategoryBreadcrumbLd` (Home → Blog → Category). `app/[locale]/blog/category/[category]/page.tsx` — CollectionPage + BreadcrumbList JSON-LD injected. `components/blog-scroll-floating-cta.tsx` — scroll-triggered floating quote button (appears at 50% scroll depth, dismissible with ×, opens category-appropriate quote modal). `lib/blog-featured-image.ts` — `cloudinaryFetchedImageUrl(url, w, h)` helper (f_auto, q_auto, c_fill, g_auto). `components/blog-post-card.tsx` + related posts grid in blog post page: switched from bare `urlFor().url()` to `cloudinaryFetchedImageUrl` for WebP/AVIF delivery. `app/[locale]/blog/[slug]/page.tsx` — added `generateStaticParams` + `BlogScrollFloatingCTA`. Committed directly to main.
