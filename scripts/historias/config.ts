/**
 * "Historias IUL": a daily AI-dramatized story video for Isaac's social accounts, made and published by
 * this machine (Windows Task Scheduler → `pnpm historias diario`). Settings and fixed text live here.
 *
 * Private working files (series bible, research, episode index, cast portraits, music, logs) live OUTSIDE
 * the repo, which is public: HISTORIAS_DIR (default: Isaac's "Videos\Redes sociales" folder).
 */
import "dotenv/config";
import { join } from "node:path";
import ffmpegPath from "ffmpeg-static";

export const ROOT = (process.env.HISTORIAS_DIR ?? "C:/Users/isale/Videos/Redes sociales").replace(/\\/g, "/");
export const MOTOR = join(ROOT, "_motor").replace(/\\/g, "/");
export const STATE_FILE = `${MOTOR}/estado.json`;
export const BIBLE_FILE = `${MOTOR}/biblia.md`;
export const RESEARCH_FILE = `${MOTOR}/investigacion.md`;
export const IDEAS_FILE = `${MOTOR}/ideas.json`;
export const CAST_DIR = `${MOTOR}/elenco`;
export const MUSIC_DIR = `${MOTOR}/musica`;
export const BRAND_DIR = `${MOTOR}/marca`;
export const LOG_DIR = `${MOTOR}/registros`;
export const LOCK_FILE = `${MOTOR}/.en-curso.lock`;
export const PAUSE_FILE = `${MOTOR}/PAUSA.txt`;

export const FFMPEG: string = ffmpegPath as unknown as string;
export const CHROME = process.env.HISTORIAS_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

export const CLAUDE_MODEL = "claude-opus-5-5";
export const OMNI_MODEL = "gemini-omni-1.2-flash";
export const IMAGE_MODEL = "gemini-3-pro-image";

/**
 * When each episode goes out (America/New_York), from the 2026-12-13 research: 9 PM ET is evening in every
 * zone of his 21 licensed states (6 PM Pacific); Threads peaks late morning; Google Business is not a feed.
 */
export const POST_TIME = process.env.HISTORIAS_HORA ?? "21:00";
export const EARLY_POST_TIME = process.env.HISTORIAS_HORA_TEMPRANO ?? "12:00";
/** Platforms that go out at EARLY_POST_TIME instead of POST_TIME. */
export const EARLY_PLATFORMS = ["threads", "google_business"] as const;
export const TZ = "America/New_York";
/** Finished, not-yet-published episodes to keep ready. */
export const BUFFER_TARGET = Number(process.env.HISTORIAS_RESERVA ?? 2);
/** Hard stop per episode (generation spend). A run that would pass it stops and holds the episode. */
export const MAX_USD_PER_EPISODE = Number(process.env.HISTORIAS_MAX_USD ?? 30);

/** Output picture. */
export const W = 1080, H = 1920, FPS = 24;

// Gemini Omni prices (verified 2026-12-10): $/second of output.
export const OMNI_USD_PER_SEC = { "720p": 0.07, "1080p": 0.104 } as const;
export const IMAGE_USD = 0.14;

export const PHONE = "(540) 681-3507";
export const IUL_URL = "https://www.isaacplans.com/es/iul";
/** License identifiers come from the local .env only (the repo is public). */
const NPN = process.env.ACA_AGENT_NPN?.trim();
const CA_LICENSE = process.env.HISTORIAS_CA_LICENSE?.trim();
export const AGENT_LINE = ["Isaac Orraiz, agente de seguros de vida con licencia · Isaac Plans Insurance", NPN && `NPN ${NPN}`, CA_LICENSE && `Licencia CA ${CA_LICENSE}`]
  .filter(Boolean).join(" · ") + ". Solo para residentes de los estados donde tengo licencia.";
export const AI_LINE = "Historia dramatizada con personajes creados con IA.";
/** Right after the hook, inside the first ~125 characters of every caption. */
export const AI_EARLY = "(Dramatización con personajes creados con IA; no son clientes reales.)";
/** Spoken at the end of every video (audio only: the picture stays clean). */
export const AI_SPOKEN = "Esta historia es una dramatización con personajes creados con inteligencia artificial.";

/** Voice-over voices (ElevenLabs library voices, picked by blind listening panels; see memory notes). */
export const NARRATORS = {
  narrador: { id: "iDEmt5MnqUotdwCIVplo", model: "eleven_v4", label: "Enrique (hombre, cálido)" },
  narradora: { id: "CaJslL1xziwefCeTNzHv", model: "eleven_v4", label: "Cristina (mujer, cálida)" },
} as const;
export type NarratorKey = keyof typeof NARRATORS;

/** Music beds, generated once with ElevenLabs Music and reused (mood → prompt). */
export const MUSIC_MOODS: Record<string, string> = {
  emotivo: "Slow, intimate emotional underscore: soft felt piano and warm cello, Latin American warmth, no vocals, no percussion, gentle build, film-like, 70 BPM",
  esperanza: "Hopeful warm underscore: fingerpicked nylon-string acoustic guitar and soft piano, Latin feel, no vocals, light and tender, slowly rising, 80 BPM",
  nostalgia: "Nostalgic bittersweet underscore: solo nylon guitar with soft strings pad, Mexican bolero color but very sparse, no vocals, no drums, 66 BPM",
  tension: "Quiet tense underscore: low sustained strings, soft pulsing piano notes, subtle unease, no vocals, no drums, cinematic, 72 BPM",
  familia: "Warm family underscore: soft acoustic guitar, light piano and gentle marimba accents, cozy and tender, no vocals, no drums, 84 BPM",
};
