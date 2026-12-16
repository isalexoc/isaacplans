/**
 * ffmpeg work (the repo's ffmpeg-static; there is no ffprobe). Every picture segment is cut on the 24 fps
 * frame grid and the audio is cut with the very same times, so sound and picture never drift.
 */
import { existsSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { FFMPEG, FPS, H, W } from "./config";
import { run } from "./util";

const ff = (args: string[]) => run(FFMPEG, ["-hide_banner", "-y", ...args]);

export async function probe(src: string): Promise<{ w: number; h: number; dur: number; hasAudio: boolean }> {
  const { stderr } = await run(FFMPEG, ["-hide_banner", "-i", src]).catch((e: Error) => ({ stderr: e.message, stdout: "" }));
  const v = stderr.match(/Video:.*?,\s(\d{2,5})x(\d{2,5})/);
  const d = stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
  return {
    w: v ? Number(v[1]) : 0, h: v ? Number(v[2]) : 0,
    dur: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    hasAudio: /Audio:/.test(stderr),
  };
}

export async function extractAudio(src: string, outMp3: string, t0?: number, t1?: number): Promise<string> {
  const cut = t0 !== undefined ? ["-ss", t0.toFixed(3), ...(t1 !== undefined ? ["-to", t1.toFixed(3)] : [])] : [];
  await ff(["-i", src, ...cut, "-vn", "-ac", "1", "-ar", "44100", "-b:a", "128k", outMp3]);
  return outMp3;
}

/** Integrated loudness (LUFS) of a file or a part of it. */
export async function lufs(src: string, t0?: number, t1?: number): Promise<number> {
  const cut = t0 !== undefined ? ["-ss", t0.toFixed(3), "-to", (t1 ?? t0 + 1).toFixed(3)] : [];
  const { stderr } = await run(FFMPEG, ["-hide_banner", ...cut, "-i", src, "-af", "loudnorm=print_format=json", "-vn", "-f", "null", "-"]);
  const j = JSON.parse(stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1));
  const v = Number(j.input_i);
  return Number.isFinite(v) ? v : -70;
}

/** One still per time, small, then tiled into a contact sheet (for Claude's visual review). */
export async function contactSheet(src: string, times: number[], outJpg: string, cols = 4, thumbW = 300): Promise<string> {
  const thumbH = Math.round((thumbW * H) / W);
  const tmp = outJpg.replace(/\.jpg$/, "");
  for (let i = 0; i < times.length; i++) {
    await ff(["-ss", Math.max(0, times[i]).toFixed(3), "-i", src, "-frames:v", "1",
      "-vf", `scale=${thumbW}:${thumbH}:force_original_aspect_ratio=increase,crop=${thumbW}:${thumbH}`, "-q:v", "3", `${tmp}_${String(i + 1).padStart(2, "0")}.jpg`]);
  }
  const rows = Math.ceil(times.length / cols);
  await ff(["-i", `${tmp}_%02d.jpg`, "-vf", `tile=${cols}x${rows}:padding=6:color=black`, "-frames:v", "1", "-q:v", "3", outJpg]);
  for (let i = 0; i < times.length; i++) { const p = `${tmp}_${String(i + 1).padStart(2, "0")}.jpg`; if (existsSync(p)) unlinkSync(p); }
  return outJpg;
}

/** A full-size still (PNG) at time t. */
export async function still(src: string, t: number, outPng: string): Promise<string> {
  await ff(["-ss", Math.max(0, t).toFixed(3), "-i", src, "-frames:v", "1", outPng]);
  return outPng;
}

/** Hard cuts inside a clip (multi-shot montages). Returns cut times in seconds. */
export async function sceneCuts(src: string, threshold = 0.32): Promise<number[]> {
  const { stderr } = await run(FFMPEG, ["-hide_banner", "-i", src, "-an", "-vf", `select='gt(scene,${threshold})',showinfo`, "-f", "null", "-"]);
  const cuts = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
  return cuts.filter((t, i) => i === 0 || t - cuts[i - 1] > 0.8);
}

export const toFrames = (sec: number) => Math.max(1, Math.round(sec * FPS));

/** Picture only, exactly `frames` frames from `src` starting at t0, cover-cropped to 1080x1920 at 24 fps. */
export async function videoSegment(src: string, t0: number, frames: number, out: string, crop?: { x: number; y: number; w: number; h: number }): Promise<string> {
  await ff(["-ss", Math.max(0, t0).toFixed(4), "-i", src, "-an",
    "-vf", `${crop ? `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},` : ""}scale=${W}:${H}:force_original_aspect_ratio=increase${crop ? ":flags=lanczos" : ""},crop=${W}:${H},setsar=1,fps=${FPS},tpad=stop_mode=clone:stop_duration=10`,
    "-frames:v", String(frames), "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", out]);
  return out;
}

export type AudioPart = { src: string; t0: number; frames: number; gainDb: number };

