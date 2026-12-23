import { Signal } from '@core/Signal';
import { clamp } from '@math/math';

// Touch browsers may only grant activation at the end of the gesture.
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

export interface PlaySoundOptions {
  group?: string;
  volume?: number;
  loop?: boolean;
  /** Loop region in seconds, e.g. to exclude codec padding. Looped playback starts at `loopStart`. */
  loopStart?: number;
  loopEnd?: number;
  fadeInSec?: number;
  rate?: number;
  /** 0..1 send amount into the optional procedural stereo reverb bus */
  reverbSend?: number;
}

export interface PlayingSound {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  stop: (fadeOutSec?: number) => void;
}

export interface ProceduralReverbOptions {
  decaySec?: number;
  wetGain?: number;
}

/**
 * Lightweight, zero-dependency Web Audio manager (backend-agnostic):
 * - Auto-unlocks AudioContext on first user gesture, or on demand through `unlock()`
 * - Named gain groups (`sfx`, `ambience`, ...) with pop-free ramp fading
 * - Auto-mutes / suspends when the browser tab is hidden
 * - Optional zero-asset procedural stereo ConvolverNode reverb
 */
export class AudioManager {
  readonly onMuteChange = new Signal<[muted: boolean]>();
  readonly onUnlock = new Signal();

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;
  private readonly groups = new Map<string, GainNode>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly rawBuffers = new Map<string, ArrayBuffer>();

  private masterVolume = 1;
  private muted = false;
  private unlocked = false;
  private attached = false;
  private pendingReverb: ProceduralReverbOptions | null = null;

  get isMuted(): boolean {
    return this.muted;
  }

