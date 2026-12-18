/**
 * Plan → finished video. Each scene is generated, then checked: the dialogue against the script (Scribe +
 * alignment), the voice and the lips of every phrase against the person who should be speaking (speakers.ts), and
 * the picture by Claude looking at frames. A failed scene is generated again with a fix; a phrase that only came
 * out of the wrong mouth is covered with another shot instead, which costs nothing.
 * The edit is audio-led (the spoken lines decide the timing), b-roll covers lines when the plan says so,
 * a music bed goes under, and the last picture runs on for a moment under the music.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  FPS, IMAGE_USD, MAX_USD_PER_EPISODE, MUSIC_DIR, MUSIC_MOODS, NARRATORS, OMNI_USD_PER_SEC,
} from "./config";
import { askOnce, imageBlock } from "./claude";
import { music as makeMusic, scribe, tts, type Word } from "./eleven";
import { GeminiRefusedError, imageGenerate, omniGenerate, whoSpeaks } from "./gemini";
import {
  buildVoice, contactSheet, extractAudio, finalRender, fitUnder, lufs, master, phoneCopy, probe, sceneCuts, still, toFrames, videoSegment, type AudioPart,
} from "./media";
import { alignLines, similarity, tokens, wordsBetweenLines, type LineSpan } from "./align";
import { allLines, type CastMember, type Plan, type Scene } from "./planner";
import { castIndex } from "./state";
import { ensureDir, log, pool, Spend, writeJson } from "./util";
import { VIDEO_MODEL_RULES } from "./rules";
import { chooseShots, coversFor, phrasesOf, readLips, wrongVoices, type Cover } from "./speakers";

export class BudgetError extends Error {}
/** Run a paid generation: budget check first, cost recorded only when Google delivered. */
type Billed = <T>(what: string, usd: number, fn: () => Promise<T>) => Promise<T>;
export class HoldError extends Error {}

type SceneResult = {
  key: string; clip: string; dur: number; words: Word[]; spans: LineSpan[]; cuts: number[]; attempts: number;
  interactionIds: string[]; qa: { audio: string; visual: string; speakers?: string };
  /** Stretches of the take to hide because the wrong person mouths the words. */
  covers?: Cover[];
};

const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const RESTAGE_SCHEMA = obj({ setting: { type: "string" }, camera: { type: "string" }, action: { type: "string" }, extension_action: { type: "string" }, deliveries: { type: "array", items: { type: "string" } }, what_changed: { type: "string" } });
const VISUAL_SCHEMA = obj({ ok: { type: "boolean" }, problems: { type: "array", items: { type: "string" } }, prompt_fix: { type: "string" } });

const describe = (c: CastMember) => `${c.name} (${c.kind === "child" ? `a ${c.age}-year-old ${c.gender === "male" ? "boy" : "girl"}` : `${c.age}-year-old ${c.gender === "male" ? "man" : "woman"}`}; ${c.look})`;
const TAKE_TURNS = "They take turns: only the person who is speaking moves their lips, and the others listen with their mouths closed.";
const CLEAN = "Raw, unedited footage: the picture is completely clean, with nothing written or overlaid on it at any moment.";

export type ProduceOptions = {
  /** Whose video it is, for the reviewers (default: Isaac's series). */
  who?: string;
  /** Opening images already made and approved, by scene key: used as the first frame instead of generating one. */
  frames?: Record<string, string>;
  /** Writing that belongs in a scene (a letterhead…), by scene key: kept, and allowed by the reviewers. */
  propText?: Record<string, string>;
  /** Voice for the narration beats instead of the series narrators (ElevenLabs voice id and model). */
  narrator?: { id: string; model: string };
};

