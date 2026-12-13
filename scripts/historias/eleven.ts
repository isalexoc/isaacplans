/** ElevenLabs: Scribe (word timings), text-to-speech with timings, Music. Same endpoints the app uses. */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { sleep } from "./util";

const key = () => {
  const k = process.env.ELEVENLABS_API_KEY;
  if (!k) throw new Error("ELEVENLABS_API_KEY is not set");
  return k;
};

export type Word = { text: string; start: number; end: number };

/** Spanish transcription with word timestamps. */
export async function scribe(audioPath: string, cacheJson?: string): Promise<{ text: string; words: Word[] }> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const fd = new FormData();
    fd.append("model_id", "scribe_v2");
    fd.append("language_code", "spa");
    fd.append("timestamps_granularity", "word");
    fd.append("tag_audio_events", "false");
    fd.append("file", new Blob([readFileSync(audioPath)], { type: "audio/mpeg" }), basename(audioPath));
    const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key() }, body: fd,
      signal: AbortSignal.timeout(180000) }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }) as unknown as Response);
    const t = await r.text();
    if (r.ok) {
      if (cacheJson) writeFileSync(cacheJson, t);
      const j = JSON.parse(t);
      const words: Word[] = (j.words ?? []).filter((w: any) => w.type === "word" && String(w.text).trim())
        .map((w: any) => ({ text: String(w.text).trim(), start: Number(w.start), end: Number(w.end) }));
      return { text: j.text ?? "", words };
    }
    if (![429, 500, 502, 503, 504, 0].includes(r.status)) throw new Error(`scribe HTTP ${r.status}: ${t.slice(0, 300)}`);
    await sleep(5000 * attempt);
  }
  throw new Error("scribe failed after 3 attempts");
}

/** Voice-over with word timings (eleven_v4: speed is ignored, fit timing with text length). */
export async function tts(text: string, voiceId: string, model: string, outMp3: string, seed = 7): Promise<{ words: Word[]; seconds: number }> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps?output_format=mp3_44100_128`, {
      method: "POST", headers: { "xi-api-key": key(), "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: model, language_code: "es", seed }), signal: AbortSignal.timeout(180000),
    }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: String(e) }) }) as unknown as Response);
    const j: any = await r.json().catch(() => null);
    if (r.ok && j?.audio_base64) {
      writeFileSync(outMp3, Buffer.from(j.audio_base64, "base64"));
      const a = j.alignment, words: Word[] = [];
      let cur: Word | null = null;
      a.characters.forEach((ch: string, i: number) => {
        if (/\s/.test(ch)) { if (cur) { words.push(cur); cur = null; } return; }
        if (!cur) cur = { text: "", start: a.character_start_times_seconds[i], end: 0 };
        cur.text += ch;
        cur.end = a.character_end_times_seconds[i];
      });
      if (cur) words.push(cur);
      return { words, seconds: words.at(-1)?.end ?? 0 };
    }
    if (r.status && ![429, 500, 502, 503, 504].includes(r.status)) throw new Error(`tts HTTP ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
    await sleep(6000 * attempt);
  }
  throw new Error("tts failed after 3 attempts");
}

/** An instrumental bed (ElevenLabs Music). */
export async function music(prompt: string, seconds: number, outMp3: string): Promise<string> {
  const r = await fetch("https://api.elevenlabs.io/v1/music", {
    method: "POST", headers: { "xi-api-key": key(), "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({ prompt, music_length_ms: Math.round(seconds * 1000), model_id: "music_v1" }), signal: AbortSignal.timeout(300000),
  });
  if (!r.ok) throw new Error(`music HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
  writeFileSync(outMp3, Buffer.from(await r.arrayBuffer()));
  return outMp3;
}
