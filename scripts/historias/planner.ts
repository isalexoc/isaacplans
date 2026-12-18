/**
 * The writers' room: Claude plans one episode as structured JSON (cast, scenes, edit, captions), code checks
 * what can be checked (timing budgets, references, banned wording), then a second Claude call reviews it
 * cold for compliance and craft. Problems go back to the writer (same conversation) until clean.
 */
import { existsSync, readFileSync } from "node:fs";
import { AGENT_LINE, BIBLE_FILE, IDEAS_FILE, IUL_URL, MUSIC_MOODS, NARRATORS, PHONE, RESEARCH_FILE } from "./config";
import { ask, askOnce, startConversation } from "./claude";
import { COMPLIANCE_RULES, FOOTER, VIDEO_MODEL_RULES, complianceProblems } from "./rules";
import { tokens } from "./align";
import { WHATSAPP_BRIEF, whatsappProblems } from "./share";
import { castIndex, type EpisodeRecord } from "./state";
import { log } from "./util";

export type Line = { speaker: string; text: string; delivery: string };
export type Scene = {
  key: string; kind: "dialogue" | "broll"; mode: "first_frame" | "reference" | "text";
  setting: string; camera: string; cast: string[]; action: string; lines: Line[]; duration: number;
  extension: { used: boolean; duration: number; action: string; lines: Line[] };
  shots: string[]; ambience: string;
};
export type Beat = {
  type: "line" | "picture" | "narration"; scene: string; line: number; hold: number;
  cover_scene: string; cover_shot: number; seconds: number; text: string; narrator: "narrador" | "narradora" | "none";
  shots: { scene: string; shot: number }[];
};
export type CastMember = { key: string; name: string; kind: "adult" | "child"; age: number; gender: "male" | "female"; look: string; voice: string; recurring: boolean };
export type Plan = {
  idea_id: number; title: string; slug: string; format: string; pillar: string; logline: string; strategy: string;
  cast: CastMember[]; scenes: Scene[]; edit: Beat[]; music: string;
  captions: {
    hook_quote: string; story: string; bridge: string; share_line: string; cta_keyword: string;
    youtube_title: string; youtube_tags: string[]; threads_text: string; gbp_title: string; gbp_subtitle: string; hashtags: string[];
    /** For Isaac's own WhatsApp Status (episodes planned before 2026-12-16 don't have it). */
    whatsapp_text?: string;
  };
};

const str = { type: "string" } as const, int = { type: "integer" } as const, num = { type: "number" } as const, bool = { type: "boolean" } as const;
const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items: unknown) => ({ type: "array", items });
const LINE = obj({ speaker: str, text: str, delivery: str });

export const PLAN_SCHEMA = obj({
  idea_id: int, title: str, slug: str,
  format: { type: "string", enum: ["drama", "confesion", "dialogo", "voz_en_off", "pov", "carta", "otro"] },
  pillar: { type: "string", enum: ["retiro", "proteccion", "gastos_finales", "legado", "beneficios_en_vida", "sacrificio", "otro"] },
  logline: str, strategy: str,
  cast: arr(obj({ key: str, name: str, kind: { type: "string", enum: ["adult", "child"] }, age: int, gender: { type: "string", enum: ["male", "female"] }, look: str, voice: str, recurring: bool })),
  scenes: arr(obj({
    key: str, kind: { type: "string", enum: ["dialogue", "broll"] }, mode: { type: "string", enum: ["first_frame", "reference", "text"] },
    setting: str, camera: str, cast: arr(str), action: str, lines: arr(LINE), duration: int,
    extension: obj({ used: bool, duration: int, action: str, lines: arr(LINE) }),
    shots: arr(str), ambience: str,
  })),
  edit: arr(obj({
    type: { type: "string", enum: ["line", "picture", "narration"] }, scene: str, line: int, hold: num,
    cover_scene: str, cover_shot: int, seconds: num, text: str, narrator: { type: "string", enum: ["narrador", "narradora", "none"] },
    shots: arr(obj({ scene: str, shot: int })),
  })),
  music: { type: "string", enum: Object.keys(MUSIC_MOODS) },
  captions: obj({
    hook_quote: str, story: str, bridge: str, share_line: str, cta_keyword: str, youtube_title: str, youtube_tags: arr(str),
    threads_text: str, gbp_title: str, gbp_subtitle: str, hashtags: arr(str), whatsapp_text: str,
  }),
});