  get isUnlocked(): boolean {
    return this.unlocked;
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Pass `autoUnlock = false` to keep Web Audio off until `unlock()` is called, e.g. from a sound button. */
  attach(autoUnlock = true): void {
    if (this.attached || typeof window === 'undefined') return;
    this.attached = true;
    if (autoUnlock) {
      for (const event of GESTURES)
        window.addEventListener(event, this.handleGesture, { passive: true });
    }
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  /**
   * Fetches an audio file into memory (decoded lazily once AudioContext unlocks).
   */
  async load(id: string, url: string, signal?: AbortSignal): Promise<void> {
    if (this.buffers.has(id) || this.rawBuffers.has(id)) return;
    const res = await fetch(url, { signal });
    if (!res.ok) {
      throw new Error(`[AudioManager] Failed to load audio: ${url} (${res.status})`);
    }
    const raw = await res.arrayBuffer();
    signal?.throwIfAborted();
    const context = this.ctx;
    if (context) {
      const decoded = await context.decodeAudioData(raw);
      signal?.throwIfAborted();
      // The manager may have been disposed while decoding.
      if (this.ctx === context) this.buffers.set(id, decoded);
    } else {
      this.rawBuffers.set(id, raw);
    }
  }

  setMasterVolume(volume: number, fadeSec = 0.05): void {
    this.masterVolume = clamp(volume, 0, 2);
    this.syncMasterGain(fadeSec);
  }

  setMuted(muted: boolean, fadeSec = 0.08): void {
    if (this.muted === muted) return;
    this.muted = muted;
    this.syncMasterGain(fadeSec);
    this.onMuteChange.dispatch(this.muted);
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setGroupVolume(name: string, volume: number, fadeSec = 0.05): void {
    const node = this.ensureGroup(name);
    if (!node || !this.ctx) return;
    const now = this.ctx.currentTime;
    node.gain.cancelScheduledValues(now);
    node.gain.setTargetAtTime(clamp(volume, 0, 2), now, Math.max(0.005, fadeSec * 0.35));
  }

  /**
   * Synthesizes a zero-asset stereo impulse response (early reflections + exponential diffuse tail)
   * into a Web Audio ConvolverNode for natural spatial depth.
   */
  enableProceduralReverb(options: ProceduralReverbOptions = {}): void {
    if (!this.ctx || !this.masterGain) {
      this.pendingReverb = options;
      return;
    }

    const decaySec = Math.max(0.15, options.decaySec ?? 1.15);
    const wetGain = clamp(options.wetGain ?? 0.28, 0, 1);
    const sr = this.ctx.sampleRate;
    const length = Math.floor(sr * decaySec);
    const ir = this.ctx.createBuffer(2, length, sr);

    const earlyTaps = [
      [0.011, 0.42],
      [0.023, 0.31],
      [0.037, 0.22],
      [0.053, 0.16],
    ] as const;

    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      // Early reflection taps slightly decorrelated L/R
      for (let t = 0; t < earlyTaps.length; t++) {
        const [sec, amp] = earlyTaps[t]!;
        const idx = Math.floor((sec + ch * 0.0027) * sr);
        if (idx < length) data[idx] = amp * (t % 2 === 0 ? 1 : -1);
      }
      // Simple 1-pole low-passed diffuse tail
      let lp = 0;
      let seed = (ch + 1) * 0x9e3779b1;
      for (let i = 0; i < length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const white = (seed / 4294967296) * 2 - 1;
        lp = lp * 0.72 + white * 0.28;
        const env = (1 - i / length) ** 2.4;
        data[i]! += lp * env * 0.35;
      }
    }

    this.reverbNode?.disconnect();
    this.reverbGain?.disconnect();

    this.reverbNode = this.ctx.createConvolver();
    this.reverbNode.buffer = ir;
    this.reverbGain = this.ctx.createGain();
    this.reverbGain.gain.value = wetGain;

    this.reverbNode.connect(this.reverbGain);
    this.reverbGain.connect(this.masterGain);
  }

  play(id: string, options: PlaySoundOptions = {}): PlayingSound | null {
    if (!this.ctx || !this.masterGain) return null;
    const buffer = this.buffers.get(id);
    if (!buffer) return null;

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = Boolean(options.loop);
    if (source.loop) {
      source.loopStart = options.loopStart ?? 0;
      source.loopEnd = options.loopEnd ?? buffer.duration;
    }
    source.playbackRate.value = options.rate ?? 1;

    const gain = this.ctx.createGain();
    const volume = clamp(options.volume ?? 1, 0, 2);
    const startTime = this.ctx.currentTime;
    if (options.fadeInSec && options.fadeInSec > 0) {
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(volume, startTime + options.fadeInSec);
    } else {
      gain.gain.value = volume;
    }

    const groupNode = this.ensureGroup(options.group ?? 'sfx') ?? this.masterGain;
    source.connect(gain);
    gain.connect(groupNode);

    if (options.reverbSend && options.reverbSend > 0 && this.reverbNode) {
      const sendGain = this.ctx.createGain();
      sendGain.gain.value = clamp(options.reverbSend, 0, 1);
      gain.connect(sendGain);
      sendGain.connect(this.reverbNode);
    }

    source.start(startTime, source.loopStart);

    const stop = (fadeOutSec = 0): void => {
      if (!this.ctx) return;
      if (fadeOutSec > 0) {
        const now = this.ctx.currentTime;
        // Read before cancelling: dropping a fade-in ramp also changes the current value.
        const current = gain.gain.value;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(current, now);
        gain.gain.linearRampToValueAtTime(0, now + fadeOutSec);
        source.stop(now + fadeOutSec + 0.01);
      } else {
        try {
          source.stop();
        } catch {
          // already stopped
        }
      }
    };

    return { source, gain, stop };
  }

  dispose(): void {
    if (this.attached && typeof window !== 'undefined') {
      this.attached = false;
      for (const event of GESTURES) window.removeEventListener(event, this.handleGesture);
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.buffers.clear();
    this.rawBuffers.clear();
    this.groups.clear();
    this.reverbNode?.disconnect();
    this.reverbGain?.disconnect();
    this.masterGain?.disconnect();
    void this.ctx?.close();
    this.ctx = null;
    this.masterGain = null;
    this.reverbNode = null;
    this.reverbGain = null;
    this.onMuteChange.clear();
    this.onUnlock.clear();
  }

  private ensureContext(): void {
    if (this.ctx || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
    this.masterGain.connect(this.ctx.destination);

    if (this.pendingReverb) {
      const opts = this.pendingReverb;
      this.pendingReverb = null;
      this.enableProceduralReverb(opts);
    }
  }

  /** Gain node of a named group, for sounds synthesised outside the manager. Null until audio is unlocked. */
  ensureGroup(name: string): GainNode | null {
    if (!this.ctx || !this.masterGain) return null;
    let group = this.groups.get(name);
    if (!group) {
      group = this.ctx.createGain();
      group.connect(this.masterGain);
      this.groups.set(name, group);
    }
    return group;
  }

  private syncMasterGain(fadeSec: number): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted || document.hidden ? 0 : this.masterVolume;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, Math.max(0.005, fadeSec * 0.35));
  }

  /**
   * Creates and resumes the AudioContext, then decodes everything fetched so far.
   * Call it synchronously inside a trusted click or key handler; rejects when Web Audio is unavailable.
   */
  async unlock(): Promise<void> {
    this.ensureContext();
    const context = this.ctx;
    if (!context) throw new Error('[AudioManager] Web Audio is unavailable.');
    if (context.state !== 'running') await context.resume();
    if (this.ctx !== context || this.unlocked) return;

    this.unlocked = true;

    for (const [id, raw] of this.rawBuffers) {
      this.rawBuffers.delete(id);
      void context
        .decodeAudioData(raw)
        .then((decoded) => {
          if (this.ctx === context) this.buffers.set(id, decoded);
        })
        .catch(() => {
          // ignore unsupported codec
        });
    }

    this.onUnlock.dispatch();
  }

  private readonly handleGesture = (): void => {
    // Keep listening after the first unlock: resuming after a call or switching
    // apps may require another trusted gesture, even if resume() is still pending.
    if (document.hidden || (this.unlocked && this.ctx?.state === 'running')) return;
    void this.unlock().catch(() => {
      // Listeners stay attached: some platforms need a later, stronger activation.
    });
  };

  private readonly handleVisibilityChange = (): void => {
    if (!this.ctx) return;
    this.syncMasterGain(0.06);
    if (document.hidden && this.ctx.state === 'running') {
      void this.ctx.suspend();
    } else if (!document.hidden && this.unlocked && this.ctx.state !== 'running') {
      // Not only 'suspended': iOS reports 'interrupted' after a call or an alarm.
      void this.ctx.resume().catch(() => {
        // A system interruption may need another user gesture.
      });
    }
  };
}
