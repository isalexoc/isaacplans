/**
 * "Who is talking?" — the check the engine was missing (Ep05, 2026-12-15: twice the father's lips said his daughter's
 * line, in her voice; the words, the voices and the loose frames all looked right on their own).
 * Two independent looks at every spoken phrase:
 *   sound   the pitch of the line must fit the person (a man can't sound like a girl) — measured, free;
 *   picture close frames through the phrase, and Claude says whose lips are moving. It is never told who should be
 *           speaking, so it can't just agree. Only scenes with two or more people in view need it.
 */
import { askOnce, imageBlock } from "./claude";
import type { LineSpan } from "./align";
import type { Word } from "./eleven";
import { contactSheet } from "./media";
import type { CastMember } from "./planner";
import { pitchOf } from "./voice";

export type Phrase = { line: number; start: number; end: number; text: string };

/** Split each line where the speaker pauses: the mouth can be wrong in half a line and right in the other half. */
export function phrasesOf(spans: LineSpan[], words: Word[], pause = 0.35): Phrase[] {
  const out: Phrase[] = [];
  for (const s of spans) {
    const ws = words.filter((w) => w.start >= s.start - 0.01 && w.end <= s.end + 0.01);
    let cur: Word[] = [];
    const flush = () => { if (cur.length) out.push({ line: s.line, start: cur[0].start, end: cur.at(-1)!.end, text: cur.map((w) => w.text).join(" ") }); cur = []; };
    for (const w of ws) { if (cur.length && w.start - cur.at(-1)!.end > pause) flush(); cur.push(w); }
    flush();
  }
  // A scrap too short to read lips from joins its neighbor in the same line.
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].end - out[i].start >= 0.45) continue;
    const n = out[i + 1]?.line === out[i].line ? i + 1 : out[i - 1]?.line === out[i].line ? i - 1 : -1;
    if (n < 0) continue;
    const a = Math.min(i, n), b = Math.max(i, n);
    out.splice(a, 2, { line: out[a].line, start: out[a].start, end: out[b].end, text: `${out[a].text} ${out[b].text}` });
  }
  return out;
}

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["strips"],
  properties: { strips: { type: "array", items: { type: "object", additionalProperties: false, required: ["strip", "evidence", "talking", "sure"],
    properties: { strip: { type: "integer" }, evidence: { type: "string" }, talking: { type: "array", items: { type: "string" } }, sure: { type: "boolean" } } } } },
};

export type LipReading = Phrase & { talking: string[]; sure: boolean; evidence: string };

/** Claude reads the lips of each phrase: the keys of whoever is visibly talking (empty = can't be told). */
export async function readLips(clip: string, phrases: Phrase[], people: CastMember[], outBase: string): Promise<{ readings: LipReading[]; usd: number }> {
  const blocks: Parameters<typeof askOnce>[2] = [];
  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i], n = 8;
    const times = Array.from({ length: n }, (_, k) => p.start + ((p.end - p.start) * (k + 0.5)) / n);
    const sheet = await contactSheet(clip, times, `${outBase}_lips${i + 1}.jpg`, 4, 480);
    (blocks as unknown[]).push({ type: "text", text: `Strip ${i + 1}:` }, imageBlock(sheet));
  }
  const r = await askOnce<{ strips: { strip: number; evidence: string; talking: string[]; sure: boolean }[] }>(
    "You read lips in video stills. Each strip shows 8 frames in time order (left to right, top to bottom) from about a second or two in which exactly one person in the scene is speaking. For each strip compare every person's mouth from frame to frame and say who is talking: the one whose lips keep changing shape (opening, closing, rounding). A smile that stays the same, or a mouth that stays closed, is not talking. If two people's lips both keep moving as in speech, list both. If no visible person's lips move or the mouths can't be seen, return an empty list. First write the evidence (what each person's mouth does), then the answer. Don't guess from the story or from who spoke in other strips; sure=false when the mouths are too small, hidden or ambiguous.",
    SCHEMA,
    [{ type: "text", text: `People (answer with the key before the colon):\n${people.map((c) => `${c.key}: ${c.kind === "child" ? `${c.age}-year-old ${c.gender === "male" ? "boy" : "girl"}` : `${c.age}-year-old ${c.gender === "male" ? "man" : "woman"}`}, ${c.look}`).join("\n")}` }, ...(blocks as never[]), { type: "text", text: `Who is talking in each of the ${phrases.length} strips?` }],
    "low");
  const readings = phrases.map((p, i) => {
    const s = r.data.strips.find((x) => x.strip === i + 1);
    return { ...p, talking: s?.talking ?? [], sure: s?.sure ?? false, evidence: s?.evidence ?? "" };
  });
  return { readings, usd: r.usd };
}

