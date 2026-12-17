/** Offline checks of "who is speaking?" in the Historias IUL engine: `pnpm test:historias-speakers`. */
import assert from "node:assert/strict";
import { pitchTrack } from "./historias/voice";
import { coversFor, phrasesOf, type LipReading } from "./historias/speakers";

// Ep05, scene 2 (real timings): Sofi asks with her own mouth, then her father's lips say the rest of her line.
const w = (text: string, start: number, end: number) => ({ text, start, end });
const words = [w("Todo.", 6.26, 6.58), w("Te", 6.98, 7.06), w("quedó", 7.12, 7.36), w("precioso,", 7.42, 7.9), w("Cipota.", 7.98, 8.4),
  w("¿Y", 8.4, 8.82), w("lo", 8.86, 8.94), w("de", 8.98, 9.06), w("la", 9.12, 9.18), w("casa?", 9.28, 9.58),
  w("Te", 10.12, 10.2), w("la", 10.24, 10.3), w("voy", 10.34, 10.48), w("a", 10.5, 10.54), w("comprar,", 10.62, 11.08), w("de", 11.48, 11.56), w("verdad.", 11.62, 11.96)];
const span = (line: number, start: number, end: number) => ({ line, start, end, score: 1, heard: "", firstIdx: 0, lastIdx: 0 });
const phrases = phrasesOf([span(1, 6.26, 8.4), span(2, 8.4, 11.96)], words);
assert.deepEqual(phrases.map((p) => p.text), ["Todo. Te quedó precioso, Cipota.", "¿Y lo de la casa?", "Te la voy a comprar,", "de verdad."], "lines split where the speaker pauses");

const who = (line: number) => (line === 1 ? "javier" : "sofi");
const read = (talking: string[][], sure = true): LipReading[] => phrases.map((p, i) => ({ ...p, talking: talking[i], sure, evidence: "" }));
assert.equal(coversFor(read([["javier"], ["sofi"], ["sofi"], ["sofi"]]), who, 13).covers.length, 0, "the right mouths: nothing to hide");
assert.equal(coversFor(read([["javier"], ["sofi"], [], ["sofi", "javier"]]), who, 13).covers.length, 0, "unreadable lips, or the speaker among two, are not an error");
const bad = coversFor(read([["javier"], ["sofi"], ["javier"], ["javier"]]), who, 13);
assert.equal(bad.covers.length, 1, "two wrong phrases in a row are one insert");
assert.ok(bad.sure);
assert.ok(bad.covers[0].t0 > 9.58 && bad.covers[0].t0 < 10.12, "starts after the good phrase");
assert.ok(bad.covers[0].t1 > 11.96 && bad.covers[0].t1 < 12.3, "ends right after the last word");
const short = coversFor([{ line: 0, start: 7.16, end: 7.5, text: "¿Y vos?", talking: ["javier"], sure: true, evidence: "" }], () => "sofi", 12);
assert.ok(short.covers[0].t1 - short.covers[0].t0 >= 1.09, "an insert is long enough not to flash");

// The pitch meter, on synthetic voices (a fundamental with harmonics).
for (const hz of [105, 220, 300]) {
  const x = Float32Array.from({ length: 16000 }, (_, i) => [1, 2, 3].reduce((n, k) => n + Math.sin((2 * Math.PI * hz * k * i) / 16000) / k, 0) * 0.3);
  const p = pitchTrack(x).sort((a, b) => a - b);
  assert.ok(Math.abs(p[p.length >> 1] - hz) < 3, `${hz} Hz measured as ${p[p.length >> 1]?.toFixed(1)}`);
}
console.log("historias speakers: ok");

// ── the dialogue check: sound-alike lines pass, missing meaning doesn't (Ep07, 2026-12-17) ──
import { lineScore, soundOf, wordsBetweenLines } from "./historias/align";
import { tokens as tk } from "./historias/align";
const sc = (a: string, b: string) => lineScore(tk(a), tk(b));
assert.ok(sc("Con estos subí a techos treinta años, mijo.", "Con esto subía techos 30 años, mijo.") >= 0.8, "the take Ep07 lost three times");
assert.equal(soundOf(tk("vaya allá")), soundOf(tk("baya aya")));
assert.ok(sc("No lo sostengas solo, como yo.", "Lo sostengas solo, como yo.") < 0.8, "a dropped no is never forgiven");
assert.ok(sc("Ahora tú eres el techo de esta casa.", "Ahora tú eres el techo de esa casa.") >= 0.8);
assert.ok(sc("Mañana preguntamos por un seguro de vida.", "Mañana compramos un carro nuevo.") < 0.8, "a different line still fails");
const w2 = (t: string, s: number) => ({ text: t, start: s, end: s + 0.3 });
const take = ["Hola", "Rosa.", "y", "hoy", "no", "hubiera", "Adiós", "Rosa."].map((t, i) => w2(t, i));
const sp = (line: number, a: number, b: number) => ({ line, start: a, end: b + 0.3, score: 1, heard: "", firstIdx: a, lastIdx: b });
assert.deepEqual(wordsBetweenLines([sp(0, 0, 1), sp(1, 6, 7)], take), ["y", "hoy", "no", "hubiera"]);
assert.deepEqual(wordsBetweenLines([sp(0, 2, 3)], take), [], "one line: before and after are cut anyway");
console.log("historias dialogue check: ok");
