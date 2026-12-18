/**
 * Live objection listener — call audio to PCM signed 16-bit for ElevenLabs Scribe: mono (the client
 * only), or two interleaved channels (channel 0 the client, channel 1 the agent's microphone) when
 * the agent turned his voice on. Scribe transcribes the two channels separately on one socket and
 * labels every transcript with its `channel_index` (verified 2026-12-18).
 *
 * WHY PLAIN JS IN public/
 * `audioWorklet.addModule()` takes a URL and fetches it at runtime; webpack never sees it. A .ts
 * file under lib/ would be compiled into the page bundle and there would be nothing at a URL to
 * fetch, and `import` inside a worklet module is unsupported in Chrome. Same-origin out of public/
 * rather than a blob: URL, so there is nothing to whitelist if a CSP is ever added to this app.
 * The `?v=` cache-buster lives in lib/live-objections/engine.ts (now v=3) — bump it when you edit
 * this file, or the CDN will keep serving the copy already in the browser's HTTP cache.
 *
 * WHY AudioWorklet AND NOT ScriptProcessorNode
 * ScriptProcessorNode runs its callback on the MAIN thread — the same thread that renders
 * PortableText and runs the answer dialog's focus trap. The audio callback would be starved at
 * exactly the moment this feature does its job. AudioWorklet runs on the audio rendering thread at
 * real-time priority, keeps rendering while the tab is hidden (Isaac will be looking at the call
 * tab, not this one), and is not deprecated.
 *
 * WHAT IS DELIBERATELY ABSENT: any resampling, and any downmix. The node is created with an explicit
 * channel count (1, or 2 from a ChannelMerger), so Web Audio has already shaped the input before
 * process() is called. And the sample rate is not converted — whatever rate the AudioContext gives
 * us is declared to ElevenLabs, whose audio_format enum covers every rate Chrome will hand back.
 */
class Pcm16Forwarder extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    // 2048 samples per channel is 128 ms at 16 kHz, inside the "0.1 - 1 second" chunk window
    // ElevenLabs documents. Smaller frames are almost pure WebSocket header; larger ones add latency
    // to a popup that is only useful if it beats the agent's own reaction time.
    this.frameSamples = opts.frameSamples || 2048;
    this.channels = opts.channels === 2 ? 2 : 1;
    this.frame = new Int16Array(this.frameSamples * this.channels);
    this.n = 0;
    this.peaks = [0, 0];
    this.stopped = false;
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === "stop") this.stopped = true;
    };
  }

  process(inputs) {
    if (this.stopped) return false;

    const input = inputs[0] || [];
    // A muted or momentarily-ended track delivers an empty input — display capture goes briefly
    // quiet during Chrome's "share this tab instead" surface switch, and some tabs stop delivering
    // samples while nothing plays. Stay alive AND keep the frame clock running with digital
    // silence: ElevenLabs closes a socket after 15 s without a client message, and the listener's
    // health checks run off these frames.
    const first = input[0];
    const length = first && first.length > 0 ? first.length : 128;

    for (let i = 0; i < length; i += 1) {
      for (let c = 0; c < this.channels; c += 1) {
        const data = input[c];
        const raw = data && data.length > i ? data[i] : 0;
        const sample = raw > 1 ? 1 : raw < -1 ? -1 : raw;
        const magnitude = sample < 0 ? -sample : sample;
        if (magnitude > this.peaks[c]) this.peaks[c] = magnitude;
        this.frame[this.n * this.channels + c] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      }
      this.n += 1;

      if (this.n === this.frameSamples) {
        // A fresh copy every frame: the previous buffer was transferred away and is detached.
        const out = new Int16Array(this.frame);
        const peak = this.peaks[0];
        const peakAgent = this.peaks[1];
        this.n = 0;
        this.peaks = [0, 0];
        this.port.postMessage({ pcm: out.buffer, peak: peak, peakAgent: peakAgent }, [out.buffer]);
      }
    }

    return true;
  }
}

registerProcessor("pcm16-forwarder", Pcm16Forwarder);