export async function produceEpisode(plan: Plan, folder: string, spend: Spend, opts: ProduceOptions = {}): Promise<{ video: string; phone: string; srt: string; qa: unknown; seconds: number }> {
  const who = opts.who ?? "a licensed insurance agent";
  const work = ensureDir(`${folder}/_trabajo`);
  const gen = ensureDir(`${work}/gen`), qaDir = ensureDir(`${work}/qa`), out = ensureDir(`${work}/out`);
  const cast = new Map(plan.cast.map((c) => [c.key, c]));
  /**
   * Budget check first; the cost is recorded only once Google made the thing. A request Google rejects
   * (an invalid one, or a refusal before generating) isn't billed; a video it generated and then blocked
   * for safety is counted, to stay on the safe side.
   */
  const billed: Billed = async (what, usd, fn) => {
    if (!spend.canSpend(usd)) throw new BudgetError(`budget of ${MAX_USD_PER_EPISODE} reached before "${what}" (spent ${spend.total.toFixed(2)})`);
    try {
      const r = await fn();
      spend.add(what, usd);
      return r;
    } catch (e) {
      if (e instanceof GeminiRefusedError && /filtered out|was filtered/i.test(e.message)) spend.add(`${what} (blocked by the safety filter)`, usd);
      throw e;
    }
  };

  // ── 1. portraits (adults only) ────────────────────────────────────────────
  const portraits = new Map<string, string>();
  const recurring = new Map(castIndex().map((c) => [c.key, c]));
  for (const c of plan.cast.filter((x) => x.kind === "adult")) {
    const p = `${ensureDir(`${work}/cast`)}/${c.key}.png`;
    const rec = c.recurring ? recurring.get(c.key) : undefined;
    if (rec && existsSync(rec.portrait)) { copyFileSync(rec.portrait, p); portraits.set(c.key, p); continue; }
    if (!existsSync(p)) {
      await billed(`portrait ${c.key}`, IMAGE_USD, () => imageGenerate(`Photorealistic vertical portrait photograph taken with a good phone camera in soft natural window light: ${describe(c)}. Upper body, looking at the camera with a calm natural expression, real skin texture, a plain softly blurred home background. One person only. No text, no watermark, no logo, no jewelry with writing.`, [], p, "3:4"));
    }
    portraits.set(c.key, p);
  }
  if (portraits.size) {
    const check = await askOnce<{ ok: boolean; problems: string[]; prompt_fix: string }>(
      "You check AI-generated character portraits before they are used as references for a video. Reject only real problems: not photorealistic, more than one person, visible text or watermark, deformed face or hands, or clearly not matching the description.",
      VISUAL_SCHEMA,
      [...[...portraits.keys()].flatMap((k) => [{ type: "text" as const, text: `${k}: ${describe(cast.get(k)!)}` }, imageBlock(portraits.get(k)!)]), { type: "text", text: "Are all portraits usable? List problems as '<key>: problem'." }],
      "low");
    spend.add("claude portrait check", check.usd);
    for (const prob of check.data.ok ? [] : check.data.problems) {
      const k = prob.split(":")[0].trim();
      const c = cast.get(k);
      if (!c || c.recurring) continue;
      log(`  portrait ${k} redone: ${prob}`);
      await billed(`portrait ${k} (redo)`, IMAGE_USD, () => imageGenerate(`Photorealistic vertical portrait photograph, phone camera, soft natural light: ${describe(c)}. Upper body, facing the camera, plain blurred home background. One person only. No text. Avoid: ${prob}`, [], portraits.get(k)!, "3:4"));
    }
    // The text and the portrait must describe the same person: when they disagree (Ep03: "black hair" vs a
    // graying portrait) the video model follows one in some scenes and the other in others. Rewrite each
    // adult's look from the portrait, once per episode (saved in plan.json, so a resume keeps it).
    if (!(plan as Plan & { looksFromPortraits?: boolean }).looksFromPortraits) {
      const keys = [...portraits.keys()];
      const looks = await askOnce<{ looks: { key: string; look: string }[] }>(
        "You write casting descriptions that must match reference photos exactly. For each person, rewrite the description so it states what the photo shows: apparent age, hair color and how gray it is, hairstyle, skin tone, build, face, glasses, jewelry and the clothes visible. Keep wardrobe items from the original that the photo cannot show (shoes, trousers), and keep the phrase about the outfit staying identical. One English paragraph each, same style as the original.",
        obj({ looks: { type: "array", items: obj({ key: { type: "string" }, look: { type: "string" } }) } }),
        [...keys.flatMap((k) => [{ type: "text" as const, text: `${k} (original): ${cast.get(k)!.look}` }, imageBlock(portraits.get(k)!)]), { type: "text", text: "Return the rewritten looks." }],
        "low");
      spend.add("claude looks from portraits", looks.usd);
      for (const l of looks.data.looks) { const c = cast.get(l.key); if (c && l.look.trim()) c.look = l.look.trim(); }
      (plan as Plan & { looksFromPortraits?: boolean }).looksFromPortraits = true;
      writeJson(`${folder}/plan.json`, plan);
    }
  }

  // ── 2. scenes ─────────────────────────────────────────────────────────────
  const sceneResults = new Map<string, SceneResult>();
  const order = [...plan.scenes].sort((a, b) => Number(a.kind === "broll") - Number(b.kind === "broll"));
  await pool(order, 3, async (sc) => {
    const cache = `${qaDir}/${sc.key}.result.json`;
    let approved: string | undefined;
    if (existsSync(cache)) {
      const r = JSON.parse(readFileSync(cache, "utf8")) as SceneResult;
      // A take approved before the speaker check existed only gets that check (its picture isn't judged twice: the
      // reviewer can change its mind on the same frames, and that would pay for a new take).
      if (existsSync(r.clip) && (sc.kind === "broll" || r.qa.speakers)) { log(`  ${sc.key}: reusing the take that already passed`); sceneResults.set(sc.key, r); return; }
      if (existsSync(r.clip)) approved = r.clip;
    }
    const r = await makeScene(sc, plan, cast, portraits, gen, qaDir, billed, spend, { ...opts, who }, approved);
    writeJson(cache, r);
    sceneResults.set(sc.key, r);
  });

  const uncovered = [...sceneResults.values()].flatMap((r) => (r.covers ?? []).filter((c) => !c.src && c.scene === undefined).map((c) => ({ r, c })));
  if (uncovered.length) {
    const shots = brollShots(plan);
    const usd = await chooseShots(uncovered.map((x) => x.c), shots, plan.logline);
    spend.add("claude cover shots", usd);
    for (const { r, c } of uncovered) { writeJson(`${qaDir}/${r.key}.result.json`, r); log(`  ${r.key}: «${c.text}» will be covered with "${shots.find((s) => s.scene === c.scene && s.shot === c.shot)?.text.slice(0, 80)}"`); }
  }

  // ── 3. edit ───────────────────────────────────────────────────────────────
  const audioParts: AudioPart[] = [];
  const videoParts: { src: string; t0: number; frames: number; still?: string; crop?: Cover["crop"] }[] = [];
  const gainFor = new Map<string, number>();
  const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
  const voiceGain = async (src: string, t0: number, t1: number, target: number) => {
    const k = `${src}|${target}`;
    if (!gainFor.has(k)) gainFor.set(k, clamp(target - (await lufs(src, t0, t1)), -14, 14));
    return gainFor.get(k)!;
  };
  const shotStart = (r: SceneResult, shot: number) => {
    const bounds = [0, ...r.cuts];
    const n = plan.scenes.find((s) => s.key === r.key)!.shots.length;
    if (bounds.length >= n) return bounds[shot] ?? 0;
    return (r.dur / n) * shot; // cuts not detected: equal parts
  };
  const shotLen = (r: SceneResult, shot: number) => {
    const n = plan.scenes.find((s) => s.key === r.key)!.shots.length;
    const bounds = r.cuts.length + 1 >= n ? [0, ...r.cuts, r.dur] : Array.from({ length: n + 1 }, (_, i) => (r.dur / n) * i);
    return Math.max(0.5, (bounds[shot + 1] ?? r.dur) - (bounds[shot] ?? 0));
  };
  const shotUse = new Map<string, number>(); // seconds already shown of each shot (so a second use continues)
  const pictureFrom = (scene: string, shot: number, frames: number) => {
    const r = sceneResults.get(scene)!;
    const k = `${scene}/${shot}`;
    const used = shotUse.get(k) ?? 0;
    const len = shotLen(r, shot);
    const t0 = shotStart(r, shot) + 0.15 + (used + frames / FPS <= len - 0.2 ? used : 0);
    shotUse.set(k, used + frames / FPS);
    videoParts.push({ src: r.clip, t0, frames });
  };

  const beats = plan.edit;
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    if (b.type === "line") {
      const r = sceneResults.get(b.scene)!;
      const span = r.spans[b.line];
      const before = r.words.filter((w) => w.end <= span.start - 0.01).at(-1);
      const after = r.words.find((w) => w.start >= span.end + 0.01);
      let a = Math.max(0, span.start - 0.15, before ? before.end + 0.03 : 0);
      let e = Math.min(r.dur - 0.05, span.end + 0.28 + b.hold, after ? after.start - 0.03 : Infinity);
      const prev = beats[i - 1], next = beats[i + 1];
      // Consecutive lines of the same take play continuously (natural pauses, no cut): the line before runs up to
      // this one, and this one starts exactly where it stopped. Starting any earlier would play that stretch twice.
      if (prev?.type === "line" && prev.scene === b.scene && prev.line === b.line - 1) {
        const stopped = audioParts.at(-1)!.t0 + audioParts.at(-1)!.frames / FPS;
        a = prev.hold ? Math.max(a, stopped) : stopped;
      }
      if (next?.type === "line" && next.scene === b.scene && next.line === b.line + 1 && !b.hold) {
        const ns = r.spans[next.line].start - 0.15;
        e = Math.max(e, Math.min(ns, r.dur - 0.05));
      }
      const frames = toFrames(e - a);
      const g = await voiceGain(r.clip, Math.max(0, r.spans[0].start - 0.1), r.spans.at(-1)!.end + 0.1, -20);
      audioParts.push({ src: r.clip, t0: a, frames, gainDb: g });
      if (b.cover_scene) pictureFrom(b.cover_scene, b.cover_shot, frames);
      else {
        // The take's own picture, except where the wrong person mouths the words.
        let f = 0;
        const upTo = (t: number) => Math.max(f, Math.min(frames, Math.round((t - a) * FPS)));
        for (const c of r.covers ?? []) {
          let from = upTo(c.t0), to = upTo(c.t1);
          if (to <= from) continue;
          if (from - f < 8) from = f; // no flashes of the take before or after the insert
          if (frames - to < 8) to = frames;
          if (from > f) videoParts.push({ src: r.clip, t0: a + f / FPS, frames: from - f });
          if (c.src) videoParts.push({ src: c.src, t0: (c.at ?? 0) + (a + from / FPS - c.t0), frames: to - from, crop: c.crop });
          else pictureFrom(c.scene!, c.shot!, to - from);
          f = to;
        }
        if (f < frames) videoParts.push({ src: r.clip, t0: a + f / FPS, frames: frames - f });
      }
    } else if (b.type === "picture") {
      const sh = b.shots[0];
      const r = sceneResults.get(sh.scene)!;
      const frames = toFrames(b.seconds);
      const start = shotStart(r, sh.shot) + 0.15;
      const g = await voiceGain(r.clip, 0, r.dur, -30);
      audioParts.push({ src: r.clip, t0: start, frames, gainDb: g });
      pictureFrom(sh.scene, sh.shot, frames);
    } else {
      const nar = opts.narrator ?? NARRATORS[b.narrator as keyof typeof NARRATORS];
      const mp3 = `${gen}/narr_${i}.mp3`;
      const t = await tts(b.text.replace(/:/g, ","), nar.id, nar.model, mp3);
      const total = toFrames(t.seconds + 0.35);
      audioParts.push({ src: mp3, t0: 0, frames: total, gainDb: await voiceGain(mp3, 0, t.seconds, -20) });
      const per = Math.floor(total / b.shots.length);
      b.shots.forEach((sh, j) => pictureFrom(sh.scene, sh.shot, j === b.shots.length - 1 ? total - per * (b.shots.length - 1) : per));
    }
  }

  const audioFrames = audioParts.reduce((n, p) => n + p.frames, 0);
  if (Math.abs(videoParts.reduce((n, p) => n + p.frames, 0) - audioFrames) > 1) throw new Error("edit mismatch between picture and sound");
  // Closing: the last picture runs on under the music for a moment (no spoken notice: Isaac's rule, 2026-12-13).
  const tail = toFrames(1.2);
  const last = videoParts.at(-1)!;
  const lastEnd = last.t0 + last.frames / FPS;
  const lastDur = (await probe(last.src)).dur;
  if (lastDur - lastEnd >= tail / FPS + 0.1) videoParts.push({ src: last.src, t0: lastEnd, frames: tail });
  else videoParts.push({ src: last.src, t0: lastEnd, frames: tail, still: await still(last.src, Math.max(0, Math.min(lastEnd, lastDur) - 0.08), `${out}/hold.png`) });
  const totalFrames = videoParts.reduce((n, p) => n + p.frames, 0);
  const seconds = totalFrames / FPS; // the voice track is padded with silence to this length by master()
  log(`  edit: ${videoParts.length} picture cuts, ${seconds.toFixed(1)}s`);

  // ── 4. sound ──────────────────────────────────────────────────────────────
  const voiceWav = await buildVoice(audioParts, `${out}/voice.wav`);
  const bed = `${ensureDir(MUSIC_DIR)}/${plan.music}.mp3`;
  if (!existsSync(bed)) { log(`  music bed "${plan.music}" (first use)`); await makeMusic(MUSIC_MOODS[plan.music], 120, bed); }
  const mixWav = await master(voiceWav, bed, seconds, `${out}/mix.wav`);

  // ── 5. picture ────────────────────────────────────────────────────────────
  const segs: string[] = [];
  for (let i = 0; i < videoParts.length; i++) {
    const p = videoParts[i];
    const f = `${out}/seg_${String(i).padStart(3, "0")}.mp4`;
    await videoSegment(p.still ?? p.src, p.still ? 0 : p.t0, p.frames, f, p.crop);
    segs.push(f);
  }
  const final = `${folder}/${plan.slug}.mp4`;
  await finalRender(segs, mixWav, final, seconds);
  const mb = await fitUnder(final, 95, seconds);
  log(`  final file: ${mb.toFixed(1)} MB`);

  // ── 6. final check ────────────────────────────────────────────────────────
  const heard = await scribe(await extractAudio(final, `${qaDir}/final.mp3`), `${qaDir}/final.scribe.json`);
  const expected = [
    ...beats.flatMap((b) => (b.type === "line" ? [allLines(plan.scenes.find((s) => s.key === b.scene)!)[b.line].text] : b.type === "narration" ? [b.text] : [])),
  ].join(" ");
  const wordScore = similarity(tokens(expected), tokens(heard.words.map((w) => w.text).join(" ")));
  const times = Array.from({ length: 12 }, (_, i) => (seconds * (i + 0.5)) / 12);
  const sheet = await contactSheet(final, times, `${qaDir}/final_sheet.jpg`, 6, 220);
  const review = await askOnce<{ approved: boolean; problems: string[]; notes: string }>(
    `You are the last check before an AI-made story video for ${who} goes public on six platforms with no human watching it first. Be strict about anything embarrassing or risky: visible text or watermarks, deformed people, a different actor replacing a character, a child shown inappropriately, anything violent or sexual, dialogue that doesn't match the story, compliance problems in the spoken words. Do not block for small artistic imperfections.${opts.propText ? ` Writing that belongs in the story and is allowed: ${Object.values(opts.propText).join("; ")}.` : ""} Answer in JSON.`,
    obj({ approved: { type: "boolean" }, problems: { type: "array", items: { type: "string" } }, notes: { type: "string" } }),
    [
      { type: "text", text: `Episode: «${plan.title}» — ${plan.logline}\nScript (expected speech): ${expected}\nWhat the final audio actually says (automatic transcript): ${heard.text}\nWord match score: ${wordScore.toFixed(2)} (1 = identical)\nLength: ${seconds.toFixed(1)}s. Twelve frames in order, left to right, top to bottom:` },
      imageBlock(sheet),
    ], "medium");
  spend.add("claude final review", review.usd);
  const qa = { wordScore, seconds, review: review.data, scenes: [...sceneResults.values()].map((r) => ({ key: r.key, attempts: r.attempts, qa: r.qa })) };
  writeJson(`${folder}/qa.json`, qa);
  if (wordScore < 0.8) throw new HoldError(`final audio does not match the script (score ${wordScore.toFixed(2)})`);
  if (seconds < 35 || seconds > 110) throw new HoldError(`final length ${seconds.toFixed(0)}s is out of range`);
  if (!review.data.approved) throw new HoldError(`final review: ${review.data.problems.join(" | ")}`);

  // ── 7. extras ─────────────────────────────────────────────────────────────
  const srt = `${folder}/${plan.slug}.srt`;
  writeFileSync(srt, toSrt(heard.words));
  const phone = await phoneCopy(final, `${folder}/${plan.slug}-telefono.mp4`);
  return { video: final, phone, srt, qa, seconds };
}

