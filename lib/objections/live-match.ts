import { normalizeForSearch } from "./search";
import { appliesToLob, visibleIn, type Objection } from "./types";

/**
 * Live objection matching, for a transcript that arrives a few words at a time.
 *
 * The one decision everything else follows from: A WRONG CARD MID-CALL IS WORSE THAN NO CARD.
 * So this is precision-first and deliberately dumb. There is no fuzzy string distance and no
 * unordered word-bag; the only ways to match are the exact phrase, or the trigger's content words
 * in order inside a short span. Everything smarter belongs in the CORPUS, which Isaac edits in
 * Sanity with no deploy — that is the tuning surface, not this file.
 *
 * WHY NOT EDIT DISTANCE. Levenshtein exists to repair TYPOS, and speech recognition does not make
 * typos: it makes whole-word substitutions ("cannot" for "can't", "call me black" for "call me
 * back"). Character-level fuzz therefore fixes an error class that does not occur here while
 * blurring the one that does.
 *
 * WHY NOT BAG-OF-WORDS. With this corpus, unordered overlap fires the "won't share personal info"
 * objection on "sure, let me give you my personal information" — the exact opposite of an
 * objection. Order plus a bounded span is what separates "talk to my kids" from "my kids talk to
 * me about it".
 *
 * WHY WORDS AND NOT SECONDS. The window is 24 tokens (~10-12s of speech; the longest seeded
 * trigger is 7 tokens). A word window is deterministic and testable by hand; a time window makes
 * every test depend on a clock and drifts with speech rate and with how the vendor chunks partials.
 */

/** ~10-12s of speech: one whole objection utterance, and nothing from the paragraph before it. */
export const WINDOW_TOKENS = 24;
/**
 * How late in the window a match may end, so stale text cannot fire once a cooldown lapses.
 *
 * **Widened from 12 to 20 after watching it lose real objections on live Spanish calls.** People do
 * not stop talking after they object — "déjame pensarlo y después yo te llamo para darte una
 * respuesta porque ahorita no estoy seguro" is one breath, and at 12 the objection had scrolled out
 * of the recent half before the sentence finished, so nothing fired at all. Measured: the phrase
 * survived 8 trailing words and was dropped at 14.
 *
 * 20 of 24 is still a guard, not a removal — the window is only ~10-12 seconds of speech, so
 * everything in it is recent by construction, and the first four tokens remain excluded. The reason
 * it can be this permissive is that `ObjectionFireGate` refuses to show the same objection again
 * within REFIRE_MS, so the case this defends against is narrow: a DIFFERENT objection, suppressed
 * by a cooldown, firing a few seconds later than it should. That is a card arriving late, which is
 * better than the objection never arriving at all.
 */
export const RECENCY_TOKENS = 20;
/** Filler tokens tolerated inside an ordered match: "can't REALLY EVEN afford". */
export const MAX_FILLER_TOKENS = 3;
export const FIRE_THRESHOLD = 0.7;
/** Equal to the card's on-screen life, so two cards can never be up at once. */
export const COOLDOWN_MS = 12_000;
/** Passes a partial-only match must survive before firing (~150-400ms each). */
export const MIN_CONFIRMATIONS = 2;
/**
 * How long before the SAME objection may fire again. It used to be "never again this session",
 * which was right for a 10-minute Final Expense call and wrong for a two-hour IUL sale, where
 * "lo tengo que pensar" comes back at minute 40 and again at minute 110 and the second one got no
 * card. Three minutes is long enough that one rambling objection never fires twice.
 */
export const REFIRE_MS = 3 * 60_000;
/**
 * Silence that ends a context. After this long with no new transcript the window starts empty, so
 * an objection said before a long pause cannot fire again on the next "sí" once REFIRE_MS lapses.
 */
export const STALE_CONTEXT_MS = 20_000;

/**
 * ASR punctuation, stripped.
 *
 * normalizeForSearch() handles diacritics and curly quotes but leaves punctuation alone, which is
 * right for a keyboard and WRONG for a transcript: "Can you call me back." tokenizes with a
 * trailing "back." and the trigger "call me back" never matches at end of sentence — which is
 * exactly where an objection lands. This is not a second normalizer; it CALLS the existing one and
 * adds the single step a transcript needs that typing does not.
 *
 * Apostrophes go too, so "can't" becomes "cant". Safe, because triggers run through this same
 * function and reduce identically.
 */
