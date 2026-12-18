/**
 * Gemini on Isaac's key: Omni for video (Interactions API, verified 2026-12-10) and the Pro image model for
 * character portraits and first frames. Both are paid per output; callers check `Spend` first.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { IMAGE_MODEL, OMNI_MODEL } from "./config";
import { log, sleep, sniffImage } from "./util";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const key = () => {
  const k = process.env.GEMINI_API_KEY;
  if (!k) throw new Error("GEMINI_API_KEY is not set");
  return k;
};
const mime = (p: string) => sniffImage(readFileSync(p));

export class GeminiCreditsError extends Error {}
/** The model declined the prompt or its images (safety filter): rewrite rather than retry as is. */
export class GeminiRefusedError extends Error {}

export type OmniJob = {
  name: string;
  prompt: string;
  duration: number;            // seconds, 3..15
  resolution?: "720p" | "1080p";
  images?: string[];           // local paths
  previous?: string;           // interaction id to extend
};
export type OmniResult = { path: string; interactionId: string; seconds: number };

function refusalText(j: unknown): string | null {
  const s = JSON.stringify(j ?? {}).toLowerCase();
  return /safety|blocked|prohibited|policy|refus|not allowed|minor|child/.test(s) ? JSON.stringify(j).slice(0, 400) : null;
}