/**
 * Lines whose pitch can't belong to the person (median of the line). The limits leave room for excited men and
 * noisy places: in the 84 lines of Ep02–Ep05 and the LegalShield pair, men stay under 176 Hz wherever the pitch is
 * clear, women over 182 and children over 226. Teenage boys are left out (their voice can be either).
 */
export function wrongVoices(clip: string, spans: LineSpan[], speakers: CastMember[]): { line: number; note: string }[] {
  const out: { line: number; note: string }[] = [];
  for (const s of spans) {
    const c = speakers[s.line];
    if (!c || (c.kind === "child" && c.gender === "male" && c.age >= 12)) continue;
    const p = pitchOf(clip, s.start, s.end);
    const clear = p.voiced / Math.max(1, (s.end - s.start) * 100); // share of the line with a readable pitch
    const man = c.kind === "adult" && c.gender === "male";
    const wrong = man ? p.hz > 190 && clear >= 0.35 : p.hz > 0 && p.hz < (c.kind === "child" ? 190 : 160) && clear >= 0.15 && p.voiced >= 15;
    if (wrong) out.push({ line: s.line, note: `${c.name}'s line ${s.line} is spoken at ${p.hz.toFixed(0)} Hz, not ${man ? "a man's" : c.kind === "child" ? "a child's" : "a woman's"} voice` });
  }
  return out;
}

/** A stretch of a take whose picture can't be shown (the wrong person mouths the words); its sound is fine. */
export type Cover = {
  t0: number; t1: number; text: string;
  /** Covered with a b-roll shot of the episode… */
  scene?: string; shot?: number;
  /** …or with another clip (a second take), from `at` seconds, optionally a region of it (pixels of that clip). */
  src?: string; at?: number; crop?: { x: number; y: number; w: number; h: number };
};

/** The stretches to hide, from the lip reading: joined when they touch, long enough not to flash. */
export function coversFor(readings: LipReading[], speakerOf: (line: number) => string, dur: number): { covers: Cover[]; sure: boolean } {
  const wrong = (r: LipReading) => r.talking.length > 0 && !r.talking.includes(speakerOf(r.line));
  const covers: Cover[] = [];
  let sure = false;
  readings.forEach((r, i) => {
    if (!wrong(r)) return;
    sure ||= r.sure;
    const prev = readings[i - 1], next = readings[i + 1];
    const t0 = Math.max(0, prev ? Math.max((prev.end + r.start) / 2, r.start - 0.25) : r.start - 0.25);
    const limit = next ? Math.max(r.end + 0.05, next.start - 0.12) : dur;
    const joined = prev && wrong(prev) ? covers.at(-1) : undefined;
    const t1 = Math.min(limit, dur, Math.max(r.end + 0.18, (joined?.t0 ?? t0) + 1.1));
    if (joined) { joined.t1 = t1; joined.text += ` ${r.text}`; } else covers.push({ t0, t1, text: r.text });
  });
  return { covers, sure };
}

/** Pick the b-roll shot that tells the story best over each covered phrase. */
export async function chooseShots(covers: Cover[], shots: { scene: string; shot: number; text: string }[], logline: string): Promise<number> {
  const r = await askOnce<{ picks: { cover: number; shot: number }[] }>(
    "You edit short story videos. For a moment the picture of a dialogue can't be shown, so one insert shot covers it while the voice goes on. For each phrase pick the insert that means the most under those words; use different shots for different phrases when you can.",
    { type: "object", additionalProperties: false, required: ["picks"], properties: { picks: { type: "array", items: { type: "object", additionalProperties: false, required: ["cover", "shot"], properties: { cover: { type: "integer" }, shot: { type: "integer" } } } } } },
    `Story: ${logline}\nPhrases:\n${covers.map((c, i) => `${i + 1}. «${c.text}» (${(c.t1 - c.t0).toFixed(1)} s)`).join("\n")}\nInsert shots:\n${shots.map((s, i) => `${i + 1}. ${s.text}`).join("\n")}`,
    "low");
  covers.forEach((c, i) => {
    const s = shots[(r.data.picks.find((p) => p.cover === i + 1)?.shot ?? (i % shots.length) + 1) - 1] ?? shots[i % shots.length];
    c.scene = s.scene; c.shot = s.shot;
  });
  return r.usd;
}