const REVIEW_SCHEMA = obj({ approved: bool, problems: arr(str), notes: str });

/** Shape check against PLAN_SCHEMA (the plan comes back as free JSON: the strict grammar is too large). */
export function shapeErrors(v: unknown, s: any = PLAN_SCHEMA, at = "plan"): string[] {
  if (s.type === "object") {
    if (!v || typeof v !== "object" || Array.isArray(v)) return [`${at} must be an object`];
    const o = v as Record<string, unknown>;
    return [
      ...Object.keys(s.properties).filter((k) => !(k in o)).map((k) => `${at}.${k} is missing`),
      ...Object.keys(o).filter((k) => !(k in s.properties)).map((k) => `${at}.${k} is not a field`),
      ...Object.keys(s.properties).filter((k) => k in o).flatMap((k) => shapeErrors(o[k], s.properties[k], `${at}.${k}`)),
    ];
  }
  if (s.type === "array") return Array.isArray(v) ? v.flatMap((x, i) => shapeErrors(x, s.items, `${at}[${i}]`)) : [`${at} must be an array`];
  if (s.type === "string") return typeof v !== "string" ? [`${at} must be a string`] : s.enum && !s.enum.includes(v) ? [`${at} must be one of ${s.enum.join("|")}`] : [];
  if (s.type === "integer") return Number.isInteger(v) ? [] : [`${at} must be an integer`];
  if (s.type === "number") return typeof v === "number" ? [] : [`${at} must be a number`];
  if (s.type === "boolean") return typeof v === "boolean" ? [] : [`${at} must be true or false`];
  return [];
}

