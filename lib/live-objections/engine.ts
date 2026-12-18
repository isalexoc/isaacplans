import {
  buildLiveIndex,
  nearestCandidate,
  scoreWindow,
  LiveTranscriptWindow,
  ObjectionFireGate,
} from "@/lib/objections/live-match";
import type { Objection } from "@/lib/objections/types";
import { createLiveStore } from "./store";
import type { LiveSessionReport, LiveStopReason } from "./session-types";

/**
 * The live objection listener, as a plain class: capture the CLIENT's half of a call, stream it to
 * ElevenLabs Scribe v2 Realtime, match what they say against the objection triggers.
 *
 * WHAT IS CAPTURED, AND WHY IT IS ONE STREAM. The shared surface's audio, via getDisplayMedia. Tab
 * audio is what the tab PLAYS — the remote party — so it is the client and nothing else; an Entire
 * Screen share with "system audio" is the same thing for a dialer that plays outside a Chrome tab.
 * Isaac's microphone is NOT captured: every trigger is a thing the CLIENT says, so a mic stream
 * would double the bill, add an echo problem, and on a Bluetooth headset flip the device to the
 * Hands-Free profile and degrade the call itself.
 *
 * WHAT IS STORED: no transcript, anywhere. The matcher's text lives in a 24-token window and dies on
 * stop. Finished sentences are handed to `onClientSpeech` for the live client profile, which sends
 * them to Claude to pull out facts (age, state, health, immigration status…) and saves only those
 * facts, encrypted — never the sentences (Isaac approved this on 2026-12-17; the disclosure line in
 * components/objections/live-listen-control.tsx says so). The server also gets a health report
 * (lib/live-objections/session-types.ts): durations, counts and error codes.
 *
 * WHY IT IS BUILT AROUND "NEVER STOP" (December 2026 audit, after "sometimes it works, sometimes it
 * doesn't" on IUL calls that run up to two hours):
 *   - It used to stop for good at 60 minutes (hard-coded), after 10 minutes of the client being
 *     quiet (they are, while Isaac presents), and after three failed reconnects or ONE failed token
 *     request. Each of those ended the session silently: the dock just disappeared.
 *   - Now the only automatic ends are the share itself ending, a 6-hour ceiling, an hour of total
 *     silence, and configuration that no retry can fix. Everything else reconnects, forever, and
 *     says so on screen while it does.
 *   - Chrome throttles timers in a background tab to about once a minute, and this page IS in the
 *     background while he is on the call tab. So nothing time-critical runs on setTimeout: the
 *     health check (tick) is driven by the audio frames (8 a second, from the real-time audio
 *     thread) and by the vendor's 2-second keepalives. A one-second interval remains only as the
 *     last resort for when both have stopped.
 *   - A WebSocket can sit "OPEN" for minutes after the network under it died. With keepalives on,
 *     the server speaks every ~2 s; 12 s of silence from it means the socket is dead, and it is
 *     replaced instead of streaming into the void.
 *   - Reconnects ask Clerk for a fresh session token first: after an hour in a background tab the
 *     page's session cookie can be stale and the token request would get a 401.
 */

/** Bump the ?v= whenever public/worklets/pcm16-forwarder.worklet.js changes — it is CDN-cached. */
const WORKLET_URL = "/worklets/pcm16-forwarder.worklet.js?v=3";
const WORKLET_NAME = "pcm16-forwarder";
const TOKEN_URL = "/api/admin/live-objections/token";
export const SESSION_REPORT_URL = "/api/admin/live-objections/session";
const PREFERRED_SAMPLE_RATE = 16000;
const FRAME_SAMPLES = 2048;
/** Rates ElevenLabs accepts as audio_format. We never resample; we declare what we got. */
const SUPPORTED_RATES = [8000, 16000, 22050, 24000, 44100, 48000];

/** Peak amplitude that counts as "someone is talking". Low on purpose; it only has to clear
 *  codec comfort noise, and a false "still live" costs a few cents while a false "gone silent"
 *  would disarm him mid-call. */
const SILENCE_PEAK = 0.005;
/** No sound at ALL for this long: the call is over and the session was forgotten. An IUL client
 *  can listen quietly for a long stretch of the presentation, so this is an hour, not minutes. */
const SILENCE_LIMIT_MS = 60 * 60_000;
const DEFAULT_MAX_SESSION_MS = 6 * 60 * 60_000;
/** Vendor keepalive cadence requested on the socket (verified accepted by scribe_v2_realtime). */
const KEEPALIVE_MS = 2_000;
/** An OPEN socket the server has not spoken on for this long is dead. */
const LIVENESS_MS = 12_000;
const CONNECT_TIMEOUT_MS = 15_000;
const TOKEN_TIMEOUT_MS = 10_000;
/**
 * ElevenLabs drops a realtime socket at EXACTLY 60:00 — measured 2026-12-14 with a 130-minute soak
 * test: code 1006, no error message first, undocumented. So a socket is replaced before then,
 * make-before-break: a standby opens, and takes over the moment its session has started, so the
 * hour mark costs no audio and never shows "Reconnecting".
 */
