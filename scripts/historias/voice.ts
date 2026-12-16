/**
 * Who is speaking? The video model sometimes gives a line to the right mouth with the wrong voice (Ep05: a father
 * answering his daughter in her voice). The transcript can't see it, the frames can't hear it, so this measures the
 * pitch of every spoken line. Pure arithmetic on the sound: no AI, no cost.
 */
import { execFileSync } from "node:child_process";
import { FFMPEG } from "./config";

const RATE = 16000;
const LO = 65, HI = 480; // Hz: from a deep man to a young child

/** Mono 16 kHz samples of [t0, t1] seconds, kept to the band where the voice's fundamental lives. */
function samples(src: string, t0: number, t1: number): Float32Array {
  const raw = execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-ss", t0.toFixed(3), "-t", (t1 - t0).toFixed(3), "-i", src, "-vn", "-ac", "1", "-ar", String(RATE),
    "-af", "highpass=f=60,lowpass=f=1000", "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
  const n = Math.floor(raw.length / 2), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = raw.readInt16LE(i * 2) / 32768;
  return x;
}

/** Pitch of each voiced 40 ms window (YIN), Hz. */
export function pitchTrack(x: Float32Array): number[] {
  const W = Math.round(0.04 * RATE), hop = Math.round(0.01 * RATE);
  const minLag = Math.floor(RATE / HI), maxLag = Math.ceil(RATE / LO);
  const rms: number[] = [];
  for (let s = 0; s + W + maxLag < x.length; s += hop) { let e = 0; for (let i = s; i < s + W; i++) e += x[i] * x[i]; rms.push(Math.sqrt(e / W)); }
  const loud = [...rms].sort((a, b) => a - b)[Math.floor(rms.length * 0.9)] ?? 0;
  const out: number[] = [];
  const d = new Float32Array(maxLag + 1);
  for (let f = 0; f < rms.length; f++) {
    if (rms[f] < loud * 0.2) continue;
    const s = f * hop;
    let run = 0, best = -1;
    for (let lag = 1; lag <= maxLag; lag++) {
      let v = 0;
      for (let i = s; i < s + W; i++) { const k = x[i] - x[i + lag]; v += k * k; }
      run += v;
      d[lag] = run ? (v * lag) / run : 1;
    }
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (d[lag] < 0.15) { while (lag + 1 <= maxLag && d[lag + 1] < d[lag]) lag++; best = lag; break; }
    }
    if (best > 0) {
      const a = d[best - 1], b = d[best], c = d[best + 1] ?? b, den = a - 2 * b + c;
      out.push(RATE / (best + (den ? (a - c) / (2 * den) : 0)));
    }
  }
  return out;
}

export type Pitch = { hz: number; voiced: number };

/** Median pitch of one stretch; voiced = how many 10 ms windows carried a clear pitch. */
export function pitchOf(src: string, t0: number, t1: number): Pitch {
  const p = pitchTrack(samples(src, t0, t1)).sort((a, b) => a - b);
  return { hz: p.length ? p[Math.floor(p.length / 2)] : 0, voiced: p.length };
}