async function makeScene(
  scene: Scene, plan: Plan, cast: Map<string, CastMember>, portraits: Map<string, string>, gen: string, qaDir: string,
  billed: Billed, spend: Spend, opts: ProduceOptions, approved?: string,
): Promise<SceneResult> {
  let sc = scene; // restaged after a refusal; the spoken lines never change
  const who = opts.who ?? "a licensed insurance agent";
  const propText = opts.propText?.[sc.key];
  const people = sc.cast.map((k) => cast.get(k)!).filter(Boolean);
  const adults = people.filter((c) => c.kind === "adult" && portraits.has(c.key));
  const hasChild = people.some((c) => c.kind === "child");
  const mode = hasChild && sc.mode === "first_frame" ? "reference" : sc.mode;
  let fix = "";
  let lastProblem = "";
  let generated = 0;
  // When only the extension's lines failed, the next try keeps the good base take and redoes just the extension;
  // when the last line was cut off by the end of the clip, the next try gets two more seconds.
  let carryBase: { path: string; interactionId: string } | null = null;
  let baseBoost = 0, extBoost = 0;
  const canCover = brollShots(plan).length > 0;
  const opens = plan.edit.find((b) => b.type === "line");
  let wrongMouth: SceneResult | null = null; // a good take except for who mouths some words: the last resort
  const readId = (p: string) => (existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as { id?: string }).id : undefined);
  // Takes already paid for (an earlier run of this episode) are judged again first; only new generations count.
  for (let attempt = 1; generated < 3 && attempt <= 12; attempt++) {
    const name = `${sc.key}_t${attempt}`;
    const prior = sc.extension.used ? `${gen}/${name}_ext.mp4` : `${gen}/${name}.mp4`;
    const reuse = existsSync(prior);
    if (approved && existsSync(approved) && reuse && prior !== approved) continue; // the approved take is judged first
    let clip: string, ids: string[] = [], dur: number;
    try {
      if (reuse) {
        clip = prior;
        dur = (await probe(clip)).dur;
        const baseId = readId(`${gen}/${name}.response.json`);
        if (baseId) ids = [baseId];
        log(`  ${name}: judging the take from an earlier run`);
      } else {
      generated++;
      // A base take already paid for (this attempt's, or the last one's when only its extension failed) is reused.
      const fileBaseId = sc.extension.used && existsSync(`${gen}/${name}.mp4`) ? readId(`${gen}/${name}.response.json`) : undefined;
      let r1: { path: string; interactionId: string };
      if (fileBaseId) { r1 = { path: `${gen}/${name}.mp4`, interactionId: fileBaseId }; log(`  ${name}: reusing the paid base take, extending it`); }
      else if (carryBase) { r1 = carryBase; log(`  ${name}: keeping the good base take, redoing only the extension`); }
      else {
        let images: string[] = [];
        let preamble = "";
        if (mode === "first_frame") {
          const frame = `${gen}/${name}_frame.png`;
          const ready = opts.frames?.[sc.key];
          if (ready) copyFileSync(ready, frame);
          else await billed(`first frame ${name}`, IMAGE_USD, () => imageGenerate(`Photorealistic vertical 9:16 film still, the opening frame of a scene. ${sc.setting}. ${sc.camera}. ${people.map(describe).join("; ")}. Use the attached portraits for each person's face, hair and clothes. ${sc.action.split(/(?<=\.)\s/)[0]} Natural light, cinematic, shot on a phone, real skin texture. No text, captions, watermark, logos or readable screens anywhere.${fix ? ` Avoid: ${fix}` : ""}`,
            adults.map((c) => portraits.get(c.key)!), frame, "9:16"));
          images = [frame];
          preamble = "Animate this exact image as the first frame of one continuous vertical video.";
        } else if (mode === "reference" && adults.length) {
          images = adults.map((c) => portraits.get(c.key)!);
          preamble = adults.length === 1
            ? `The attached photo is a character reference for ${adults[0].name}'s face, hair and clothes only; do not use it as the first frame.`
            : `The attached photos are character references, in this order: ${adults.map((c) => c.name).join(", ")} (face, hair and clothes only); do not use them as the first frame.`;
        }
        const baseSec = Math.min(15, sc.duration + baseBoost);
        const prompt = scenePrompt(sc, people, cast, preamble, sc.lines, baseSec, propText) + (fix ? ` Important: ${fix}` : "");
        r1 = await billed(`omni ${name}`, OMNI_USD_PER_SEC["1080p"] * baseSec, () => omniGenerate({ name, prompt, duration: baseSec, images, resolution: "1080p" }, gen));
      }
      clip = r1.path; ids = [r1.interactionId];
      if (sc.extension.used) {
        const extSec = Math.min(10, sc.extension.duration + extBoost);
        const ext = `Extend this video. Continue the same single shot seamlessly with no cut: the same people, place, light and voices. ${sc.extension.action} ` +
          (people.length > 1 ? `${TAKE_TURNS} ` : "") + linesText(sc.extension.lines, cast) + ` ${CLEAN} Audio: only their voices and ${sc.ambience}; no music.${fix ? ` Important: ${fix}` : ""}`;
        const r2 = await billed(`omni ${name}_ext`, OMNI_USD_PER_SEC["1080p"] * extSec, () => omniGenerate({ name: `${name}_ext`, prompt: ext, duration: extSec, previous: r1.interactionId, resolution: "1080p" }, gen));
        clip = r2.path; ids.push(r2.interactionId);
      }
      dur = (await probe(clip)).dur;
      }
    } catch (e) {
      if (e instanceof GeminiRefusedError) {
        lastProblem = `refused by the video model's safety filter: ${e.message.slice(0, 160)}`;
        // Rewrite the staging itself. Appending a correction left the refused description in the prompt, so the
        // same scene was refused again (Ep05: a father listening to his daughter from a doorway, three times).
        const rw = await askOnce<{ setting: string; camera: string; action: string; extension_action: string; deliveries: string[]; what_changed: string }>(
          `The video model's safety filter refused a scene of a family story. Find what in the staging could genuinely look wrong out of context (an adult watching a child unseen, a child alone at night, distress, threat, someone soliciting the viewer…) and restage the scene so that it isn't there: same people, same place, same story beat, plainly described. Return the complete new setting, camera, action and extension_action (empty if the scene has no extension) and one delivery per spoken line, in order. Never disguise what the scene is and never change the spoken lines. ${VIDEO_MODEL_RULES}`,
          RESTAGE_SCHEMA, `Scene: ${JSON.stringify(sc)}\nRefusal: ${e.message.slice(0, 400)}`, "medium");
        spend.add("claude restage", rw.usd);
        const d = rw.data, base = sc.lines.length;
        sc = {
          ...sc, setting: d.setting || sc.setting, camera: d.camera || sc.camera, action: d.action || sc.action,
          lines: sc.lines.map((l, i) => ({ ...l, delivery: d.deliveries[i] ?? l.delivery })),
          extension: { ...sc.extension, action: d.extension_action || sc.extension.action, lines: sc.extension.lines.map((l, i) => ({ ...l, delivery: d.deliveries[base + i] ?? l.delivery })) },
        };
        fix = "";
        carryBase = null;
        log(`  ${name}: refused; restaged: ${d.what_changed}`);
        continue;
      }
      throw e;
    }

    // audio check
    let words: Word[] = [], spans: LineSpan[] = [], audioNote = "no dialogue";
    const lines = allLines(sc);
    if (lines.length) {
      const tr = await scribe(await extractAudio(clip, `${qaDir}/${name}.mp3`), `${qaDir}/${name}.scribe.json`);
      words = tr.words;
      const al = alignLines(lines.map((l) => l.text), words);
      spans = al.spans;
      const bad = spans.filter((s) => s.score < 0.8);
      audioNote = spans.map((s) => s.score.toFixed(2)).join(",");
      const added = wordsBetweenLines(spans, words);
      if (!bad.length && added.length > 2) {
        // The lines are right but something else was said between them: another take, same prompt (nothing was wrong with it).
        lastProblem = `words nobody wrote between the lines: "${added.join(" ").slice(0, 120)}"`;
        fix = "Every character must say their exact words once, clearly, at a calm pace, and nobody adds other words.";
        log(`  ${name}: ${lastProblem}`);
        continue;
      }
      if (bad.length) {
        lastProblem = `dialogue not spoken as written: ${bad.map((s) => `line ${s.line} heard "${s.heard}"`).join("; ")}`;
        fix = "Every character must say their exact words once, clearly, at a calm pace, and nobody adds other words.";
        const lastLine = lines.length - 1;
        const cutOff = bad.some((s) => s.line === lastLine && s.heard.length > 0 && tokens(lines[lastLine].text).join(" ").startsWith(s.heard));
        const onlyExt = sc.extension.used && bad.every((s) => s.line >= sc.lines.length) && ids[0] && existsSync(`${gen}/${name}.mp4`);
        carryBase = onlyExt ? { path: `${gen}/${name}.mp4`, interactionId: ids[0] } : null;
        if (cutOff && sc.extension.used && onlyExt) extBoost = Math.min(10 - sc.extension.duration, extBoost + 2);
        else if (cutOff && !sc.extension.used) baseBoost = Math.min(15 - sc.duration, baseBoost + 2);
        log(`  ${name}: ${lastProblem}${cutOff ? " (cut off by the end of the clip: next try gets more time)" : ""}`);
        continue;
      }
    }
    // picture check
    if (clip !== approved) {
    const times = Array.from({ length: 8 }, (_, i) => (dur * (i + 0.5)) / 8);
    const sheet = await contactSheet(clip, times, `${qaDir}/${name}_sheet.jpg`, 4, 260);
    const refBlocks = adults.flatMap((c) => [{ type: "text" as const, text: `Reference for ${c.name}:` }, imageBlock(portraits.get(c.key)!)]);
    const v = await askOnce<{ ok: boolean; problems: string[]; prompt_fix: string }>(
      `You check one AI-generated video scene (8 frames in time order) before it is edited into a short film for ${who}. Fail it only for problems a viewer would notice as wrong: any visible text, captions, subtitles, watermark, logo or readable screen; deformed faces, hands or bodies; an extra or missing person; a person who doesn't look like the same actor as their reference (compare apparent age, hair color and how gray it is, face shape and skin tone: a viewer must believe it is the same person across the whole episode; dim or warm light makes gray hair look darker, and more or less gray at the temples is never a reason to fail by itself: fail only when the face reads as another person or as clearly another decade of life) or who turns into someone else; a person teleporting or appearing somewhere impossible; a child shown in an inappropriate way; glitches or melting; a place that is clearly not the one described. Do NOT fail for camera moves or framing that differ from the description, lighting or time of day, a small action or prop that is missing, or wardrobe details: the story still works.${propText ? ` This writing belongs in the scene and is allowed as long as it is spelled right and looks real: ${propText}.` : ""} If it fails, prompt_fix is one sentence telling the video model what to do differently.`,
      VISUAL_SCHEMA,
      [{ type: "text", text: `Scene description: ${sc.setting}. ${sc.camera}. People: ${people.map(describe).join("; ") || "none"}. Action: ${sc.action}${sc.extension.used ? ` Then the same shot continues: ${sc.extension.action}` : ""}${sc.kind === "broll" ? ` Shots: ${sc.shots.join(" | ")}` : ""}` }, ...refBlocks, { type: "text", text: "Frames:" }, imageBlock(sheet)],
      "low");
    spend.add(`claude check ${name}`, v.usd);
    if (!v.data.ok) {
      lastProblem = `picture: ${v.data.problems.join("; ")}`;
      fix = v.data.prompt_fix;
      log(`  ${name}: ${lastProblem}`);
      continue;
    }
    }
    // who is speaking? (the voice, and then the lips)
    const extensionOnly = (bad: number[]) => (sc.extension.used && bad.every((i) => i >= sc.lines.length) && ids[0] && existsSync(`${gen}/${name}.mp4`) ? { path: `${gen}/${name}.mp4`, interactionId: ids[0] } : null);
    let covers: Cover[] = [], speakersNote = "one person";
    if (lines.length) {
      let voices = wrongVoices(clip, spans, lines.map((l) => cast.get(l.speaker)!));
      if (voices.length) {
        // Pitch only raises the question: a man shouting or laughing at a party sounds as high as a woman talking (Ep08,
        // 2026-12-18: three good takes of Beto swinging at the piñata). Ears decide; when they can't, the take fails.
        try {
          const clips = await Promise.all(voices.map((v) => extractAudio(clip, `${qaDir}/${name}_voice${v.line}.mp3`, Math.max(0, spans[v.line].start - 0.1), spans[v.line].end + 0.2)));
          const heard = await whoSpeaks(clips);
          spend.add(`gemini listens ${name}`, 0.01 * clips.length);
          const fits = (c: CastMember, h: (typeof heard)[number]) => h.sure !== "low" && (c.kind === "adult" ? (c.gender === "male" ? "man" : "woman") : c.gender === "male" ? "boy" : "girl") === h.who;
          const cleared = voices.filter((v, i) => fits(cast.get(lines[v.line].speaker)!, heard[i]));
          for (const [i, v] of voices.entries()) if (cleared.includes(v)) log(`  ${name}: line ${v.line} sounds high, but it is ${heard[i].who === "man" ? "a man" : heard[i].who} ${heard[i].style || "speaking"}: fine`);
          voices = voices.filter((v) => !cleared.includes(v)).map((v) => ({ ...v, note: `${v.note} (heard as: ${heard[voices.indexOf(v)].who}, ${heard[voices.indexOf(v)].style})` }));
        } catch (e) { log(`  ${name}: couldn't listen to it (${(e as Error).message.slice(0, 100)}); going by pitch`); }
      }
      if (voices.length) {
        lastProblem = `wrong voice: ${voices.map((v) => v.note).join("; ")}`;
        carryBase = extensionOnly(voices.map((v) => v.line));
        fix = `Each character speaks only in their own voice: ${[...new Set(voices.map((v) => lines[v.line].speaker))].map((k) => { const c = cast.get(k)!; return `${c.name} has ${c.voice}`; }).join("; ")}.`;
        log(`  ${name}: ${lastProblem}`);
        continue;
      }
      if (people.length > 1) {
        const { readings, usd } = await readLips(clip, phrasesOf(spans, words), people, `${qaDir}/${name}`);
        spend.add(`claude lips ${name}`, usd);
        const found = coversFor(readings, (i) => lines[i].speaker, dur);
        covers = found.covers;
        const hidden = covers.reduce((n, c) => n + c.t1 - c.t0, 0);
        // Hiding a phrase is free; hiding most of a scene, or the first words of the video, is not a fix.
        const opening = opens?.scene === sc.key && covers.some((c) => c.t0 < spans[opens.line].start + 2);
        if (covers.length) log(`  ${name}: the wrong person mouths ${covers.map((c) => `«${c.text}»`).join(", ")}`);
        if (covers.length && found.sure && (!canCover || opening || hidden > 4.5)) {
          lastProblem = `the wrong person's lips move on ${covers.map((c) => `«${c.text}»`).join(", ")}`;
          const names = [...new Set(readings.filter((r) => r.talking.length && !r.talking.includes(lines[r.line].speaker)).map((r) => `when ${cast.get(lines[r.line].speaker)!.name} says "${r.text}", only ${cast.get(lines[r.line].speaker)!.name}'s lips move and everyone else listens with a closed mouth`))];
          fix = `${names.join("; ")}.`;
          if (canCover && hidden <= 9 && (!wrongMouth || hidden < wrongMouth.covers!.reduce((n, c) => n + c.t1 - c.t0, 0))) {
            wrongMouth = { key: sc.key, clip, dur, words, spans, cuts: [], attempts: attempt, interactionIds: ids, covers, qa: { audio: audioNote, visual: "ok", speakers: `covered: ${covers.map((c) => `«${c.text}»`).join(", ")}` } };
          }
          carryBase = extensionOnly(readings.filter((r) => r.talking.length && !r.talking.includes(lines[r.line].speaker)).map((r) => r.line));
          continue;
        }
        // Only doubtful readings get here in these cases: not worth a new take, nor hiding the first words.
        if (!canCover || opening || hidden > 4.5) covers = [];
        speakersNote = covers.length ? `covered: ${covers.map((c) => `«${c.text}»`).join(", ")}` : "ok";
      }
    }
    const cuts = sc.kind === "broll" ? await sceneCuts(clip) : [];
    log(`  ${name}: ok (${dur.toFixed(1)}s${lines.length ? `, lines ${audioNote}` : ""}${cuts.length ? `, ${cuts.length} cuts` : ""})`);
    return { key: sc.key, clip, dur, words, spans, cuts, attempts: attempt, interactionIds: ids, covers, qa: { audio: audioNote, visual: "ok", speakers: speakersNote } };
  }
  if (wrongMouth) { log(`  ${sc.key}: using take ${wrongMouth.attempts} with those phrases covered`); return wrongMouth; }
  throw new HoldError(`scene ${sc.key} failed 3 times: ${lastProblem}`);
}