const ROTATE_AFTER_MS = 55 * 60_000;
const ROTATE_RETRY_MS = 30_000;
/** A socket healthy for this long resets the backoff. */
const STABLE_MS = 30_000;
/** Never gives up while armed: the last delay repeats. */
const RECONNECT_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 10_000];
/** Out of credit: retry slowly, so topping up mid-call brings it back on its own. */
const QUOTA_RETRY_MS = 30_000;
/** No frame from the worklet for this long: the audio engine stalled. */
const FRAME_STALL_MS = 2_000;
const HEARTBEAT_MS = 5 * 60_000;
const HEARING_WINDOW_MS = 20_000;
const UI_INTERVAL_MS = 250;
const FALLBACK_TICK_MS = 1_000;

/** starting = picker and audio setup; connecting = armed, first socket not open yet. */
export type ListenStatus =
  | "idle"
  | "starting"
  | "connecting"
  | "listening"
  | "reconnecting"
  | "error";

/** What the listener is hearing, for the "Show what it's hearing" panel. Dies with the session. */
export type ListenDiagnostics = {
  /** Most recent transcript text from the vendor, partial or committed. */
  heard: string;
  /** Committed segments so far — proves audio is not just arriving but being finalised. */
  committed: number;
  /** How close the heard words came to a trigger, whether or not anything fired. */
  nearest: { title: string; coverage: number; trigger: string; missing: string[] } | null;
  /** Objections currently in scope. Zero means nothing can ever match. */
  candidates: number;
  /** Last message the vendor sent that was not a transcript. */
  lastEvent: string | null;
};

/** The at-a-glance health the dock shows while armed. */
export type ListenHealth = {
  /** 0-1 peak of the client's audio over the last quarter second. */
  level: number;
  /** Sound came through the share within the last 20 seconds. */
  hearing: boolean;
  /** Any sound at all since it started. Still false well into a call = the wrong thing shared. */
  heardAnything: boolean;
  /** Plain-words reason while reconnecting; null when connected. */
  problem: string | null;
  /** ElevenLabs said the account is out of credit; it keeps retrying every 30 s. */
  outOfCredit: boolean;
  reconnects: number;
  /** The agent's own microphone (second channel): on, off, or refused by the browser. */
  mic: "on" | "off" | "denied";
};

export interface ListenEnded {
  reason: LiveStopReason;
  /** Technical detail (vendor error, HTTP status), English, for the small print. */
  detail: string | null;
  /** True when it ended after it had been listening, i.e. in the middle of a call. */
  midCall: boolean;
  at: number;
}

export interface LiveListenerCallbacks {
  getMatchContext: () => { objections: Objection[]; lob: string; language: "en" | "es" };
  getAuthToken: () => Promise<string | null>;
  onState: (state: { status: ListenStatus; startedAt: number | null }) => void;
  onSuggestion: (objectionId: string) => void;
  onEnded: (ended: ListenEnded | null) => void;
  /**
   * Each finished sentence the client says (committed transcript), for the live client profile
   * (lib/live-profile/controller.ts). Optional: without it nothing leaves the browser but audio.
   */
  onClientSpeech?: (text: string, at: number) => void;
  /**
   * Each finished sentence the AGENT says, when his microphone is on (channel 1). Only for the live
   * client profile's context — never matched against objections, whose triggers are client phrases.
   */
  onAgentSpeech?: (text: string, at: number) => void;
  /**
   * The share is live: its video shows the agent's screen (the call tab, or the whole screen with
   * Kixie / WhatsApp), which the live client profile reads to find who is on the call. Called once
   * per session; `onShareEnded` when it stops.
   */
  onShareStarted?: (stream: MediaStream) => void;
  onShareEnded?: () => void;
}

interface TokenResponse {
  success: boolean;
  error?: string;
  token?: string;
  wsUrl?: string;
  model?: string;
  maxSessionMinutes?: number;
}

interface SessionStats {
  id: string;
  startedAt: number;
  surface: string | null;
  opens: number;
  drops: number;
  connectedMs: number;
  openSince: number | null;
  deafSince: number | null;
  longestDeafMs: number;
  lastError: string | null;
  lastHeartbeatAt: number;
  heardAudio: boolean;
  listening: boolean;
}

/** Vendor errors no retry can fix: end the session and say why. */
const FATAL_VENDOR_ERRORS = new Set(["unaccepted_terms"]);

export const INITIAL_HEALTH: ListenHealth = {
  level: 0,
  hearing: false,
  heardAnything: false,
  problem: null,
  outOfCredit: false,
  reconnects: 0,
  mic: "off",
};

export const INITIAL_DIAGNOSTICS: ListenDiagnostics = {
  heard: "",
  committed: 0,
  nearest: null,
  candidates: 0,
  lastEvent: null,
};

