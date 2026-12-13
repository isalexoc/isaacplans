import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { LOG_DIR, TZ } from "./config";

/** Image type from the file's first bytes (the image model may return JPEG whatever we name the file). */
export function sniffImage(buf: Buffer): "image/png" | "image/jpeg" | "image/webp" {
  if (buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return "image/png";
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function ensureDir(p: string): string {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
  return p;
}

export function readJson<T>(p: string, fallback: T): T {
  if (!existsSync(p)) return fallback;
  return JSON.parse(readFileSync(p, "utf8")) as T;
}

export function writeJson(p: string, v: unknown): void {
  ensureDir(dirname(p));
  writeFileSync(p, JSON.stringify(v, null, 2) + "\n", "utf8");
}

/** Today's date (YYYY-MM-DD) in New York. */
export function todayNY(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

let logFile: string | null = null;
export function log(msg: string): void {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(msg);
  try {
    if (!logFile) logFile = `${ensureDir(LOG_DIR)}/${todayNY()}.log`;
    appendFileSync(logFile, line + "\n", "utf8");
  } catch { /* logging never breaks a run */ }
}

/** Run a program, capture stderr/stdout; throws with the tail of stderr on a non-zero exit. */
export function run(cmd: string, args: string[], opts: { input?: Buffer; quiet?: boolean } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    const out: Buffer[] = [], err: Buffer[] = [];
    p.stdout.on("data", (b) => out.push(b));
    p.stderr.on("data", (b) => err.push(b));
    p.on("error", reject);
    p.on("close", (code) => {
      const stdout = Buffer.concat(out).toString("utf8"), stderr = Buffer.concat(err).toString("utf8");
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd.split(/[\\/]/).pop()} exited ${code}: ${stderr.slice(-1500)}`));
    });
    if (opts.input) p.stdin.end(opts.input);
  });
}

/** Map with at most `n` promises in flight. */
export async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const res: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      res[i] = await fn(items[i], i);
    }
  }));
  return res;
}

export function slugify(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
}

/** Safe Windows folder name. */
export function folderName(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[<>:"/\\|?*¿¡]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** Running spend for one episode; refuses to go past the cap. */
export class Spend {
  items: { what: string; usd: number }[] = [];
  constructor(private cap: number) {}
  get total(): number { return this.items.reduce((s, i) => s + i.usd, 0); }
  canSpend(usd: number): boolean { return this.total + usd <= this.cap; }
  add(what: string, usd: number): void { this.items.push({ what, usd: Math.round(usd * 1000) / 1000 }); }
}
