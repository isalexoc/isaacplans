/**
 * Finds each scripted line in a clip's transcript (Scribe word timings) and scores how faithfully it was
 * spoken. Timings come from the transcript; the words we compare are the script's.
 */
import type { Word } from "./eleven";

const UNITS = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce",
  "quince", "dieciseis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidos", "veintitres", "veinticuatro",
  "veinticinco", "veintiseis", "veintisiete", "veintiocho", "veintinueve"];
const TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const HUNDREDS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

/** Spanish words for 0..9999 (enough for ages, years of work, dollars in dialogue). */
export function numberWords(n: number): string {
  if (n < 30) return UNITS[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` y ${UNITS[n % 10]}` : "");
  if (n === 100) return "cien";
  if (n < 1000) return HUNDREDS[Math.floor(n / 100)] + (n % 100 ? ` ${numberWords(n % 100)}` : "");
  if (n < 10000) return (Math.floor(n / 1000) === 1 ? "mil" : `${numberWords(Math.floor(n / 1000))} mil`) + (n % 1000 ? ` ${numberWords(n % 1000)}` : "");
  return String(n);
}

/** Lowercase, no accents (ñ kept), no punctuation; digits spelled out. One string per word. */
export function tokens(s: string): string[] {
  const spelled = s.replace(/\d+/g, (d) => ` ${numberWords(Number(d))} `);
  return spelled.toLowerCase().normalize("NFD").replace(/ñ/g, "ñ").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9ñ\s]/g, " ").split(/\s+/).filter(Boolean);
}

function editDistance(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}

/**
 * How Spanish sounds, as letters: "estos subí a" and "esto subía" are the same words out loud (Ep07, 2026-12-17: three
 * correct takes rejected), and so are b/v, c/s/z, ll/y, silent h. The transcript writes what it hears; the script was
 * written by hand. Word boundaries go too, because speech has none.
 */
export function soundOf(toks: string[]): string {
  return toks.join("")
    .replace(/h/g, "").replace(/v/g, "b").replace(/ll/g, "y").replace(/qu([ei])/g, "k$1").replace(/c([ei])/g, "s$1").replace(/c/g, "k").replace(/z/g, "s")
    .replace(/g([ei])/g, "j$1").replace(/gu([ei])/g, "g$1").replace(/x/g, "ks").replace(/w/g, "u").replace(/(.)\1+/g, "$1");
}

/** Words whose loss turns a line into its opposite: never forgiven, however close the rest sounds. */
const MEANING = new Set(["no", "ni", "nunca", "jamas", "nada", "nadie", "sin", "tampoco"]);
const meaningKept = (want: string[], heard: string[]) => [...MEANING].every((w) => want.filter((x) => x === w).length === heard.filter((x) => x === w).length);

function charDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * How faithfully a line was spoken: by its words, or by how it sounds when the words differ only on paper. A dropped
 * "no" fails either way.
 */
export function lineScore(want: string[], heard: string[]): number {
  if (!meaningKept(want, heard)) return Math.min(similarity(want, heard), 0.5);
  const a = soundOf(want), b = soundOf(heard);
  const sound = a.length || b.length ? 1 - charDistance(a, b) / Math.max(a.length, b.length) : 1;
  // Sound only rescues a nearly identical line: what it forgives is spelling, not a missing word.
  return Math.max(similarity(want, heard), sound >= 0.94 ? sound : 0);
}

/** 1 = identical word sequences, 0 = nothing in common. */
export function similarity(a: string[], b: string[]): number {
  if (!a.length && !b.length) return 1;
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

type TokWord = { tok: string; start: number; end: number };

/** Transcript words → one entry per token (a "35" becomes "treinta","y","cinco", sharing its timing). */
function tokenWords(words: Word[]): TokWord[] {
  const out: TokWord[] = [];
  for (const w of words) for (const t of tokens(w.text)) out.push({ tok: t, start: w.start, end: w.end });
  return out;
}

export type LineSpan = { line: number; start: number; end: number; score: number; heard: string; firstIdx: number; lastIdx: number };

/**
 * Locate each line in order. Lines that cannot be found get score 0 and the position of the previous line.
 * `extraWords` counts transcript words that belong to no line (gibberish or repeats the model added).
 */
export function alignLines(lines: string[], words: Word[]): { spans: LineSpan[]; extraWords: number } {
  const tw = tokenWords(words);
  const spans: LineSpan[] = [];
  let cursor = 0;
  let used = 0;
  for (let li = 0; li < lines.length; li++) {
    const want = tokens(lines[li]);
    let best = { score: -1, i: cursor, len: 0 };
    const minLen = Math.max(1, want.length - 3), maxLen = want.length + 4;
    for (let i = cursor; i < tw.length; i++) {
      for (let len = minLen; len <= maxLen && i + len <= tw.length; len++) {
        const sc = similarity(want, tw.slice(i, i + len).map((x) => x.tok));
        // prefer earlier and tighter matches on ties
        if (sc > best.score + 1e-9) best = { score: sc, i, len };
      }
      if (best.score >= 0.999) break;
    }
    if (best.len === 0 || best.score < 0.35) {
      const prev = spans.at(-1);
      spans.push({ line: li, start: prev?.end ?? 0, end: prev?.end ?? 0, score: 0, heard: "", firstIdx: -1, lastIdx: -1 });
      continue;
    }
    // trim unmatched edge tokens so the span starts and ends on words of the line
    let a = best.i, b = best.i + best.len - 1;
    while (a < b && !want.includes(tw[a].tok)) a++;
    while (b > a && !want.includes(tw[b].tok)) b--;
    spans.push({ line: li, start: tw[a].start, end: tw[b].end, score: lineScore(want, tw.slice(best.i, best.i + best.len).map((x) => x.tok)), heard: tw.slice(best.i, best.i + best.len).map((x) => x.tok).join(" "), firstIdx: a, lastIdx: b });
    used += b - a + 1;
    cursor = best.i + best.len;
  }
  return { spans, extraWords: Math.max(0, tw.length - used) };
}

/**
 * Words spoken between the first line and the last that belong to none: gibberish or a repeat the model added. The edit
 * plays a take continuously from one line to the next, so they would end up in the video. Before and after the lines
 * doesn't matter: the edit cuts there.
 */
export function wordsBetweenLines(spans: LineSpan[], words: Word[]): string[] {
  const found = spans.filter((s) => s.firstIdx >= 0);
  if (found.length < 2) return [];
  const tw = tokenWords(words), used = new Set<number>();
  for (const s of found) for (let i = s.firstIdx; i <= s.lastIdx; i++) used.add(i);
  const first = Math.min(...found.map((s) => s.firstIdx)), last = Math.max(...found.map((s) => s.lastIdx));
  return tw.slice(first, last + 1).filter((_, k) => !used.has(first + k)).map((x) => x.tok);
}

/** Start time of the transcript token right after a given index (to stop a "hold" before the next speech). */
export function nextSpeechAfter(words: Word[], end: number): number | null {
  const w = words.find((x) => x.start > end + 0.05);
  return w ? w.start : null;
}