/** Every wordless shot of the episode, usable as an insert. */
function brollShots(plan: Plan): { scene: string; shot: number; text: string }[] {
  return plan.scenes.filter((s) => s.kind === "broll").flatMap((s) => s.shots.map((text, shot) => ({ scene: s.key, shot, text })));
}

function linesText(lines: Scene["lines"], cast: Map<string, CastMember>): string {
  return lines.map((l) => {
    const c = cast.get(l.speaker);
    return `${c?.name ?? l.speaker} says in natural Latin American Spanish${c ? ` (${c.voice})` : ""}, ${l.delivery}, at a steady natural pace with short pauses, saying each phrase exactly once without repeating any words: ${l.text}`;
  }).join(" Then ");
}

function scenePrompt(sc: Scene, people: CastMember[], cast: Map<string, CastMember>, preamble: string, lines: Scene["lines"], duration: number, propText?: string): string {
  const clean = propText ? `Raw, unedited footage with nothing overlaid on the picture: the only writing is ${propText}, which stays exactly as it is, sharp and unchanged.` : CLEAN;
  if (sc.kind === "broll") {
    const n = sc.shots.length;
    if (n === 1) {
      return `${preamble} One continuous vertical 9:16 cinematic shot with no cuts, ${sc.camera}. ${sc.setting}.` +
        `${people.length ? ` In the scene: ${people.map(describe).join("; ")}.` : ""} ${sc.shots[0]} No dialogue, nobody speaks. ${clean} Audio: only ${sc.ambience}; no music, no voices.`.trim();
    }
    return `${preamble} Vertical 9:16 cinematic montage of ${n} shots of about ${Math.round(duration / n)} seconds each, separated by hard cuts. ${sc.setting}.` +
      `${people.length ? ` The same people throughout: ${people.map(describe).join("; ")}.` : ""} ${sc.shots.map((s, i) => `Shot ${i + 1}: ${s}`).join(" ")} ` +
      `No dialogue, nobody speaks. ${clean} Audio: only ${sc.ambience}; no music, no voices.`.trim();
  }
  const voices = [...new Set(lines.map((l) => cast.get(l.speaker)?.name ?? l.speaker))].join(" and ");
  return `${preamble} New scene, vertical 9:16, cinematic and natural, ${sc.camera}. ${sc.setting}. In the scene: ${people.map(describe).join("; ")}. ${sc.action} ` +
    (people.length > 1 ? `${TAKE_TURNS} ` : "") +
    `The first words are spoken within the first second, with no silent lead-in. ${linesText(lines, cast)} Faces clearly visible and well lit. ${clean} Audio: only ${voices}'s voice${lines.length > 1 ? "s" : ""} and ${sc.ambience}; no music.`.trim();
}

function toSrt(words: Word[], maxChars = 34): string {
  const cues: Word[][] = [];
  let cur: Word[] = [];
  words.forEach((w, i) => {
    cur.push(w);
    const nx = words[i + 1];
    if (!nx || /[.?!]$/.test(w.text) || cur.map((x) => x.text).join(" ").length + 1 + nx.text.length > maxChars || nx.start - w.end > 0.6) { cues.push(cur); cur = []; }
  });
  const ts = (t: number) => {
    const ms = Math.round(Math.max(0, t) * 1000);
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  };
  return cues.map((c, i) => {
    const end = Math.min(c.at(-1)!.end + 0.15, cues[i + 1]?.[0].start ?? Infinity) - 0.02;
    return `${i + 1}\n${ts(c[0].start)} --> ${ts(Math.max(end, c[0].start + 0.3))}\n${c.map((w) => w.text).join(" ")}\n`;
  }).join("\n");
}