const SYSTEM = `You are the head writer and director of "Historias IUL", a daily series of short vertical videos in Spanish for Isaac Orraiz, a licensed life insurance agent who serves Hispanic working families in the United States. Each episode is a self-contained, emotionally true micro-story (about 55–85 seconds) played by AI actors, published to TikTok, Instagram Reels, Facebook Reels, YouTube Shorts, Threads and Google Business. Its job is to stop the scroll in the first second, make the viewer feel a real pain of working families, show that a life insurance policy can protect the family today and accumulate cash value for later, and move them to write to Isaac or share the video.

You write the plan as JSON that a pipeline turns into a finished video without a human editor, so it must be exact.

Craft:
- Open on a line of dialogue already in conflict (no establishing shot, no slow start). The first spoken words are the hook.
- Show, don't explain. One clear emotional turn. Natural Latin American Spanish as real families talk (Mexican neutral by default; other accents when the character's origin calls for it).
- The product appears briefly and naturally (a character says it in plain words), never as a sales pitch. The last beat gives the viewer something to do (share it with someone, or write to Isaac).
- Vary format, setting, characters, pillar and hook from recent episodes. Follow the series bible and research below.
${VIDEO_MODEL_RULES}
${COMPLIANCE_RULES}

The JSON you return:
- idea_id: the id of the idea-bank entry you developed, or -1 for your own idea. slug: short lowercase-dashed version of the title.
- cast: every person on screen. key = short lowercase id. look = precise English description (age, build, skin, hair, face, wardrobe kept identical across scenes: clean everyday clothes, no stains or work dirt). voice = English description (accent, timbre, emotion). recurring = true only if the key is one of the recurring cast listed.
- scenes: key "s1", "s2"…; kind dialogue (people talk) or broll (montage, no lines); mode: first_frame (we first paint the opening frame with the cast portraits, best look; NOT allowed when a child is in the scene), reference (portraits only as face references; required when a child is in the scene), text (no references, e.g. b-roll of hands, places, crowds). setting/camera/action/ambience in English; lines in Spanish (speaker = cast key). duration 4–15. extension: used=true only to continue the same shot (same camera, same people) for more lines, duration 4–10 (the video model refuses longer); otherwise used=false, duration 0, empty action and lines. shots: for broll only, 3–5 one-sentence English shot descriptions; [] for dialogue.
- edit: the final cut, in order, audio-led. Beat types: line (scene + line index counting base lines then extension lines; hold = seconds of silent reaction kept after the line, 0–2.5; cover_scene/cover_shot = a broll scene and shot index to show over this line while its audio keeps playing, or "" and -1), picture (one broll shot shown for "seconds", 1–4, with its ambience: shots = [{scene, shot}] with exactly one entry), narration (voice-over "text" in Spanish spoken by narrador or narradora over the listed broll "shots"; keep it to what those shots can cover, about 2.6 words per second). Unused fields: scene "", line -1, hold 0, cover_scene "", cover_shot -1, seconds 0, text "", narrator "none", shots []. Every dialogue line must be used exactly once, in an order that tells the story. The first beat is the hook line (or narration).
- music: one mood key.
- captions (Spanish): hook_quote = the opening line exactly as spoken; story = 2–3 sentences that retell the episode; bridge = one or two plain sentences connecting the story to life insurance that protects the family and can accumulate cash value ("puede acumular valor en efectivo"); share_line = "Mándale este video a…" style; cta_keyword = ONE uppercase word the viewer can send (e.g. RETIRO, FAMILIA, PLAN); youtube_title ≤ 90 characters, searchable; youtube_tags 6–10; threads_text ≤ 260 characters; gbp_title ≤ 32 characters (for a branded image); gbp_subtitle ≤ 70 characters; hashtags 3–5 without spaces (each starting with #), most important first (the first one is also the Threads topic); ${WHATSAPP_BRIEF}. Don't add the agent name, phone, links or disclaimers: the pipeline adds them. Never mention AI, artificial intelligence, actors or "dramatización" anywhere (dialogue, narration, captions): Isaac's rule.`;

function words(s: string) { return tokens(s).length; }

/** Speech that fits a generation of `sec` seconds. */
export const wordBudget = (sec: number) => Math.floor(2.2 * (sec - 1));

/** Work dirt on clothes (Isaac, 2026-12-18: "too exaggerated"). Hands or a paint can in a shot are fine; this is about wardrobe. */
export const WORK_DIRT = /\b(paint[- ]?(splatter(ed)?|speckled|spattered|stained|spotted|smeared)|(splatter|speckl|spatter|smear|smudg|streak)\w*\s+(with|of)\s+(paint|plaster|drywall|dust|grease|mud|grime|cement)|(dried|wet|white|pale[- ]?\w+)\s+paint\b|drywall dust|plaster dust|grease spots?|dust[- ](streaked|covered)|heavily (spotted|stained)|covered in (paint|dust|plaster|grease|mud|grime))/i;

export function allLines(sc: Scene): Line[] {
  return [...sc.lines, ...(sc.extension.used ? sc.extension.lines : [])];
}

export function estimateSeconds(p: Plan): number {
  let t = 0;
  for (const b of p.edit) {
    if (b.type === "line") {
      const sc = p.scenes.find((s) => s.key === b.scene);
      const l = sc ? allLines(sc)[b.line] : undefined;
      t += (l ? words(l.text) / 2.5 : 1) + 0.35 + Math.max(0, b.hold);
    } else if (b.type === "picture") t += b.seconds;
    else t += words(b.text) / 2.6 + 0.35;
  }
  return t + 0.8;
}

