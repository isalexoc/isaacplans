import type { CallerReadingResult, LiveProfileController } from "./controller";

/**
 * Finds who is on the call by looking at the screen the agent is already sharing for live listening.
 *
 * Every CHECK_MS it grabs one frame of the shared video (the call tab, or the whole screen when he
 * calls from Kixie or WhatsApp) and, only when the screen has changed — a call window appearing is a
 * big change, a ticking call timer is not — sends it to /api/admin/live-profile/caller, which reads
 * the active call and searches the CRM. The answer goes to the profile controller, which decides
 * whether to link by itself, suggest, or offer a new profile (LiveProfileController.onCallerSeen).
 *
 * Frames are never stored: one is encoded, sent, and dropped. Nothing runs unless listening is on.
 */

const CALLER_URL = "/api/admin/live-profile/caller";
const FIRST_CHECK_MS = 2_500;
const CHECK_MS = 15_000;
/** Send a frame even if the screen looks the same, at most this often. */
const FORCE_MS = 90_000;
/** Mean brightness change (0-255) on a 64x36 grayscale thumbnail that counts as "the screen changed". */
const CHANGE_THRESHOLD = 1.5;
const GRAB_TIMEOUT_MS = 3_000;
/** Claude reads images up to about this width without downscaling them itself. */
const MAX_WIDTH = 1568;

type Grabber = { grabFrame(): Promise<ImageBitmap> };

export class CallerWatcher {
  private track: MediaStreamTrack | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private interval: ReturnType<typeof setInterval> | null = null;
  private lastThumb: Uint8ClampedArray | null = null;
  private lastSentAt = 0;
  private inFlight = false;
  private video: HTMLVideoElement | null = null;

  constructor(
    private readonly controller: LiveProfileController,
    private readonly getAuthToken: () => Promise<string | null>
  ) {}

  start(stream: MediaStream): void {
    this.stop();
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    this.track = track;
    this.timers.push(setTimeout(() => void this.check(true), FIRST_CHECK_MS));
    this.interval = setInterval(() => void this.check(false), CHECK_MS);
  }

  stop(): void {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
    this.track = null;
    this.lastThumb = null;
    this.lastSentAt = 0;
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
  }

  /** Look again right away (after «Nuevo cliente», for instance). */
  checkSoon(): void {
    this.lastThumb = null;
    this.timers.push(setTimeout(() => void this.check(true), 500));
  }

  private async grab(track: MediaStreamTrack): Promise<ImageBitmap | null> {
    const Capture = (globalThis as { ImageCapture?: new (t: MediaStreamTrack) => Grabber }).ImageCapture;
    if (Capture) {
      try {
        // grabFrame waits for the NEXT frame, and a perfectly still screen may not send one for a
        // long time — so give up after a few seconds and take the last frame from a video element.
        return await Promise.race([
          new Capture(track).grabFrame(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no new frame")), GRAB_TIMEOUT_MS)),
        ]);
      } catch {
        /* fall through to the video element */
      }
    }
    try {
      if (!this.video) {
        this.video = document.createElement("video");
        this.video.muted = true;
        this.video.playsInline = true;
        this.video.srcObject = new MediaStream([track]);
        await this.video.play();
      }
      if (!this.video.videoWidth) return null;
      return await createImageBitmap(this.video);
    } catch {
      return null;
    }
  }

  private thumbnail(frame: ImageBitmap): Uint8ClampedArray {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 36;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(frame, 0, 0, 64, 36);
    const rgba = ctx.getImageData(0, 0, 64, 36).data;
    const gray = new Uint8ClampedArray(64 * 36);
    for (let i = 0; i < gray.length; i += 1) {
      gray[i] = (rgba[i * 4] * 299 + rgba[i * 4 + 1] * 587 + rgba[i * 4 + 2] * 114) / 1000;
    }
    return gray;
  }

  private changed(thumb: Uint8ClampedArray): boolean {
    if (!this.lastThumb) return true;
    let total = 0;
    for (let i = 0; i < thumb.length; i += 1) total += Math.abs(thumb[i] - this.lastThumb[i]);
    return total / thumb.length > CHANGE_THRESHOLD;
  }

  private async encode(frame: ImageBitmap): Promise<string | null> {
    const scale = Math.min(1, MAX_WIDTH / frame.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(frame.width * scale);
    canvas.height = Math.round(frame.height * scale);
    canvas.getContext("2d")!.drawImage(frame, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.82);
    const comma = url.indexOf(",");
    return comma > 0 ? url.slice(comma + 1) : null;
  }

  async check(force: boolean): Promise<void> {
    const track = this.track;
    if (!track || track.readyState !== "live" || this.inFlight) return;
    this.inFlight = true;
    let frame: ImageBitmap | null = null;
    try {
      frame = await this.grab(track);
      if (!frame || this.track !== track) return;
      const thumb = this.thumbnail(frame);
      const due = Date.now() - this.lastSentAt > FORCE_MS;
      if (!force && !due && !this.changed(thumb)) return;
      const image = await this.encode(frame);
      if (!image) return;
      this.lastThumb = thumb;
      this.lastSentAt = Date.now();

      const jwt = await this.getAuthToken().catch(() => null);
      const res = await fetch(CALLER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
        body: JSON.stringify({ image, mediaType: "image/jpeg" }),
        cache: "no-store",
        signal: AbortSignal.timeout(45_000),
      });
      const body = (await res.json().catch(() => null)) as ({ ok: true } & CallerReadingResult) | { ok: false } | null;
      if (body?.ok && this.track === track) await this.controller.onCallerSeen(body);
    } catch {
      /* the next check tries again */
    } finally {
      frame?.close();
      this.inFlight = false;
    }
  }
}