const SPOKEN_PUNCTUATION = /[.,!?;:¿¡"'`()\[\]{}…—–-]/g;

export function normalizeSpokenText(value: string): string {
  return normalizeForSearch(value).replace(SPOKEN_PUNCTUATION, " ").replace(/\s+/g, " ").trim();
}

export function tokenizeSpoken(value: string): string[] {
  const normalized = normalizeSpokenText(value);
  return normalized ? normalized.split(" ") : [];
}

/**
 * Stopwords, with negation deliberately absent.
 *
 * "not", "no", "nunca", "nada" stay in. Dropping negation collapses "I'm not interested" and
 * "I'm interested" into the same content bag, which is the worst false positive this feature could
 * possibly produce. Note that being too aggressive here is SAFE in the other direction: a trigger
 * left with fewer than two content tokens is demoted to exact-phrase-only, so an over-long list
 * costs recall, never precision. Written unaccented — normalizeForSearch already stripped them.
 */
export const SPOKEN_STOPWORDS = new Set([
  // English
  "a", "an", "the", "is", "it", "its", "this", "that", "to", "of", "in", "on", "for", "and", "or",
  "but", "so", "we", "you", "your", "i", "im", "me", "my", "do", "did", "was", "be", "been", "am",
  "are", "at", "with", "just", "really", "well", "okay", "ok", "yeah", "um", "uh", "like", "gonna",
  "going", "there", "then", "can", "could", "would", "will", "have", "has",
  // Spanish
  "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al", "en", "y", "o", "pero",
  "que", "se", "es", "son", "mi", "mis", "su", "sus", "lo", "le", "por", "para", "con", "yo", "tu",
  "usted", "muy", "bien", "este", "esta", "eso", "esto", "pues", "como",
]);

export interface CompiledTrigger {
  objectionId: string;
  /** The trigger as authored. Never shown on the card; kept for debugging. */
  raw: string;
  tokens: string[];
  content: string[];
  /** Fewer than two content tokens: only the verbatim phrase may fire it. */
  exactOnly: boolean;
}

export interface LiveTriggerIndex {
  triggers: CompiledTrigger[];
  objectionCount: number;
}

export interface LiveMatchCandidate {
  objectionId: string;
  trigger: string;
  /**
   * A RANKER, not a probability. 1.0 exact phrase, 0.75 / 0.70 ordered content. Never surface it
   * to the agent as a confidence — it is not calibrated and cannot be.
   */
  score: number;
  /** Index of the last matched token; drives the recency guard and committed-vs-partial. */
  endToken: number;
  matchedTokens: number;
}

/**
 * Keyed on the objections array identity, so it survives every render of the dashboard but is
 * discarded the moment Sanity Live hands down a new array. Compilation runs on every partial
 * transcript — several times a second — over ~90 triggers, so this is not premature.
 */
const indexCache = new WeakMap<Objection[], Map<string, LiveTriggerIndex>>();

/**
 * Candidates for THIS product in THIS language, and nothing else.
 *
 * Reuses appliesToLob + visibleIn so the live matcher can never suggest a card the grid would not
 * show — including visibleIn's rule that an objection with no written answer is not a candidate,
 * because a card that opens onto an empty panel costs dead air.
 *
 * Only the ACTIVE language's triggers are compiled. Cross-language matching is where nonsense
 * comes from (short Spanish triggers collide with English filler), and the client speaks one
 * language; the dashboard's existing EN/ES toggle is the switch.
 */
export function buildLiveIndex(
  objections: Objection[],
  lob: string,
  language: "en" | "es"
): LiveTriggerIndex {
  let perArray = indexCache.get(objections);
  if (!perArray) {
    perArray = new Map();
    indexCache.set(objections, perArray);
  }
  const key = `${lob}|${language}`;
  const cached = perArray.get(key);
  if (cached) return cached;

  const triggers: CompiledTrigger[] = [];
  let objectionCount = 0;

  for (const objection of objections) {
    if (!appliesToLob(objection, lob) || !visibleIn(objection, language)) continue;
    objectionCount += 1;
    const raws = (language === "en" ? objection.triggersEn : objection.triggersEs) ?? [];
    for (const raw of raws) {
      const tokens = tokenizeSpoken(raw);
      if (tokens.length === 0) continue;
      const content = tokens.filter((token) => !SPOKEN_STOPWORDS.has(token));
      triggers.push({
        objectionId: objection._id,
        raw,
        tokens,
        content,
        exactOnly: content.length < 2,
      });
    }
  }

  const index: LiveTriggerIndex = { triggers, objectionCount };
  perArray.set(key, index);
  return index;
}

/** Last exact occurrence of a token sequence. Word boundaries are free: we compare whole tokens. */
function findLastSequence(hay: string[], needle: string[]): number {
  if (needle.length === 0 || needle.length > hay.length) return -1;
  for (let start = hay.length - needle.length; start >= 0; start -= 1) {
    let ok = true;
    for (let i = 0; i < needle.length; i += 1) {
      if (hay[start + i] !== needle[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return start + needle.length - 1;
  }
  return -1;
}

/** Latest in-order occurrence within maxSpan tokens. Anchored at the END, so recency wins. */
function findLastOrdered(
  hay: string[],
  needle: string[],
  maxSpan: number
): { start: number; end: number } | null {
  if (needle.length === 0) return null;
  const last = needle[needle.length - 1];
  for (let end = hay.length - 1; end >= 0; end -= 1) {
    if (hay[end] !== last) continue;
    let need = needle.length - 2;
    let i = end - 1;
    while (need >= 0 && i >= 0 && end - i + 1 <= maxSpan) {
      if (hay[i] === needle[need]) need -= 1;
      i -= 1;
    }
    if (need < 0) {
      const start = i + 1;
      if (end - start + 1 <= maxSpan) return { start, end };
    }
  }
  return null;
}

/**
 * Better of two candidates: higher score, then longer match (specificity), then later (recency).
 *
 * A free function rather than a closure over an outer `let`, which is what the earlier draft did.
 * TypeScript does not narrow an outer mutable through an arrow function, and the result is either
 * a spurious "possibly null" or a genuine `never`, depending on the compiler's mood.
 */
function better(a: LiveMatchCandidate | null, b: LiveMatchCandidate): LiveMatchCandidate {
  if (!a) return b;
  if (b.score !== a.score) return b.score > a.score ? b : a;
  if (b.matchedTokens !== a.matchedTokens) return b.matchedTokens > a.matchedTokens ? b : a;
  return b.endToken > a.endToken ? b : a;
}

/**
 * Best candidate in the window, or null.
 *
 * Two tiers, and nothing in between:
 *   1.00  the exact phrase, as tokens
 *   0.75  >=3 content tokens, in order, within content.length + MAX_FILLER_TOKENS
 *   0.70  exactly 2 content tokens, in order, with at most 1 filler between them
 */
export function scoreWindow(index: LiveTriggerIndex, tokens: string[]): LiveMatchCandidate | null {
  if (tokens.length === 0) return null;
  const recencyFloor = Math.max(0, tokens.length - RECENCY_TOKENS);
  let best: LiveMatchCandidate | null = null;

  for (const trigger of index.triggers) {
    const exactEnd = findLastSequence(tokens, trigger.tokens);
    if (exactEnd >= 0) {
      if (exactEnd >= recencyFloor) {
        best = better(best, {
          objectionId: trigger.objectionId,
          trigger: trigger.raw,
          score: 1,
          endToken: exactEnd,
          matchedTokens: trigger.tokens.length,
        });
      }
      continue;
    }
    if (trigger.exactOnly) continue;

    const maxSpan = trigger.content.length + MAX_FILLER_TOKENS;
    const ordered = findLastOrdered(tokens, trigger.content, maxSpan);
    if (!ordered || ordered.end < recencyFloor) continue;

    const gaps = ordered.end - ordered.start + 1 - trigger.content.length;
    const score = trigger.content.length >= 3 ? 0.75 : gaps <= 1 ? 0.7 : 0;
    if (score < FIRE_THRESHOLD) continue;

    best = better(best, {
      objectionId: trigger.objectionId,
      trigger: trigger.raw,
      score,
      endToken: ordered.end,
      matchedTokens: trigger.content.length,
    });
  }

  return best;
}

/** How close the heard words came to a trigger, whether or not anything fired. */
export interface NearestMatch {
  objectionId: string;
  trigger: string;
  /** Share of the trigger's content words present, in order. 0-1. Not a firing score. */
  coverage: number;
  /** The words that did line up, for showing which half of a phrase was heard. */
  matched: string[];
  /** The words that did not — the ones to consider adding to the corpus. */
  missing: string[];
}

/**
 * The closest trigger to what was heard, IGNORING the fire threshold and the recency floor.
 *
 * Diagnostics only, and deliberately separate from `scoreWindow` so it cannot influence what fires.
 * It exists because the live panel's "closest match" line used to be fed from `scoreWindow`, which
 * has already discarded everything below the bar — so a genuine near-miss reported as "nothing
 * resembled that", which is the opposite of the truth and precisely when the agent needs to know.
 *
 * Coverage rather than the firing tiers: "you said 3 of the 4 words in 'hablar con mi esposo
 * primero', missing 'esposo'" tells you what to write in Sanity. A score of 0.4 does not.
 */
export function nearestCandidate(index: LiveTriggerIndex, tokens: string[]): NearestMatch | null {
  if (tokens.length === 0) return null;
  let best: NearestMatch | null = null;

  for (const trigger of index.triggers) {
    const needle = trigger.content.length > 0 ? trigger.content : trigger.tokens;
    if (needle.length === 0) continue;

    // Longest in-order run of the trigger's words present anywhere in the window.
    let matchedCount = 0;
    let cursor = 0;
    const matched: string[] = [];
    for (const token of tokens) {
      if (cursor < needle.length && token === needle[cursor]) {
        matched.push(needle[cursor]);
        cursor += 1;
        matchedCount += 1;
      }
    }

    const coverage = matchedCount / needle.length;
    if (coverage === 0) continue;
    if (best && coverage <= best.coverage) continue;

    best = {
      objectionId: trigger.objectionId,
      trigger: trigger.raw,
      coverage,
      matched,
      missing: needle.filter((word) => !matched.includes(word)),
    };
  }

  return best;
}

/**
 * The rolling window: committed text plus the live partial, capped at WINDOW_TOKENS.
 *
 * Both are matched. Partials are what make this feel instant; the gate below is what stops a
 * retracted hypothesis from popping a card.
 */
export class LiveTranscriptWindow {
  private committed: string[] = [];
  private partial: string[] = [];
  private lastHeardAt = 0;

  /**
   * Call with the arrival time of each transcript, BEFORE commit/setPartial. A gap longer than
   * STALE_CONTEXT_MS starts a fresh context (see that constant). Optional, so offline audits that
   * replay phrases without a clock behave exactly as before.
   */
  touch(now: number): void {
    if (this.lastHeardAt > 0 && now - this.lastHeardAt > STALE_CONTEXT_MS) this.reset();
    this.lastHeardAt = now;
  }

  commit(text: string): void {
    this.committed.push(...tokenizeSpoken(text));
    this.partial = [];
    if (this.committed.length > WINDOW_TOKENS) {
      this.committed = this.committed.slice(-WINDOW_TOKENS);
    }
  }

  setPartial(text: string): void {
    this.partial = tokenizeSpoken(text);
  }

  snapshot(): { tokens: string[]; committedCount: number } {
    const all = [...this.committed, ...this.partial];
    const offset = Math.max(0, all.length - WINDOW_TOKENS);
    return {
      tokens: all.slice(offset),
      committedCount: Math.max(0, this.committed.length - offset),
    };
  }

  reset(): void {
    this.committed = [];
    this.partial = [];
  }
}

/**
 * The fire gate: dedup, cooldown, and partial confirmation.
 *
 * Rules, in order:
 *   - same objection fired within REFIRE_MS -> suppressed (the grid and Ctrl+K are still there)
 *   - inside the cooldown        -> suppressed, and confirmations do NOT accumulate
 *   - span lands in committed text -> fire now
 *   - partial only               -> fire on the MIN_CONFIRMATIONS-th consecutive pass
 *
 * The confirmation rule is the whole reason partials are safe to match. ASR emits a hypothesis and
 * then rewrites it — "I can't afford" becomes "I can order" — and holding a partial-only hit for
 * one more pass costs about a third of a second and kills that entire failure mode.
 */
export class ObjectionFireGate {
  /** objectionId -> when it last fired. */
  private fired = new Map<string, number>();
  private lastFiredAt = 0;
  private pending: { objectionId: string; count: number } | null = null;
  private fires = 0;

  constructor(
    private readonly cooldownMs = COOLDOWN_MS,
    private readonly minConfirmations = MIN_CONFIRMATIONS,
    private readonly refireMs = REFIRE_MS
  ) {}

  reset(): void {
    this.fired.clear();
    this.lastFiredAt = 0;
    this.pending = null;
    this.fires = 0;
  }

  /** Cards shown this session, for the session health report. */
  get firedCount(): number {
    return this.fires;
  }

  accept(
    candidate: LiveMatchCandidate | null,
    committedCount: number,
    now: number
  ): LiveMatchCandidate | null {
    const firedAt = candidate ? this.fired.get(candidate.objectionId) : undefined;
    if (!candidate || (firedAt !== undefined && now - firedAt < this.refireMs)) {
      this.pending = null;
      return null;
    }
    if (now - this.lastFiredAt < this.cooldownMs) {
      this.pending = null;
      return null;
    }

    const inCommitted = candidate.endToken < committedCount;
    if (!inCommitted) {
      if (this.pending?.objectionId === candidate.objectionId) {
        this.pending.count += 1;
      } else {
        this.pending = { objectionId: candidate.objectionId, count: 1 };
      }
      if (this.pending.count < this.minConfirmations) return null;
    }

    this.fired.set(candidate.objectionId, now);
    this.lastFiredAt = now;
    this.pending = null;
    this.fires += 1;
    return candidate;
  }
}

/* ────────────────────────────────────────────────────────────────────────────
 * TESTS-IN-COMMENTS — the cases this file is designed against. Every trigger
 * below is real, from scripts/migrate-objections-to-library.ts.
 *
 * NORMALISATION
 *   normalizeSpokenText("Can you call me back?")   -> "can you call me back"
 *   normalizeSpokenText("I can’t afford it.") -> "i cant afford it"
 *   REGRESSION: without the punctuation strip, "call me back." never matched "call me back",
 *   which is precisely where an objection lands — at the end of a sentence.
 *
 * TIER 1 — exact phrase
 *   "well i cant afford it right now"  + "can't afford"  -> 1.0  FIRES
 *   "can you just call me back tomorrow" + "call me back" -> 1.0  FIRES
 *
 * TIER 2 — ordered content, bounded span
 *   "i really cant even afford that" + "can't afford"
 *     -> content [cant,afford], gap 1 -> 0.70 FIRES
 *   "i need to talk it over with my kids" + "talk to my kids"
 *     -> content [talk,kids], span 6 > 2+3 -> REJECTED.
 *        An honest miss. The fix is a trigger, not an algorithm: add "talk it over with my kids".
 *
 * DEMOTION TO EXACT-ONLY (the safety valve)
 *   "pensarlo"   -> content [pensarlo] -> exactOnly. Cannot fuzzy-fire.
 *   "por correo" -> "por" is a stopword -> content [correo] -> exactOnly, but the exact phrase
 *        still appears inside "se lo mando por correo electronico" and DOES fire. This one is a
 *        CORPUS problem, not a code problem — lengthen it to "mandeme algo por correo".
 *   "despues" / "mas tarde" -> 1 content token -> exactOnly, and still short enough to fire on
 *        scheduling chatter. Prune or lengthen before go-live.
 *
 * NEGATION
 *   "not interested" keeps "not": "im not interested" -> exact FIRES.
 *   "im very interested" -> no "not", and [interested] alone is exactOnly -> NO FIRE. Correct.
 *
 * KNOWN FALSE POSITIVE, accepted and documented
 *   "personal information" has two content tokens, so it fires on "what personal information do
 *   you need" — a buying signal. Costs one glance at a corner card that expires in 12s.
 *
 * TIE-BREAKING
 *   "im not interested just call me back" matches both "not interested" and
 *   "not interested call me back". Equal score 1.0 -> the longer trigger wins, which is the more
 *   specific and more useful card.
 *
 * RECENCY GUARD
 *   A 24-token window whose match ends at token 3 (recencyFloor 12) is dropped, so nothing fires
 *   on something said twenty words ago the instant a cooldown lapses.
 *
 * GATE
 *   partial "i cant afford"    pass 1 -> null (pending 1)
 *   partial "i cant afford it" pass 2 -> FIRES
 *   partial "i can order" (ASR rewrote it) after pass 1 -> pending cleared, nothing fires
 *   committed "i cant afford it" -> FIRES on pass 1, no wait
 *   same objection 5s later      -> null (fired within REFIRE_MS)
 *   same objection 4 min later   -> FIRES again (a long IUL call repeats objections)
 *   WINDOW: 25 s of silence, then "si" -> touch() empties the window, the old objection is gone
 *   different objection 5s later -> null (cooldown); at 13s -> fires
 *   reset() on stop -> everything eligible again for the next call
 * ──────────────────────────────────────────────────────────────────────────── */