/** 4 KB per frame, so a single pass. ElevenLabs takes base64 inside JSON, never binary frames. */
function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function randomId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export class LiveListenerEngine {
  readonly health = createLiveStore<ListenHealth>(INITIAL_HEALTH);
  readonly diagnostics = createLiveStore<ListenDiagnostics>(INITIAL_DIAGNOSTICS);

  private status: ListenStatus = "idle";
  private armed = false;
  private stream: MediaStream | null = null;
  /** The agent's microphone, when he chose to include his voice. */
  private micStream: MediaStream | null = null;
  /** 1 = the client only; 2 = client on channel 0, agent on channel 1 (one socket, Scribe multichannel). */
  private channels: 1 | 2 = 1;
  private micState: ListenHealth["mic"] = "off";
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private socket: WebSocket | null = null;
  private sampleRate = PREFERRED_SAMPLE_RATE;
  private maxSessionMs = DEFAULT_MAX_SESSION_MS;

  private connecting = false;
  private reconnectAt: number | null = null;
  private attempt = 0;
  private socketCreatedAt = 0;
  private socketOpenedAt = 0;
  private socketLanguage: "en" | "es" = "en";
  private lastServerMsgAt = 0;
  /** The replacement socket being readied before the vendor's 60-minute cutoff. */
  private standby: WebSocket | null = null;
  private standbyPending = false;
  private standbyCreatedAt = 0;
  private standbyLanguage: "en" | "es" = "en";
  private nextRotateAt = 0;
  /** A field, not the constant, so the test harness can shorten it. */
  private rotateAfterMs = ROTATE_AFTER_MS;
  private fatal: string | null = null;
  private outOfCredit = false;

  private lastFrameAt = 0;
  private lastLoudAt = 0;
  private lastUiAt = 0;
  private uiPeak = 0;
  private problem: string | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;
  private session: SessionStats | null = null;

  private readonly window = new LiveTranscriptWindow();
  private readonly gate = new ObjectionFireGate();

  constructor(private readonly cb: LiveListenerCallbacks) {}

  get isArmed(): boolean {
    return this.armed;
  }

  /**
   * Must be called straight from a click: getDisplayMedia needs the transient user activation and
   * it is the FIRST await here for that reason.
   */
  async arm(options: { captureMic?: boolean } = {}): Promise<void> {
    if (this.armed || this.status === "starting") return;
    this.cb.onEnded(null);

    // http://localhost IS a secure context, so `pnpm dev` works; a LAN IP over http is not, and
    // there navigator.mediaDevices is undefined rather than throwing anything readable.
    if (!window.isSecureContext || typeof navigator.mediaDevices?.getDisplayMedia !== "function") {
      this.failBeforeStart("unsupported", null);
      return;
    }

    this.setStatus("starting", null);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        // Chrome does NOT support audio-only display capture, so we take video at 1 fps and never
        // attach it to anything. Keeping the track alive is deliberate: it holds Chrome's blue
        // "Stop sharing" bar on screen, a kill switch he can find without being told.
        video: { frameRate: { max: 1 }, displaySurface: "browser" },
        // The call audio is already a clean digital signal; Chrome's voice processing would pump
        // the client's volume and chew quiet consonants. All three off, explicitly.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        // Otherwise the presentations tab itself is offered, a valid share with no client audio.
        selfBrowserSurface: "exclude",
        surfaceSwitching: "include",
        // "Also share system audio" on the Entire Screen pane: the path for a dialer that plays
        // the call outside a Chrome tab (a desktop app or an extension's own window).
        systemAudio: "include",
      } as DisplayMediaStreamOptions);
    } catch (err) {
      // Dismissing the picker is a decision, not a fault.
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        this.setStatus("idle", null);
        return;
      }
      this.failBeforeStart("picker_failed", err instanceof Error ? err.message : null);
      return;
    }

    const now = Date.now();
    const video = stream.getVideoTracks()[0];
    const surface =
      ((video?.getSettings?.() ?? {}) as { displaySurface?: string }).displaySurface ?? null;
    this.session = {
      id: randomId(),
      startedAt: now,
      surface,
      opens: 0,
      drops: 0,
      connectedMs: 0,
      openSince: null,
      deafSince: null,
      longestDeafMs: 0,
      lastError: null,
      lastHeartbeatAt: now,
      heardAudio: false,
      listening: false,
    };

    // THE failure everyone hits: a Window share never has audio, and unticking "share tab audio"
    // is just as easy. The share succeeds and there is simply no client audio, forever.
    if (stream.getAudioTracks().length === 0) {
      stream.getTracks().forEach((track) => track.stop());
      this.session.lastError = `no audio track (${surface ?? "unknown"} share)`;
      this.end("no_audio", surface);
      return;
    }

    this.stream = stream;
    this.armed = true;
    this.attempt = 0;
    this.fatal = null;
    this.outOfCredit = false;
    this.problem = null;
    this.lastFrameAt = now;
    this.lastLoudAt = now;
    this.health.set(INITIAL_HEALTH);
    this.diagnostics.set(INITIAL_DIAGNOSTICS);

    // The agent's voice, if he wants it: it lets the client profile read a bare "no" as the answer
    // to his "¿usted fuma?". Asked with the browser's DEFAULT processing on purpose — the dialer in
    // the other tab already holds the microphone that way, so this shares its capture instead of
    // reconfiguring it under a live call. If it fails, listening carries on with the client only.
    this.channels = 1;
    this.micState = "off";
    if (options.captureMic) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (mic.getAudioTracks().length) {
          this.micStream = mic;
          this.channels = 2;
          this.micState = "on";
          mic.getAudioTracks().forEach((track) =>
            track.addEventListener("ended", () => {
              if (this.micStream === mic) {
                this.micState = "off";
                this.pushHealth(Date.now(), true);
              }
            })
          );
        }
      } catch (err) {
        this.micState = "denied";
        if (this.session) this.session.lastError = `microphone: ${err instanceof DOMException ? err.name : "unavailable"}`;
      }
      if (!this.armed) {
        this.micStream?.getTracks().forEach((track) => track.stop());
        this.micStream = null;
        return;
      }
    }

    try {
      let ctx: AudioContext;
      try {
        ctx = new AudioContext({ sampleRate: PREFERRED_SAMPLE_RATE, latencyHint: "interactive" });
      } catch {
        ctx = new AudioContext({ latencyHint: "interactive" });
      }
      this.ctx = ctx;
      const rate = Math.round(ctx.sampleRate);
      if (!SUPPORTED_RATES.includes(rate)) {
        throw new Error(`audio runs at ${rate} Hz, which ElevenLabs does not accept`);
      }
      this.sampleRate = rate;

      await ctx.audioWorklet.addModule(WORKLET_URL);
      if (ctx.state === "suspended") await ctx.resume();
      // A context can be suspended under us (device change, OS audio hiccup). Wake it back up.
      ctx.onstatechange = () => {
        if (!this.armed || this.ctx !== ctx) return;
        if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
        if (ctx.state === "closed") this.end("audio_failed", "audio engine closed");
      };
      if (!this.armed) return;

      const source = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      let input: AudioNode = source;
      if (this.channels === 2 && this.micStream) {
        // A ChannelMerger downmixes each input to mono, then lays them side by side: channel 0 the
        // client (the shared call), channel 1 the agent (his microphone).
        const merger = ctx.createChannelMerger(2);
        source.connect(merger, 0, 0);
        ctx.createMediaStreamSource(this.micStream).connect(merger, 0, 1);
        input = merger;
      }
      const node = new AudioWorkletNode(ctx, WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        // Mono: Web Audio downmixes the stereo capture before process(). Two channels: kept apart.
        channelCount: this.channels,
        channelCountMode: "explicit",
        channelInterpretation: this.channels === 2 ? "discrete" : "speakers",
        processorOptions: { frameSamples: FRAME_SAMPLES, channels: this.channels },
      });
      this.node = node;
      node.port.onmessage = (event: MessageEvent<{ pcm: ArrayBuffer; peak: number }>) =>
        this.onFrame(event.data.pcm, event.data.peak);
      input.connect(node);
      // Routed to the speakers through a gain of ZERO: silent (no echo of the client into the
      // room), but it makes the node part of a graph Chrome always renders, so the frame clock
      // that drives every health check keeps running in a background tab.
      const sink = ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink);
      sink.connect(ctx.destination);
      this.sink = sink;
    } catch (err) {
      this.end("audio_failed", err instanceof Error ? err.message : "could not start audio");
      return;
    }

    // He hit "Stop sharing", closed the call tab, or navigated it away.
    stream.getTracks().forEach((track) => {
      track.addEventListener("ended", () => {
        if (this.stream === stream) this.end("share_ended", null);
      });
    });

    this.fallbackTimer = setInterval(() => this.tick(Date.now()), FALLBACK_TICK_MS);
    this.session.listening = true;
    this.setStatus("connecting", now);
    this.report("start");
    void this.openSocket();
    this.cb.onShareStarted?.(stream);
  }

  /** Ends the session. `user` is his own Stop button; anything else is shown as a notice. */
  stop(reason: LiveStopReason = "user"): void {
    if (!this.armed && !this.session) {
      if (reason === "user") this.cb.onEnded(null);
      return;
    }
    this.end(reason, null);
  }

  dispose(): void {
    this.stop("unmount");
  }

  // ─── internals ────────────────────────────────────────────────────────────

  private setStatus(status: ListenStatus, startedAt: number | null): void {
    this.status = status;
    this.cb.onState({ status, startedAt });
  }

  private failBeforeStart(reason: LiveStopReason, detail: string | null): void {
    this.setStatus("error", null);
    this.cb.onEnded({ reason, detail, midCall: false, at: Date.now() });
  }

  private end(reason: LiveStopReason, detail: string | null): void {
    const session = this.session;
    const midCall = Boolean(session?.listening);
    if (session && detail && !session.lastError) session.lastError = detail;
    // Report BEFORE resetting the gate: the report carries how many cards fired.
    if (session) this.report("end", reason, reason === "page_closed");

    this.armed = false;
    this.connecting = false;
    this.reconnectAt = null;
    if (this.fallbackTimer) clearInterval(this.fallbackTimer);
    this.fallbackTimer = null;

    const socket = this.socket;
    this.socket = null;
    if (socket) this.closeSocket(socket, true);
    this.dropStandby();

    const node = this.node;
    this.node = null;
    if (node) {
      try {
        node.port.postMessage({ type: "stop" });
      } catch {
        /* port already closed */
      }
      node.port.onmessage = null;
      node.disconnect();
    }
    this.sink?.disconnect();
    this.sink = null;

    // Stopping every track is what removes Chrome's blue "Stop sharing" bar.
    this.stream?.getTracks().forEach((track) => track.stop());
    this.micStream?.getTracks().forEach((track) => track.stop());
    this.micStream = null;
    this.channels = 1;
    this.micState = "off";
    this.stream = null;

    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) {
      ctx.onstatechange = null;
      void ctx.close().catch(() => undefined);
    }

    if (this.session?.listening) this.cb.onShareEnded?.();
    this.session = null;
    this.window.reset();
    this.gate.reset();
    this.health.set(INITIAL_HEALTH);

    const quiet = reason === "user" || reason === "unmount" || reason === "page_closed";
    this.setStatus(quiet ? "idle" : "error", null);
    this.cb.onEnded(quiet ? null : { reason, detail, midCall, at: Date.now() });
  }

  private closeSocket(socket: WebSocket, flush: boolean): void {
    socket.onopen = null;
    socket.onclose = null;
    socket.onerror = null;
    socket.onmessage = null;
    if (flush && socket.readyState === WebSocket.OPEN) {
      // An empty chunk with commit:true settles whatever is buffered.
      try {
        socket.send(
          JSON.stringify({
            message_type: "input_audio_chunk",
            audio_base_64: "",
            commit: true,
            sample_rate: this.sampleRate,
          })
        );
      } catch {
        /* already closing */
      }
    }
    try {
      socket.close();
    } catch {
      /* already closed */
    }
  }

  private markOpen(now: number): void {
    const s = this.session;
    if (!s) return;
    if (s.deafSince !== null) {
      s.longestDeafMs = Math.max(s.longestDeafMs, now - s.deafSince);
      s.deafSince = null;
    }
    s.openSince = now;
    s.opens += 1;
  }

  private markClosed(now: number, why: string, countDrop: boolean): void {
    const s = this.session;
    if (!s) return;
    if (s.openSince !== null) {
      s.connectedMs += now - s.openSince;
      s.openSince = null;
    }
    if (s.deafSince === null) s.deafSince = now;
    if (countDrop) {
      s.drops += 1;
      s.lastError = why;
    }
  }

  private nextDelay(): number {
    if (this.outOfCredit) return QUOTA_RETRY_MS;
    const delay = RECONNECT_DELAYS_MS[Math.min(this.attempt, RECONNECT_DELAYS_MS.length - 1)];
    this.attempt += 1;
    return delay;
  }

  private scheduleReconnect(delay: number, why: string): void {
    if (!this.armed) return;
    this.reconnectAt = Date.now() + delay;
    // The audio frames normally run the reconnect (tick). This one-shot timer is the backstop for
    // when they have stalled: set from an event handler rather than from another timer, it is not
    // in a timer chain, so Chrome's intensive background throttling (one wake-up a minute) does not
    // apply to it — unlike the fallback interval.
    setTimeout(() => this.tick(Date.now()), delay + 50);
    this.problem = why;
    if (this.status !== "reconnecting") this.setStatus("reconnecting", this.session?.startedAt ?? null);
    this.pushHealth(Date.now(), true);
  }

  /** Replaces the current socket. `countDrop` false for a deliberate swap (language change). */
  private dropSocket(why: string, countDrop: boolean, immediate: boolean): void {
    const socket = this.socket;
    this.socket = null;
    if (socket) this.closeSocket(socket, false);
    this.dropStandby();
    this.markClosed(Date.now(), why, countDrop);
    this.scheduleReconnect(immediate ? 0 : this.nextDelay(), why);
  }

  /**
   * Mints a token and opens a socket, without making it the live one. Shared by the normal
   * (re)connect and by the standby that replaces a socket before the vendor's 60-minute cutoff.
   */
  private async connectNew(): Promise<
    { socket: WebSocket; language: "en" | "es" } | { message: string; fatal: boolean }
  > {
    let body: TokenResponse | null = null;
    let httpStatus = 0;
    try {
      const jwt = await this.cb.getAuthToken().catch(() => null);
      const res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: jwt ? { Authorization: `Bearer ${jwt}` } : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      });
      httpStatus = res.status;
      body = (await res.json().catch(() => null)) as TokenResponse | null;
    } catch {
      body = null;
    }

    if (!body?.success || !body.token || !body.wsUrl || !body.model) {
      const message = body?.error ?? (httpStatus ? `token request failed (HTTP ${httpStatus})` : "no network");
      // Switched off or not configured on the server: retrying cannot fix that.
      const fatal = httpStatus === 500 || (httpStatus === 403 && /switched off/i.test(message));
      return { message, fatal };
    }
    if (body.maxSessionMinutes && body.maxSessionMinutes > 0) {
      this.maxSessionMs = body.maxSessionMinutes * 60_000;
    }

    const language = this.cb.getMatchContext().language;
    const params = new URLSearchParams({
      model_id: body.model,
      token: body.token,
      audio_format: `pcm_${this.sampleRate}`,
      // Server-side VAD: an objection lands as one committed transcript when the client pauses.
      commit_strategy: "vad",
      vad_silence_threshold_secs: "0.8",
      language_code: language,
      // The server then speaks at least every 2 s while we stream, which is how a dead socket
      // is told apart from a quiet client.
      keepalive_interval_ms: String(KEEPALIVE_MS),
      // With the agent's microphone: two channels transcribed separately on this one socket, each
      // transcript labeled with its channel_index (billed per channel).
      ...(this.channels === 2 ? { num_channels: "2", use_multi_channel: "true" } : {}),
    });

    try {
      return { socket: new WebSocket(`${body.wsUrl}?${params.toString()}`), language };
    } catch (err) {
      return { message: err instanceof Error ? err.message : "socket error", fatal: false };
    }
  }

  private async openSocket(): Promise<void> {
    // A standby on its way in IS the next connection; do not open a second one beside it.
    if (!this.armed || this.connecting || this.socket || this.standby || this.standbyPending) return;
    this.connecting = true;
    this.reconnectAt = null;

    const result = await this.connectNew();
    this.connecting = false;

    if ("socket" in result) {
      if (!this.armed || this.socket) {
        this.closeSocket(result.socket, false);
        return;
      }
      this.usePrimary(result.socket, result.language, false);
      return;
    }
    if (!this.armed || this.socket) return;
    if (result.fatal) {
      this.end("config", result.message);
      return;
    }
    if (this.session) this.session.lastError = result.message;
    this.scheduleReconnect(this.nextDelay(), result.message);
  }

  /** Makes `socket` the one audio is streamed to. `alreadyOpen` for a promoted standby. */
  private usePrimary(socket: WebSocket, language: "en" | "es", alreadyOpen: boolean): void {
    this.socket = socket;
    this.socketLanguage = language;
    this.socketCreatedAt = Date.now();
    this.socketOpenedAt = alreadyOpen ? Date.now() : 0;
    this.fatal = null;
    if (alreadyOpen) this.lastServerMsgAt = Date.now();

    socket.onopen = () => {
      if (this.socket !== socket) return;
      const now = Date.now();
      this.socketOpenedAt = now;
      this.lastServerMsgAt = now;
      this.markOpen(now);
      this.problem = null;
      this.setStatus("listening", this.session?.startedAt ?? null);
      this.pushHealth(now, true);
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      const now = Date.now();
      this.lastServerMsgAt = now;
      if (typeof event.data === "string") this.onServerMessage(event.data, now);
      this.tick(now);
    };

    socket.onclose = (event) => {
      if (!this.armed || this.socket !== socket) return;
      this.socket = null;
      const why = this.fatal ?? `connection closed (${event.code}${event.reason ? `: ${event.reason}` : ""})`;
      // The vendor cut it before the planned swap finished: if the standby is ready, it takes over
      // with no gap and no reconnect.
      if (!this.fatal && this.standby && this.standby.readyState === WebSocket.OPEN) {
        this.promoteStandby();
        return;
      }
      this.markClosed(Date.now(), why, true);
      if (this.fatal) {
        this.end("config", this.fatal);
        return;
      }
      this.scheduleReconnect(this.nextDelay(), why);
    };

    // onclose always follows onerror; the decision is made there.
    socket.onerror = () => undefined;
  }

  /** Opens the replacement socket ahead of the vendor's 60-minute cutoff. */
  private async openStandby(): Promise<void> {
    if (!this.armed || this.standby || this.standbyPending || this.connecting) return;
    this.standbyPending = true;
    const result = await this.connectNew();
    this.standbyPending = false;

    if (!("socket" in result)) {
      // The live socket is still fine; try again shortly, well before the cutoff.
      this.nextRotateAt = Date.now() + ROTATE_RETRY_MS;
      if (this.session) this.session.lastError = `standby: ${result.message}`;
      if (!this.socket && this.armed) this.scheduleReconnect(0, result.message);
      return;
    }
    const socket = result.socket;
    if (!this.armed) {
      this.closeSocket(socket, false);
      return;
    }
    if (!this.socket) {
      // The live one died while this was connecting: it simply becomes the live one.
      this.usePrimary(socket, result.language, false);
      return;
    }

    this.standby = socket;
    this.standbyLanguage = result.language;
    this.standbyCreatedAt = Date.now();
    socket.onmessage = (event) => {
      if (this.standby !== socket || typeof event.data !== "string") return;
      let data: { message_type?: string; error?: string };
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      // Swap only once the vendor confirms the session — an open handshake can still be followed
      // by quota_exceeded, and the live socket must not be closed for a replacement that fails.
      if (data.message_type === "session_started") this.promoteStandby();
      else if (data.error && this.session) {
        this.session.lastError = `standby ${data.message_type}: ${data.error}`.slice(0, 300);
      }
    };
    socket.onclose = () => {
      if (this.standby !== socket) return;
      this.standby = null;
      this.nextRotateAt = Date.now() + ROTATE_RETRY_MS;
      if (!this.socket && this.armed) this.scheduleReconnect(0, "replacement connection failed");
    };
    socket.onerror = () => undefined;
  }

  /** The standby takes over: the old socket flushes what it buffered and closes. No audio is lost. */
  private promoteStandby(): void {
    const next = this.standby;
    if (!next || !this.armed) return;
    this.standby = null;
    const old = this.socket;
    this.socket = null;
    // commit:true settles whatever the old socket was still holding, so a sentence that straddles
    // the swap is not dropped.
    if (old) this.closeSocket(old, true);
    this.usePrimary(next, this.standbyLanguage, true);
    this.outOfCredit = false;
    this.problem = null;
    if (this.status !== "listening") this.setStatus("listening", this.session?.startedAt ?? null);
    if (this.session) {
      const now = Date.now();
      // A planned swap is not a reconnect. Only if the live socket had already been lost does
      // the deaf stretch end here.
      if (this.session.openSince === null) this.markOpen(now);
    }
  }

  private dropStandby(): void {
    const socket = this.standby;
    this.standby = null;
    if (socket) this.closeSocket(socket, false);
  }

  private onServerMessage(raw: string, now: number): void {
    let data: { message_type?: string; text?: string; error?: string; warning?: string; channel_index?: number };
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    switch (data.message_type) {
      case "session_started":
        this.outOfCredit = false;
        this.diagnostics.set((d) => ({ ...d, lastEvent: "connected" }));
        return;
      case "partial_transcript":
      case "committed_transcript":
        // Channel 1 is the agent: finished sentences go to the client profile as context, and
        // nothing he says is ever matched against the objections.
        if (data.channel_index === 1) {
          if (data.message_type === "committed_transcript" && data.text) this.cb.onAgentSpeech?.(data.text, now);
          return;
        }
        if (data.message_type === "partial_transcript") {
          // Keepalives arrive as partials with no text.
          if (data.text) this.onTranscript(data.text, false, now);
          return;
        }
        if (data.text) this.onTranscript(data.text, true, now);
        return;
      case "warning":
      case "scribe_warning":
        console.warn("[live-objections]", data.warning ?? data.message_type);
        return;
      default:
        // Every failure arrives as a message carrying `error`, and the server closes the socket
        // right after. onclose then reconnects — unless the error is one no retry can fix.
        // Unknown message types without an error are new vendor features: ignore them.
        if (!data.error) return;
        console.error("[live-objections]", data.message_type, data.error);
        this.diagnostics.set((d) => ({
          ...d,
          lastEvent: `${data.message_type ?? "error"}: ${data.error ?? ""}`,
        }));
        if (this.session) this.session.lastError = `${data.message_type}: ${data.error ?? ""}`.slice(0, 300);
        if (data.message_type === "quota_exceeded") {
          this.outOfCredit = true;
        } else if (data.message_type && FATAL_VENDOR_ERRORS.has(data.message_type)) {
          this.fatal = `${data.message_type}: ${data.error ?? ""}`;
        }
    }
  }

  private onTranscript(text: string, isFinal: boolean, now: number): void {
    const win = this.window;
    win.touch(now);
    if (isFinal) win.commit(text);
    else win.setPartial(text);

    const { objections, lob, language } = this.cb.getMatchContext();
    const snapshot = win.snapshot();
    const index = buildLiveIndex(objections, lob, language);
    const candidate = scoreWindow(index, snapshot.tokens);
    const near = nearestCandidate(index, snapshot.tokens);

    this.diagnostics.set((d) => ({
      ...d,
      heard: text,
      committed: snapshot.committedCount,
      candidates: index.triggers.length,
      nearest: near
        ? {
            title:
              objections.find((o) => o._id === near.objectionId)?.[
                language === "en" ? "titleEn" : "titleEs"
              ] ?? near.objectionId,
            coverage: near.coverage,
            trigger: near.trigger,
            missing: near.missing,
          }
        : null,
    }));

    const fired = this.gate.accept(candidate, snapshot.committedCount, now);
    if (fired) this.cb.onSuggestion(fired.objectionId);
    if (isFinal) this.cb.onClientSpeech?.(text, now);
  }

  private onFrame(pcm: ArrayBuffer, peak: number): void {
    const now = Date.now();
    this.lastFrameAt = now;
    if (peak >= SILENCE_PEAK) {
      this.lastLoudAt = now;
      if (this.session) this.session.heardAudio = true;
    }
    if (peak > this.uiPeak) this.uiPeak = peak;

    const socket = this.socket;
    // Dropped, never queued: a backlog replayed after a blip arrives as stale transcript and fires
    // a card for something said thirty seconds ago — worse than a gap, because he would act on it.
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(
          JSON.stringify({
            message_type: "input_audio_chunk",
            audio_base_64: toBase64(pcm),
            commit: false,
            sample_rate: this.sampleRate,
          })
        );
      } catch {
        /* the liveness check will replace it */
      }
    }
    this.tick(now);
  }

  /** Every health rule, run from the audio clock (see the file comment for why not timers). */
  private tick(now: number): void {
    if (!this.armed) return;
    const s = this.session;

    if (s && now - s.startedAt > this.maxSessionMs) {
      this.end("session_cap", `ran ${Math.round(this.maxSessionMs / 60_000)} minutes`);
      return;
    }
    if (now - this.lastLoudAt > SILENCE_LIMIT_MS) {
      this.end("silence", "no sound for 60 minutes");
      return;
    }

    const socket = this.socket;
    if (socket) {
      if (socket.readyState === WebSocket.OPEN) {
        if (now - this.lastServerMsgAt > LIVENESS_MS) {
          this.dropSocket("no reply from ElevenLabs for 12 s", true, false);
        } else if (this.socketLanguage !== this.cb.getMatchContext().language) {
          // He switched the script language mid-call: reconnect transcribing the new language.
          this.dropSocket("language changed", false, true);
        } else {
          if (this.socketOpenedAt && now - this.socketOpenedAt > STABLE_MS) this.attempt = 0;
          if (
            this.socketOpenedAt &&
            now - this.socketOpenedAt > this.rotateAfterMs &&
            now >= this.nextRotateAt &&
            !this.standby &&
            !this.standbyPending
          ) {
            void this.openStandby();
          }
        }
      } else if (
        socket.readyState === WebSocket.CONNECTING &&
        now - this.socketCreatedAt > CONNECT_TIMEOUT_MS
      ) {
        this.dropSocket("could not connect within 15 s", true, false);
      } else if (socket.readyState === WebSocket.CLOSED) {
        this.dropSocket("connection closed", true, false);
      }
    } else if (!this.connecting && this.reconnectAt !== null && now >= this.reconnectAt) {
      void this.openSocket();
    }

    if (this.standby && now - this.standbyCreatedAt > CONNECT_TIMEOUT_MS) {
      this.dropStandby();
      this.nextRotateAt = now + ROTATE_RETRY_MS;
    }

    // The worklet stopped producing frames: wake the audio engine, and hold the socket open with
    // silence from here so the vendor's 15-second idle rule does not close it meanwhile.
    if (now - this.lastFrameAt > FRAME_STALL_MS && this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => undefined);
      const open = this.socket;
      if (open && open.readyState === WebSocket.OPEN) {
        try {
          open.send(
            JSON.stringify({
              message_type: "input_audio_chunk",
              audio_base_64: toBase64(new Int16Array(FRAME_SAMPLES * this.channels).buffer),
              commit: false,
              sample_rate: this.sampleRate,
            })
          );
        } catch {
          /* replaced by the liveness check */
        }
      }
    }

    if (s && now - s.lastHeartbeatAt > HEARTBEAT_MS) {
      s.lastHeartbeatAt = now;
      this.report("heartbeat");
    }

    this.pushHealth(now, false);
  }

  private pushHealth(now: number, force: boolean): void {
    if (!force && now - this.lastUiAt < UI_INTERVAL_MS) return;
    this.lastUiAt = now;
    const level = this.uiPeak;
    this.uiPeak = 0;
    const s = this.session;
    this.health.set({
      level,
      hearing: now - this.lastLoudAt < HEARING_WINDOW_MS && Boolean(s?.heardAudio),
      heardAnything: Boolean(s?.heardAudio),
      problem: this.status === "reconnecting" ? this.problem : null,
      outOfCredit: this.outOfCredit,
      reconnects: s ? Math.max(0, s.opens - 1) : 0,
      mic: this.micState,
    });
  }

  /**
   * Health report to the server. Fire-and-forget: reporting never interferes with listening.
   * On page close there is no time for an async Clerk token, so it goes as a beacon with the
   * session cookie and may be lost — the dashboard then shows the session as "no end report".
   */
  private report(event: LiveSessionReport["event"], endReason: LiveStopReason | null = null, beacon = false): void {
    const s = this.session;
    if (!s) return;
    const now = Date.now();
    const { lob, language } = this.cb.getMatchContext();
    const body: LiveSessionReport = {
      id: s.id,
      event,
      lob,
      language,
      surface: s.surface,
      listenedMs: now - s.startedAt,
      connectedMs: s.connectedMs + (s.openSince !== null ? now - s.openSince : 0),
      longestDeafMs: Math.max(s.longestDeafMs, s.deafSince !== null && s.opens > 0 ? now - s.deafSince : 0),
      reconnects: Math.max(0, s.opens - 1),
      drops: s.drops,
      objectionsFired: this.gate.firedCount,
      heardAudio: s.heardAudio,
      lastError: s.lastError,
      endReason,
    };
    const json = JSON.stringify(body);

    if (beacon) {
      try {
        navigator.sendBeacon?.(SESSION_REPORT_URL, new Blob([json], { type: "application/json" }));
      } catch {
        /* best effort */
      }
      return;
    }
    void (async () => {
      try {
        const jwt = await this.cb.getAuthToken().catch(() => null);
        await fetch(SESSION_REPORT_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
          },
          body: json,
          keepalive: true,
          cache: "no-store",
        });
      } catch {
        /* never interferes with listening */
      }
    })();
  }
}
