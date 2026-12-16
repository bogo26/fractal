import { AudioSignals, silentAudio } from '../controls';

export type AudioSourceKind = 'tab' | 'mic' | 'file';

/**
 * Turns an audio stream into a handful of smooth control signals:
 * bass / mid / high band energy (auto-normalised to ~0..1), overall level,
 * and a beat pulse from spectral-flux onset detection.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: AudioNode | null = null;
  private stream: MediaStream | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private freq = new Uint8Array(0);
  private prevSpectrum = new Float32Array(0);

  // Adaptive normalisation: each band divides by a slowly decaying running peak.
  private peaks = { bass: 0.2, mid: 0.2, high: 0.2, level: 0.2 };
  private smooth = { bass: 0, mid: 0, high: 0, level: 0 };

  // Onset detection state.
  private fluxHistory: number[] = [];
  private lastBeatAt = 0;
  private beatTimes: number[] = [];
  private beat = 0;

  kind: AudioSourceKind | null = null;
  /** Estimated tempo, 0 when unknown. */
  bpm = 0;
  /** Reactivity multiplier from the UI. */
  sensitivity = 1;
  /** 0 = snappy and twitchy, 1 = slow and smooth. */
  private smoothing = 0.5;
  private attack = 25;
  private release = 6;
  private beatDecay = 6;

  setSmoothing(s: number) {
    this.smoothing = Math.min(1, Math.max(0, s));
    const k = this.smoothing;
    this.attack = 40 + (10 - 40) * k;
    this.release = 12 + (2.2 - 12) * k;
    this.beatDecay = 9 + (3.2 - 9) * k;
    if (this.analyser) this.analyser.smoothingTimeConstant = 0.35 + 0.5 * k;
  }
  onEnded: (() => void) | null = null;

  /** Latest byte spectrum (for the debug view). */
  get spectrum() {
    return this.freq;
  }

  get connected() {
    return this.kind !== null;
  }

  private ensureContext() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.35 + 0.5 * this.smoothing;
      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      this.prevSpectrum = new Float32Array(this.analyser.frequencyBinCount);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return { ctx: this.ctx, analyser: this.analyser! };
  }

  /**
   * Capture another tab's audio. Chrome/Edge show a picker; the user must pick a tab
   * and keep "Share tab audio" ticked. The video track is dropped right away.
   */
  async useTab() {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      } as MediaTrackConstraints,
      // Hints supported by Chromium; ignored elsewhere.
      preferCurrentTab: false,
      selfBrowserSurface: 'exclude',
      systemAudio: 'include',
      surfaceSwitching: 'include',
    } as DisplayMediaStreamOptions);
    const audioTracks = stream.getAudioTracks();
    stream.getVideoTracks().forEach((t) => t.stop());
    if (audioTracks.length === 0) {
      throw new Error('No audio in that share. Pick a browser tab and keep "Share tab audio" switched on.');
    }
    this.attachStream(new MediaStream(audioTracks), 'tab');
  }

  async useMic() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.attachStream(stream, 'mic');
  }

  async useFile(file: File) {
    this.disconnect();
    const { ctx, analyser } = this.ensureContext();
    const el = new Audio();
    el.src = URL.createObjectURL(file);
    el.loop = true;
    el.crossOrigin = 'anonymous';
    await el.play();
    const node = ctx.createMediaElementSource(el);
    node.connect(analyser);
    // File audio should be heard, unlike tab/mic capture (which would echo).
    analyser.connect(ctx.destination);
    this.audioEl = el;
    this.source = node;
    this.kind = 'file';
  }

  private attachStream(stream: MediaStream, kind: AudioSourceKind) {
    this.disconnect();
    const { ctx, analyser } = this.ensureContext();
    const node = ctx.createMediaStreamSource(stream);
    node.connect(analyser);
    this.stream = stream;
    this.source = node;
    this.kind = kind;
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (this.stream === stream) {
        this.disconnect();
        this.onEnded?.();
      }
    });
  }

  disconnect() {
    this.source?.disconnect();
    try {
      this.analyser?.disconnect();
    } catch {
      /* not connected */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.audioEl) {
      this.audioEl.pause();
      URL.revokeObjectURL(this.audioEl.src);
    }
    this.source = null;
    this.stream = null;
    this.audioEl = null;
    this.kind = null;
    this.bpm = 0;
    this.beatTimes = [];
  }

  /** Sample the analyser and return the current signals. Call once per frame. */
  update(dt: number, now: number): AudioSignals {
    this.beat *= Math.exp(-dt * this.beatDecay);
    if (!this.analyser || !this.kind) {
      const s = silentAudio();
      s.beat = this.beat;
      return s;
    }
    const a = this.analyser;
    a.getByteFrequencyData(this.freq);
    const binHz = this.ctx!.sampleRate / a.fftSize;
    const band = (lo: number, hi: number) => {
      const i0 = Math.max(1, Math.floor(lo / binHz));
      const i1 = Math.min(this.freq.length - 1, Math.ceil(hi / binHz));
      let sum = 0;
      for (let i = i0; i <= i1; i++) sum += this.freq[i];
      return sum / ((i1 - i0 + 1) * 255);
    };
    const raw = {
      bass: band(25, 160),
      mid: band(160, 2000),
      high: band(2000, 11000),
      level: band(25, 11000),
    };

    const out = silentAudio();
    out.active = raw.level > 0.01;
    for (const key of ['bass', 'mid', 'high', 'level'] as const) {
      // Peak follower: rises instantly, falls over ~8 seconds.
      this.peaks[key] = Math.max(raw[key], this.peaks[key] * Math.exp(-dt / 8), 0.04);
      const norm = Math.min(1, (raw[key] / this.peaks[key]) ** 1.6 * this.sensitivity);
      // Fast attack, slower release.
      const rate = norm > this.smooth[key] ? this.attack : this.release;
      this.smooth[key] += (norm - this.smooth[key]) * (1 - Math.exp(-rate * dt));
      out[key] = this.smooth[key];
    }

    // Spectral flux over the low/mid range, weighted to kicks and snares.
    let flux = 0;
    const maxBin = Math.min(this.freq.length, Math.ceil(4000 / binHz));
    for (let i = 1; i < maxBin; i++) {
      const v = this.freq[i] / 255;
      const d = v - this.prevSpectrum[i];
      if (d > 0) flux += d * (i * binHz < 200 ? 2.5 : 1);
      this.prevSpectrum[i] = v;
    }
    this.fluxHistory.push(flux);
    if (this.fluxHistory.length > 60) this.fluxHistory.shift();
    const mean = this.fluxHistory.reduce((s, x) => s + x, 0) / this.fluxHistory.length;
    const variance = this.fluxHistory.reduce((s, x) => s + (x - mean) ** 2, 0) / this.fluxHistory.length;
    const threshold = mean + 1.4 * Math.sqrt(variance) + 0.15;
    if (flux > threshold && now - this.lastBeatAt > 0.28 && out.active) {
      this.registerBeat(now);
    }
    out.beat = this.beat;
    return out;
  }

  private registerBeat(now: number) {
    this.lastBeatAt = now;
    this.beat = 1;
    this.beatTimes.push(now);
    while (this.beatTimes.length && now - this.beatTimes[0] > 8) this.beatTimes.shift();
    if (this.beatTimes.length > 6) {
      const gaps: number[] = [];
      for (let i = 1; i < this.beatTimes.length; i++) gaps.push(this.beatTimes[i] - this.beatTimes[i - 1]);
      gaps.sort((x, y) => x - y);
      let g = gaps[Math.floor(gaps.length / 2)];
      // Fold into a musical range.
      while (g < 0.4) g *= 2;
      while (g > 1.0) g /= 2;
      this.bpm = Math.round(60 / g);
    }
  }

  /** Manual beat trigger (keyboard tap). */
  tap(now: number) {
    this.registerBeat(now);
  }
}