export function validatePlan(p: Plan): string[] {
  const shape = shapeErrors(p);
  if (shape.length) return shape.slice(0, 40);
  const errs: string[] = [];
  for (const c of p.cast) if (WORK_DIRT.test(c.look)) errs.push(`cast ${c.key}: clean everyday clothes, no stains or work dirt ("${c.look.match(WORK_DIRT)![0]}")`);
  for (const s of p.scenes) for (const t of [s.setting, s.action, s.extension.action, ...s.shots]) if (WORK_DIRT.test(t) && /\b(shirt|t-shirt|pants|jeans|clothes|overalls|apron|sleeve|polo|hoodie|jacket|uniform|boots)\b/i.test(t)) errs.push(`scene ${s.key}: no paint, dust or grease on the clothes ("${t.match(WORK_DIRT)![0]}")`);
  const cast = new Map(p.cast.map((c) => [c.key, c]));
  const scenes = new Map(p.scenes.map((s) => [s.key, s]));
  const recurring = new Set(castIndex().map((c) => c.key));
  if (!/^[a-z0-9-]{3,48}$/.test(p.slug)) errs.push("slug must be 3–48 chars of a-z, 0-9 and -");
  for (const c of p.cast) {
    if (c.recurring && !recurring.has(c.key)) errs.push(`cast ${c.key}: recurring=true but no recurring character has that key`);
    if (c.kind === "child" && c.age >= 18) errs.push(`cast ${c.key}: child must be under 18`);
    if (c.kind === "adult" && c.age < 18) errs.push(`cast ${c.key}: adult under 18`);
  }
  for (const s of p.scenes) {
    const hasChild = s.cast.some((k) => cast.get(k)?.kind === "child");
    for (const k of s.cast) if (!cast.has(k)) errs.push(`scene ${s.key}: unknown cast key ${k}`);
    if (s.duration < 4 || s.duration > 15) errs.push(`scene ${s.key}: duration must be 4–15`);
    if (hasChild && s.mode === "first_frame") errs.push(`scene ${s.key}: a child is in the scene, so mode must be reference (or text)`);
    if (s.mode === "reference" && !s.cast.some((k) => cast.get(k)?.kind === "adult")) errs.push(`scene ${s.key}: mode reference needs an adult in the scene`);
    if (s.mode === "first_frame" && !s.cast.length) errs.push(`scene ${s.key}: mode first_frame needs cast`);
    if (s.kind === "broll") {
      if (s.lines.length || s.extension.used) errs.push(`scene ${s.key}: broll has no lines and no extension`);
      if (s.shots.length < 2 || s.shots.length > 5) errs.push(`scene ${s.key}: broll needs 2–5 shots`);
      if (s.shots.length * 2.5 > s.duration + 1) errs.push(`scene ${s.key}: ${s.shots.length} shots need about ${s.shots.length * 3}s`);
    } else {
      if (!s.lines.length) errs.push(`scene ${s.key}: dialogue scene without lines`);
      const w = s.lines.reduce((n, l) => n + words(l.text), 0);
      if (w > wordBudget(s.duration)) errs.push(`scene ${s.key}: ${w} words in ${s.duration}s (max ${wordBudget(s.duration)}): cut words or lengthen`);
      if (s.extension.used) {
        const we = s.extension.lines.reduce((n, l) => n + words(l.text), 0);
        if (s.extension.duration < 4 || s.extension.duration > 10) errs.push(`scene ${s.key}: extension duration must be 4–10 (the video model refuses longer extensions)`);
        if (s.duration + s.extension.duration > 30) errs.push(`scene ${s.key}: scene + extension over 30s`);
        if (we > wordBudget(s.extension.duration + 1)) errs.push(`scene ${s.key}: extension has ${we} words in ${s.extension.duration}s (max ${wordBudget(s.extension.duration + 1)})`);
      }
      for (const l of allLines(s)) {
        if (!cast.has(l.speaker)) errs.push(`scene ${s.key}: speaker ${l.speaker} not in cast`);
        else if (!s.cast.includes(l.speaker)) errs.push(`scene ${s.key}: speaker ${l.speaker} is not listed in the scene's cast`);
        if (/\d/.test(l.text)) errs.push(`scene ${s.key}: write numbers in words ("${l.text}")`);
      }
      if (s.lines.length > 3 || (s.extension.used && s.extension.lines.length > 3)) errs.push(`scene ${s.key}: at most 3 lines per generation`);
    }
  }
  const used = new Set<string>();
  p.edit.forEach((b, i) => {
    const at = `edit[${i}]`;
    if (b.type === "line") {
      const s = scenes.get(b.scene);
      if (!s || s.kind !== "dialogue") { errs.push(`${at}: line beat must point to a dialogue scene`); return; }
      if (b.line < 0 || b.line >= allLines(s).length) errs.push(`${at}: scene ${b.scene} has no line ${b.line}`);
      const id = `${b.scene}:${b.line}`;
      if (used.has(id)) errs.push(`${at}: line ${id} used twice`);
      used.add(id);
      if (b.hold < 0 || b.hold > 3) errs.push(`${at}: hold must be 0–2.5`);
      if (b.cover_scene) {
        const c = scenes.get(b.cover_scene);
        if (!c || c.kind !== "broll") errs.push(`${at}: cover_scene must be a broll scene`);
        else if (b.cover_shot < 0 || b.cover_shot >= c.shots.length) errs.push(`${at}: cover_shot out of range`);
      }
    } else if (b.type === "picture") {
      const sh = b.shots[0];
      const s = sh ? scenes.get(sh.scene) : undefined;
      if (b.shots.length !== 1 || !s || s.kind !== "broll" || sh.shot < 0 || sh.shot >= s.shots.length) errs.push(`${at}: picture beat needs shots = [one {scene, shot}] of a broll scene`);
      if (b.seconds < 0.8 || b.seconds > 4) errs.push(`${at}: picture seconds must be 1–4`);
      if (i === 0 && b.seconds > 1.5) errs.push("the episode must open on the hook, not a long picture");
    } else {
      if (b.narrator === "none" || !(b.narrator in NARRATORS)) errs.push(`${at}: narration needs narrador or narradora`);
      if (!b.text.trim()) errs.push(`${at}: narration text is empty`);
      if (/\d/.test(b.text)) errs.push(`${at}: write numbers in words`);
      if (!b.shots.length) errs.push(`${at}: narration needs shots to show`);
      for (const sh of b.shots) {
        const s = scenes.get(sh.scene);
        if (!s || s.kind !== "broll" || sh.shot < 0 || sh.shot >= s.shots.length) errs.push(`${at}: bad shot ${sh.scene}/${sh.shot}`);
      }
      const need = words(b.text) / 2.6;
      if (need > b.shots.length * 3.2 + 0.5) errs.push(`${at}: narration of ~${need.toFixed(1)}s needs more shots (${b.shots.length} × ~3s)`);
    }
  });
  for (const s of p.scenes) if (s.kind === "dialogue") allLines(s).forEach((_, i) => { if (!used.has(`${s.key}:${i}`)) errs.push(`line ${s.key}:${i} is never used in the edit`); });
  const est = estimateSeconds(p);
  if (est < 40 || est > 88) errs.push(`estimated length ${est.toFixed(0)}s: aim for 55–80s (WhatsApp Status cuts a video at 90)`);
  const c = p.captions;
  if (c.youtube_title.length > 95) errs.push("youtube_title over 95 characters");
  if ([...c.threads_text].length > 280) errs.push("threads_text over 280 characters");
  if (c.gbp_title.length > 34) errs.push("gbp_title over 34 characters");
  if (c.gbp_subtitle.length > 75) errs.push("gbp_subtitle over 75 characters");
  if (!/^[A-ZÁÉÍÓÚÑ]{3,12}$/.test(c.cta_keyword)) errs.push("cta_keyword must be one uppercase word");
  if (c.hashtags.length > 5 || c.hashtags.some((h) => !/^#[\p{L}\p{N}_]+$/u.test(h))) errs.push("hashtags: 3–5, each #word");
  errs.push(...whatsappProblems(c.whatsapp_text ?? "").filter((x) => !x.startsWith("captions.")));
  // compliance on every Spanish string
  for (const s of p.scenes) for (const l of allLines(s)) errs.push(...complianceProblems(`scene ${s.key} line`, l.text));
  for (const b of p.edit) if (b.type === "narration") errs.push(...complianceProblems("narration", b.text));
  for (const [k, v] of Object.entries(c)) errs.push(...complianceProblems(`captions.${k}`, Array.isArray(v) ? v.join(" ") : v ?? ""));
  errs.push(...complianceProblems("title", p.title));
  return errs;
}

function readOr(p: string, fallback: string): string { return existsSync(p) ? readFileSync(p, "utf8") : fallback; }

function briefing(history: EpisodeRecord[], number: number, airDate: string): string {
  const recent = history.slice(-21).map((e) => {
    const m = e.metrics ? ` | métricas: ${JSON.stringify(e.metrics.totals ?? {})}` : "";
    return `- Ep${String(e.number).padStart(2, "0")} «${e.title}» [${e.format}/${e.pillar}] gancho: «${e.hook}»${e.status !== "published" ? ` (${e.status})` : ""}${m}`;
  }).join("\n") || "(none yet)";
  const ideas = readOr(IDEAS_FILE, "[]");
  const cast = castIndex().map((c) => `- ${c.key}: ${c.name}, ${c.age}, ${c.description} (apareció en: ${c.episodes.join(", ")})`).join("\n") || "(none)";
  return [
    `# Series bible\n${readOr(BIBLE_FILE, "(missing)")}`,
    `# Research digest\n${readOr(RESEARCH_FILE, "(missing)")}`,
    `# Episodes so far (latest last)\n${recent}`,
    `# Recurring cast you may bring back (use the same key, recurring=true; their portrait is reused)\n${cast}`,
    `# Idea bank (JSON; ideas marked used were already made)\n${ideas}`,
    `# Today\nToday is ${new Date().toISOString().slice(0, 10)}. Write episode ${number}; it airs on ${airDate} at 9 PM New York time (respect seasonal air windows in the idea bank). Pick the strongest idea for today (from the bank or a better one of your own) given what was published recently and how it performed. Return the plan JSON.`,
  ].join("\n\n");
}

/** Plan one episode. Returns the plan and the Claude spend. Throws if it cannot get a clean plan. */
export async function planEpisode(history: EpisodeRecord[], number: number, airDate: string): Promise<{ plan: Plan; usd: number }> {
  const conv = startConversation(`${SYSTEM}\n\nReturn exactly one JSON object that matches this JSON Schema (every field required, no other fields), with no text before or after it:\n${JSON.stringify(PLAN_SCHEMA)}`, null);
  let plan = await ask<Plan>(conv, briefing(history, number, airDate), "high");
  let reviewUsd = 0;
  for (let round = 1; round <= 4; round++) {
    const errs = validatePlan(plan);
    if (errs.length) {
      log(`  plan round ${round}: ${errs.length} problem(s): ${errs.slice(0, 4).join(" | ")}`);
      plan = await ask<Plan>(conv, `The pipeline found these problems. Fix all of them and return the whole corrected plan:\n- ${errs.join("\n- ")}`, "high");
      continue;
    }
    const review = await askOnce<{ approved: boolean; problems: string[]; notes: string }>(
      `You review episode plans for "Historias IUL" before production: a strict insurance-advertising compliance officer and a demanding short-form story editor in one. Approve only if a licensed agent could publish it with no compliance risk and it would genuinely hold a Hispanic working-class viewer for a minute. Judge: the rules below, whether the hook lands in the first second, whether the emotion is earned and the Spanish natural, whether the product mention is accurate and brief, whether every scene is something the video model can make. List concrete problems (each one actionable). Minor taste preferences are not problems.\n${COMPLIANCE_RULES}\n${VIDEO_MODEL_RULES}`,
      REVIEW_SCHEMA, `Plan to review:\n${JSON.stringify(plan, null, 1)}`, "high");
    reviewUsd += review.usd;
    if (review.data.approved && !review.data.problems.length) {
      log(`  plan approved in round ${round}: «${plan.title}» (${plan.format}/${plan.pillar}, ~${estimateSeconds(plan).toFixed(0)}s)`);
      return { plan, usd: conv.usd + reviewUsd };
    }
    log(`  review round ${round}: ${review.data.problems.length} problem(s): ${review.data.problems.slice(0, 3).join(" | ")}`);
    plan = await ask<Plan>(conv, `The reviewer did not approve it yet. Fix these and return the whole corrected plan:\n- ${review.data.problems.join("\n- ")}`, "high");
  }
  const last = validatePlan(plan);
  if (last.length) throw new Error(`no clean plan after 4 rounds: ${last.join(" | ")}`);
  return { plan, usd: conv.usd + reviewUsd };
}

/** The finished per-platform copy. Code adds the agent line, contact line, link and disclaimers (no AI mention: Isaac's rule, 2026-12-13). */
export function buildCaptions(p: Plan) {
  const c = p.captions;
  const iul = /valor en efectivo|acumul|IUL|retiro|pr[eé]stamo/i.test(`${c.bridge} ${c.story}`);
  const hook = `«${c.hook_quote.replace(/^[«"]|[»"]$/g, "")}»`;
  const kw = c.cta_keyword;
  const tags = (n: number) => c.hashtags.slice(0, n).join(" ");
  const disclaimer = iul ? `\n\n${FOOTER.iulDisclaimer}` : "";
  const body = `${hook}\n\n${c.story}\n\n${c.bridge}`;
  const cta = (where: string) => `👉 Escríbeme «${kw}» ${where} y, ${FOOTER.contactLine}, en español y sin compromiso.`;
  const threadsFull = `${hook}\n\n${c.threads_text}\n\nEscríbeme «${kw}» o al WhatsApp ${PHONE}.${iul ? `\n\n${FOOTER.iulShort}` : ""}\n\n${c.hashtags[0] ?? ""}`.trim();
  return {
    facebook: { caption: `${body}\n\n${cta(`por Messenger o por WhatsApp al ${PHONE}`)}\n🔗 ${IUL_URL}\n\n📲 ${c.share_line}${disclaimer}${FOOTER.long}\n\n${tags(3)}` },
    instagram: { caption: `${body}\n\n${cta(`por mensaje directo o por WhatsApp al ${PHONE}`)} Más información en el enlace de mi perfil.\n\n📲 ${c.share_line}${disclaimer}${FOOTER.long}\n\n${tags(5)}` },
    tiktok: {
      caption: `${hook} ${c.story} ${c.bridge} 👉 Escríbeme «${kw}» por mensaje o al WhatsApp ${PHONE} y, ${FOOTER.contactLine}. ${c.share_line}${iul ? ` ${FOOTER.iulDisclaimer}` : ""} ${AGENT_LINE} ${tags(5)}`.replace(/\s+/g, " ").trim(),
      privacy: "PUBLIC_TO_EVERYONE",
    },
    youtube: {
      title: c.youtube_title,
      description: `${body}\n\nEscríbeme por WhatsApp al ${PHONE} y, ${FOOTER.contactLine}, en español y sin compromiso.\nMás información: ${IUL_URL}${disclaimer}${FOOTER.long}\n\n${tags(3)}`.replace(/[<>]/g, ""),
      tags: c.youtube_tags.slice(0, 12),
    },
    threads: { text: [...threadsFull].length <= 500 ? threadsFull : `${hook}\n\nEscríbeme «${kw}» o al WhatsApp ${PHONE}.\n\n${c.hashtags[0] ?? ""}`.trim() },
    // Google Business: no phone number in the text (its Call button covers that), no hashtags.
    google_business: {
      summary: `Nueva historia: «${p.title}». ${c.story} ${c.bridge} Escríbenos y, como agentes de seguros con licencia, te orientamos en español y sin compromiso. Mira la historia completa en nuestro YouTube, Facebook e Instagram.${iul ? ` ${FOOTER.iulShort}` : ""}`.slice(0, 1490),
      url: IUL_URL,
    },
  };
}
