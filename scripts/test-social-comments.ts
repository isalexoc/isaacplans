/** Offline checks of the comments inbox: `pnpm test:social-comments`. Shapes follow each platform's API reference. */
import assert from "node:assert/strict";
import { answeredByIsaac, commentMessage, digestMessage, instagramHidesAuthors, newComments, parseFacebookPost, parseInstagramMedia, parseThreadsConversation, parseYouTubeThreads, shouldAnnounce, statusOf } from "@/lib/social-comments/core";

const NOW = new Date("2026-12-16T18:00:00Z");
const PAGE = "740379679152872", AD = { adName: "Ad3 | Video | Precio 29.95", campaign: "Legal Shield | Video Call" };

const fbPost = { id: `${PAGE}_111`, message: "Doscientos  tamales más,\nmija", permalink_url: "https://fb/p", comments: { data: [
  { id: "111_900", message: "¿Cuánto cuesta?", from: { id: "5", name: "María López" }, created_time: "2026-12-16T17:00:00+0000", permalink_url: "https://fb/c900" },
  { id: "111_901", message: "Te escribo", from: { id: PAGE, name: "Isaac Plans Insurance" }, created_time: "2026-12-16T17:05:00+0000", parent: { id: "111_900" } },
  { id: "111_902", created_time: "2026-12-16T17:06:00+0000", attachment: { type: "sticker" } },
] } };
const fb = parseFacebookPost(fbPost, PAGE);
assert.deepEqual(fb.map((c) => [c.key, c.ours, c.parentKey, c.author]), [["facebook:900", false, null, "María López"], ["facebook:901", true, "facebook:900", "Isaac Plans Insurance"], ["facebook:902", false, null, null]]);
assert.equal(fb[0].postTitle, "Doscientos tamales más, mija");
assert.equal(fb[2].body, "[foto, sticker o enlace]");

const ig = parseInstagramMedia({ id: "77", caption: "hola", permalink: "https://ig/p/x/", comments: { data: [{ id: "1", text: "info", username: "ana", timestamp: "2026-12-16T10:00:00+0000", replies: { data: [{ id: "2", text: "claro", username: "IsaLexOC", timestamp: "2026-12-16T10:10:00+0000" }] } }] } }, "isalexoc", AD);
assert.deepEqual(ig.map((c) => [c.key, c.ours, c.parentKey, c.source, c.adName]), [["instagram:1", false, null, "ad", AD.adName], ["instagram:2", true, "instagram:1", "ad", AD.adName]]);

// Real answer on 2026-12-16, before the comments permission: text without author.
const nameless = parseInstagramMedia({ id: "78", caption: "«Doscientos tamales» hoy", comments: { data: [{ id: "9", text: "I like it", timestamp: "2026-12-16T10:00:00+0000" }] } }, "isalexoc");
assert.equal(instagramHidesAuthors(nameless), true);
assert.equal(instagramHidesAuthors(ig), false);
assert.equal(instagramHidesAuthors([]), false, "no comments is not a missing permission");
assert.equal(nameless[0].postTitle, "Doscientos tamales hoy");

const th = parseThreadsConversation({ id: "50", text: "post" }, [{ id: "51", text: "qué bonito", username: "leo", timestamp: "2026-12-16T09:00:00+0000", replied_to: { id: "50" } }, { id: "52", text: "gracias", username: "isalexoc", timestamp: "2026-12-16T09:05:00+0000", replied_to: { id: "51" }, is_reply_owned_by_me: true }], "isalexoc");
assert.deepEqual(th.map((c) => [c.key, c.ours, c.parentKey]), [["threads:51", false, null], ["threads:52", true, "threads:51"]]);

const snip = (who: string, text: string, at: string) => ({ authorDisplayName: who, authorChannelId: { value: who === "@isaac" ? "UCme" : "UCx" }, textOriginal: text, publishedAt: at });
const yt = parseYouTubeThreads([{ snippet: { videoId: "VID", topLevelComment: { id: "Ugx1", snippet: snip("@rosa", "me hizo llorar", "2026-12-16T08:00:00Z") } }, replies: { comments: [{ id: "Ugx1.r", snippet: snip("@isaac", "gracias", "2026-12-16T08:30:00Z") }] } }, { snippet: {} }], "UCme");
assert.deepEqual(yt.map((c) => [c.key, c.ours, c.parentKey, c.permalink]), [["youtube:Ugx1", false, null, "https://www.youtube.com/watch?v=VID&lc=Ugx1"], ["youtube:Ugx1.r", true, "youtube:Ugx1", "https://www.youtube.com/watch?v=VID&lc=Ugx1.r"]]);

// The same comment read twice is one, and the ad wins; known and very old ones are left out.
const asAd = parseFacebookPost({ ...fbPost, id: "999_111" }, PAGE, AD);
const fresh = newComments([...fb, ...asAd], new Set(["facebook:901"]), NOW);
assert.deepEqual(fresh.map((c) => [c.key, c.source]), [["facebook:900", "ad"], ["facebook:902", "ad"]]);
assert.equal(newComments([{ ...fb[0], commentedAt: new Date("2026-09-01T00:00:00Z") }], new Set(), NOW).length, 0);
assert.equal(newComments([{ ...fb[0], commentedAt: new Date("nonsense") }], new Set(), NOW).length, 0, "a broken date never gets in");