/** Concatenate audio parts (each exactly `frames`/FPS long; silence-padded if the source is short). */
export async function buildVoice(parts: AudioPart[], outWav: string): Promise<string> {
  const inputs: string[] = [], chains: string[] = [], labels: string[] = [];
  const srcIndex = new Map<string, number>();
  for (const p of parts) if (!srcIndex.has(p.src)) { srcIndex.set(p.src, srcIndex.size); inputs.push("-i", p.src); }
  parts.forEach((p, i) => {
    const d = p.frames / FPS;
    chains.push(`[${srcIndex.get(p.src)}:a]atrim=start=${p.t0.toFixed(4)}:end=${(p.t0 + d).toFixed(4)},asetpts=PTS-STARTPTS,` +
      `aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${d.toFixed(4)},atrim=0:${d.toFixed(4)},volume=${p.gainDb.toFixed(2)}dB,` +
      `afade=t=in:d=0.03,afade=t=out:st=${Math.max(0, d - 0.05).toFixed(4)}:d=0.05[a${i}]`);
    labels.push(`[a${i}]`);
  });
  const graph = chains.join(";") + ";" + labels.join("") + `concat=n=${parts.length}:v=0:a=1,highpass=f=70[v]`;
  const script = outWav + ".graph.txt";
  writeFileSync(script, graph);
  await ff([...inputs, "-filter_complex_script", script, "-map", "[v]", "-ar", "48000", "-ac", "2", outWav]);
  return outWav;
}

/** Voice + quiet music bed, mastered for social (about -14.5 LUFS, limited peaks). */
export async function master(voiceWav: string, musicMp3: string | null, seconds: number, outWav: string, musicLufs = -33): Promise<string> {
  const tmp = outWav + ".mix.wav";
  if (musicMp3) {
    const mg = musicLufs - (await lufs(musicMp3, 0, 60));
    await ff(["-i", voiceWav, "-stream_loop", "-1", "-i", musicMp3, "-filter_complex",
      `[1:a]atrim=0:${seconds.toFixed(3)},volume=${mg.toFixed(2)}dB,afade=t=in:d=1.0,afade=t=out:st=${(seconds - 1.6).toFixed(3)}:d=1.6[m];` +
      `[0:a]apad,atrim=0:${seconds.toFixed(3)}[v];[v][m]amix=inputs=2:normalize=0[x]`, "-map", "[x]", "-ar", "48000", "-ac", "2", tmp]);
  } else {
    await ff(["-i", voiceWav, "-af", `apad,atrim=0:${seconds.toFixed(3)}`, "-ar", "48000", "-ac", "2", tmp]);
  }
  const il = await lufs(tmp, 0, seconds);
  await ff(["-i", tmp, "-af", `volume=${(-14.5 - il).toFixed(2)}dB,alimiter=limit=0.84:level=false`, "-ar", "48000", "-ac", "2", outWav]);
  unlinkSync(tmp);
  return outWav;
}

/** Join the picture segments and lay the mastered audio under them: the final H.264/AAC file. */
export async function finalRender(segments: string[], audioWav: string, out: string, seconds: number): Promise<string> {
  const list = out + ".segments.txt";
  writeFileSync(list, segments.map((s) => `file '${s.replace(/'/g, "'\\''")}'`).join("\n"));
  await ff(["-f", "concat", "-safe", "0", "-i", list, "-i", audioWav, "-map", "0:v", "-map", "1:a",
    "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-maxrate", "10M", "-bufsize", "20M", "-pix_fmt", "yuv420p", "-profile:v", "high", "-level", "4.2",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-t", seconds.toFixed(3), "-movflags", "+faststart", out]);
  return out;
}

/** The same audio with `sec` seconds of silence in front. */
export async function padStart(src: string, outWav: string, sec: number): Promise<string> {
  await ff(["-i", src, "-af", `adelay=${Math.round(sec * 1000)}:all=1`, "-ar", "48000", "-ac", "2", outWav]);
  return outWav;
}

/**
 * Keep the published file under the hosting limit (Cloudinary refuses uploads over 100 MB with HTTP 413):
 * if it is bigger than maxMB, re-encode it at the bitrate that fits. Returns the final size in MB.
 */
export async function fitUnder(path: string, maxMB: number, seconds: number): Promise<number> {
  const mb = statSync(path).size / 1048576;
  if (mb <= maxMB) return mb;
  const kbps = Math.floor(((maxMB * 0.94 * 8 * 1024) / seconds) - 192);
  const tmp = path.replace(/\.mp4$/, ".fit.mp4");
  await ff(["-i", path, "-c:v", "libx264", "-preset", "slow", "-b:v", `${kbps}k`, "-maxrate", `${Math.round(kbps * 1.25)}k`, "-bufsize", `${kbps * 2}k`,
    "-pix_fmt", "yuv420p", "-profile:v", "high", "-level", "4.2", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-c:a", "copy", "-movflags", "+faststart", tmp]);
  renameSync(tmp, path);
  return statSync(path).size / 1048576;
}

/** Smaller copy for phones (WhatsApp Status, Telegram): 720p, about 4 Mbps. */
export async function phoneCopy(src: string, out: string): Promise<string> {
  await ff(["-i", src, "-vf", "scale=720:1280", "-c:v", "libx264", "-preset", "medium", "-crf", "24", "-maxrate", "4M", "-bufsize", "8M",
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out]);
  return out;
}