/** One Omni generation (synchronous on Google's side: 30–210 s). Writes `${outDir}/${name}.mp4`. */
export async function omniGenerate(job: OmniJob, outDir: string): Promise<OmniResult> {
  const input = job.images?.length
    ? [...job.images.map((p) => ({ type: "image", data: readFileSync(p).toString("base64"), mime_type: mime(p) })), { type: "text", text: job.prompt }]
    : job.prompt;
  const body: Record<string, unknown> = {
    model: OMNI_MODEL, input, store: true,
    response_format: { type: "video", aspect_ratio: "9:16", resolution: job.resolution ?? "1080p", duration: `${job.duration}s`, delivery: "uri" },
  };
  if (job.previous) body.previous_interaction_id = job.previous;
  writeFileSync(`${outDir}/${job.name}.request.json`, JSON.stringify({ ...job, images: job.images }, null, 1));

  let r: Response | null = null, txt = "", j: any = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      r = await fetch(`${BASE}/interactions`, { method: "POST", headers: { "x-goog-api-key": key(), "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(15 * 60 * 1000) });
      txt = await r.text();
      try { j = JSON.parse(txt); } catch { j = null; }
      if (r.ok || ![429, 500, 502, 503, 504].includes(r.status)) break;
    } catch (e) {
      txt = (e as Error).message;
    }
    log(`  omni ${job.name}: attempt ${attempt} failed (${r?.status ?? "network"}) ${txt.replace(/\s+/g, " ").slice(0, 140)}`);
    await sleep(20000 * attempt);
  }
  if (r?.status === 402 || /prepa(id|y)|credits? (are )?(depleted|exhausted)|billing/i.test(txt)) throw new GeminiCreditsError(`Gemini credits: HTTP ${r?.status} ${txt.slice(0, 200)}`);
  if (!r?.ok || !j) {
    const refused = refusalText(j ?? txt);
    if (r?.status === 400 && refused) throw new GeminiRefusedError(`omni refused ${job.name}: ${refused}`);
    throw new Error(`omni ${job.name} failed: HTTP ${r?.status} ${txt.slice(0, 500)}`);
  }
  const slim = JSON.parse(JSON.stringify(j, (k, v) => (k === "data" && typeof v === "string" && v.length > 500 ? `<${v.length} b64>` : v)));
  writeFileSync(`${outDir}/${job.name}.response.json`, JSON.stringify(slim, null, 1));

  const out = `${outDir}/${job.name}.mp4`;
  for (const step of j.steps ?? []) for (const c of step.content ?? []) {
    if (c.type !== "video") continue;
    if (c.data) { writeFileSync(out, Buffer.from(c.data, "base64")); return { path: out, interactionId: j.id, seconds: job.duration }; }
    if (c.uri) {
      const id = (String(c.uri).match(/files\/([^:/?]+)/) ?? [])[1];
      for (let i = 0; i < 90 && id; i++) {
        const f: any = await (await fetch(`${BASE}/files/${id}`, { headers: { "x-goog-api-key": key() } })).json().catch(() => ({}));
        const st = f.state ?? f.file?.state;
        if (st === "ACTIVE" || !st) break;
        if (st === "FAILED") throw new Error(`omni ${job.name}: file processing FAILED`);
        await sleep(2000);
      }
      let d = await fetch(id ? `${BASE}/files/${id}:download?alt=media` : c.uri, { headers: { "x-goog-api-key": key() }, redirect: "follow" });
      if (!d.ok) d = await fetch(c.uri, { headers: { "x-goog-api-key": key() }, redirect: "follow" });
      if (!d.ok) throw new Error(`omni ${job.name}: download failed ${d.status}`);
      writeFileSync(out, Buffer.from(await d.arrayBuffer()));
      return { path: out, interactionId: j.id, seconds: job.duration };
    }
  }
  const refused = refusalText(slim);
  if (refused) throw new GeminiRefusedError(`omni returned no video for ${job.name} (filtered?): ${refused}`);
  throw new Error(`omni ${job.name}: no video in the response (status ${j.status})`);
}

/** One image from the Pro image model, optionally conditioned on reference images. Writes a PNG. */
export async function imageGenerate(prompt: string, refs: string[], outPath: string, aspect = "9:16"): Promise<string> {
  const parts = [...refs.map((p) => ({ inlineData: { mimeType: mime(p), data: readFileSync(p).toString("base64") } })), { text: prompt }];
  let lastErr = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await fetch(`${BASE}/models/${IMAGE_MODEL}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": key(), "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect, imageSize: "2K" } } }),
      signal: AbortSignal.timeout(5 * 60 * 1000),
    }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }) as unknown as Response);
    const txt = await r.text();
    if (r.status === 402) throw new GeminiCreditsError(`Gemini credits: ${txt.slice(0, 200)}`);
    if (r.ok) {
      const j = JSON.parse(txt);
      const img = (j.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.data);
      if (img) { writeFileSync(outPath, Buffer.from(img.inlineData.data, "base64")); return outPath; }
      const reason = j.candidates?.[0]?.finishReason ?? j.promptFeedback?.blockReason;
      if (reason && reason !== "STOP") throw new GeminiRefusedError(`image refused: ${reason}`);
      lastErr = `no image in response: ${txt.slice(0, 300)}`;
    } else {
      lastErr = `HTTP ${r.status} ${txt.slice(0, 300)}`;
      if (![429, 500, 502, 503, 504, 0].includes(r.status)) break;
    }
    await sleep(8000 * attempt);
  }
  throw new Error(`image generation failed: ${lastErr}`);
}

export type Heard = { who: "man" | "woman" | "boy" | "girl" | "unclear"; style: string; sure: "low" | "medium" | "high" };

/**
 * Who is speaking in each clip, by ear (gemini-3.1-pro). Asked neutrally, never "is this a woman?": a primed judge
 * hears what it is told to look for. Tested blind on 2026-12-18 with men, a woman and a girl as controls: all right.
 */
export async function whoSpeaks(mp3s: string[]): Promise<Heard[]> {
  const parts: unknown[] = [{ text: "Listen to each numbered audio clip and describe who is speaking, from the voice alone. For each clip: who (man, woman, boy, girl, or unclear), the way they speak (normal, shouting, laughing, whispering, other), and how sure you are (low, medium, high). Answer only with JSON: [{\"clip\": n, \"who\": \"...\", \"style\": \"...\", \"sure\": \"...\"}]." }];
  mp3s.forEach((f, i) => parts.push({ text: `Clip ${i + 1}:` }, { inline_data: { mime_type: "audio/mpeg", data: readFileSync(f).toString("base64") } }));
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-pro-preview:generateContent`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key() }, signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json" } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`gemini listen HTTP ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  const list = JSON.parse(j.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") || "[]") as ({ clip: number } & Heard)[];
  return mp3s.map((_, i) => list.find((x) => x.clip === i + 1) ?? { who: "unclear", style: "", sure: "low" });
}