assert.equal(shouldAnnounce(fb[0], NOW), true);
assert.equal(shouldAnnounce(fb[1], NOW), false, "never announces Isaac's own replies");
assert.equal(shouldAnnounce({ ours: false, commentedAt: new Date("2026-12-10T00:00:00Z") }, NOW), false, "the first run is silent about old ones");

// Real gaps seen on 2026-12-16: the CRM answers in 40 seconds, Isaac in hours.
const at = (s: string) => new Date(s);
const asked = { key: "instagram:a", ours: false, parentKey: null, commentedAt: at("2026-12-14T10:00:00Z") };
assert.deepEqual([...answeredByIsaac([asked, { key: "instagram:r", ours: true, parentKey: "instagram:a", commentedAt: at("2026-12-14T10:00:40Z") }])], [], "an automatic reply leaves it waiting");
assert.deepEqual([...answeredByIsaac([asked, { key: "instagram:r", ours: true, parentKey: "instagram:a", commentedAt: at("2026-12-14T15:00:00Z") }])], ["instagram:a"]);
assert.deepEqual([...answeredByIsaac([asked, { key: "instagram:r", ours: false, parentKey: "instagram:a", commentedAt: at("2026-12-14T15:00:00Z") }])], [], "someone else's reply isn't Isaac's");

// The real errors seen on 2026-12-16.
assert.equal(statusOf({ code: 10, message: "(#10) This endpoint requires the 'pages_read_user_content' permission" }).status, "no_permission");
assert.equal(statusOf({ code: 403, message: "Request had insufficient authentication scopes." }).status, "no_permission");
assert.equal(statusOf({ code: 190, message: "Error validating access token: The session has been invalidated" }).status, "reconnect");
assert.equal(statusOf({ code: 2, message: "An unexpected error has occurred. Please retry" }).status, "error");

assert.equal(commentMessage({ ...fb[0], source: "ad", ...AD }), "💬 Facebook · María López\n“¿Cuánto cuesta?”\n\n📣 Anuncio «Ad3 | Video | Precio 29.95» · Legal Shield | Video Call");
const many = digestMessage(Array.from({ length: 10 }, () => fb[0]));
assert.match(many, /^💬 10 comentarios nuevos/); assert.match(many, /…y 2 más$/);
console.log("social comments: ok");

// ── answering ──
const answer = async () => {
  const { businessOf, replyProblem, replyTarget, replyWarnings, WHATSAPP } = await import("@/lib/social-comments/reply-rules");
  assert.equal(businessOf({ campaign: "11-23-26 | Legal Shield | Video Call | 1", adName: "Ad1", postTitle: null }), "legal_shield");
  assert.equal(businessOf({ campaign: "10-29-2026 | IUL | Lead Form | 19 states", adName: null, postTitle: null }), "insurance");
  assert.notEqual(WHATSAPP.insurance, WHATSAPP.legal_shield);

  // Isaac's real answers are fine; the risky ones are pointed out.
  for (const ok of ["¡Hola! Con gusto le damos toda la información 🙏 Escríbanos por WhatsApp al (540) 681-3507", "¡Amén! Muchas gracias por sus bendiciones 🙏", "Escríbanos por WhatsApp y le atendemos lo antes posible."]) assert.deepEqual(replyWarnings(ok), [], ok);
  assert.deepEqual(replyWarnings("Es una inversión garantizada del 8%").length, 3);
  assert.deepEqual(replyWarnings("Los planes empiezan desde $29.95 al mes"), ["da un precio en público"]);
  assert.deepEqual(replyWarnings("Mándeme su número de teléfono por aquí"), ["le pide datos personales en público"]);

  assert.equal(replyProblem("instagram", "x".repeat(301)), "Es muy larga: el máximo son 300 caracteres.");
  assert.equal(replyProblem("facebook", "x".repeat(301)), null);
  assert.match(replyProblem("threads", "   ") ?? "", /primero/);

  // Instagram and YouTube: an answer to a reply goes to the first comment and names the person. Facebook and Threads: to that very one.
  const base = { externalId: "77", parentKey: "instagram:11", author: "ana" };
  assert.deepEqual(replyTarget({ platform: "instagram", ...base }, " hola "), { id: "11", text: "@ana hola" });
  assert.deepEqual(replyTarget({ platform: "instagram", ...base, parentKey: null }, "hola"), { id: "77", text: "hola" });
  assert.deepEqual(replyTarget({ platform: "youtube", externalId: "Ugx1.r9", parentKey: "youtube:Ugx1", author: "@rosa" }, "gracias @Rosa"), { id: "Ugx1", text: "gracias @Rosa" });
  assert.deepEqual(replyTarget({ platform: "facebook", externalId: "1_2", parentKey: "facebook:1", author: "Ana" }, "hola"), { id: "1_2", text: "hola" });
  console.log("comment replies: ok");
};
answer().catch((e) => { console.error(e); process.exit(1); });
