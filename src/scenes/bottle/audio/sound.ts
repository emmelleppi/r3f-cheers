import type { AudioManager } from '@audio/AudioManager';
import type { Closure } from '@profile';

/** Partials of a thick bottle half full of liquid: frequency, level, decay in seconds. */
const GLASS = [
  [1850, 1, 0.2],
  [2960, 0.7, 0.16],
  [4380, 0.5, 0.11],
  [6150, 0.32, 0.08],
  [8700, 0.18, 0.05],
] as const;
const METAL = [
  [3900, 0.7, 0.07],
  [6400, 0.8, 0.05],
  [9200, 0.5, 0.035],
] as const;
const PLASTIC = [
  [440, 0.65, 0.047],
  [870, 0.36, 0.034],
  [1520, 0.16, 0.022],
] as const;

const random = (low: number, high: number) => low + Math.random() * (high - low);

/** Every sound is synthesised from the simulation, there are no recordings. */
export class SoundEngine {
  private readonly output: GainNode;
  private readonly liquid: GainNode;
  private readonly noise: AudioBuffer;
  private readonly wash: { filter: BiquadFilterNode; gain: GainNode };
  private readonly splash: { filter: BiquadFilterNode; gain: GainNode };
  private readonly hiss: GainNode;
  private readonly loops: AudioBufferSourceNode[] = [];
  private lastKnock = -1;

  constructor(
    readonly context: BaseAudioContext,
    destination: AudioNode = context.destination
  ) {
    const limiter = new DynamicsCompressorNode(context, {
      threshold: -12,
      ratio: 8,
      attack: 0.002,
      release: 0.15,
    });
    this.output = new GainNode(context, { gain: 0.8 });
    this.output.connect(limiter).connect(destination);
    this.liquid = new GainNode(context, { gain: 0.1 });
    this.liquid.connect(this.output);
    this.noise = this.createNoise(3);
    this.wash = this.band(420, 1.6);
    this.splash = this.band(1500, 1.2);
    this.hiss = this.loop(
      this.createCrackle(4),
      new BiquadFilterNode(context, { type: 'highpass', frequency: 3800 })
    );
  }

  private createNoise(seconds: number): AudioBuffer {
    const { sampleRate } = this.context;
    const buffer = this.context.createBuffer(1, sampleRate * seconds, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /** Thousands of tiny bubbles popping, on top of a soft hiss. */
  private createCrackle(seconds: number): AudioBuffer {
    const buffer = this.createNoise(seconds);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i]! *= 0.07;
    const { sampleRate } = this.context;
    for (let k = 0; k < seconds * 420; k++) {
      const start = Math.floor(Math.random() * data.length);
      const level = Math.random() ** 4 * 0.9 + 0.05;
      const step = (random(4500, 11000) * Math.PI * 2) / sampleRate;
      const length = Math.floor(sampleRate * 0.004);
      for (let i = 0; i < length; i++) {
        data[(start + i) % data.length]! += Math.sin(i * step) * level * Math.exp((-6 * i) / length);
      }
    }
    return buffer;
  }

  private loop(buffer: AudioBuffer, filter: BiquadFilterNode, destination = this.output): GainNode {
    const source = new AudioBufferSourceNode(this.context, { buffer, loop: true });
    const gain = new GainNode(this.context, { gain: 0 });
    source.connect(filter).connect(gain).connect(destination);
    source.start(0, Math.random() * buffer.duration);
    this.loops.push(source);
    return gain;
  }

  private band(frequency: number, Q: number) {
    const filter = new BiquadFilterNode(this.context, { type: 'bandpass', frequency, Q });
    return { filter, gain: this.loop(this.noise, filter, this.liquid) };
  }

  dispose(): void {
    for (const source of this.loops) source.stop();
    this.liquid.disconnect();
    this.output.disconnect();
  }

  /** Follows the liquid, `slosh` and `fizz` are 0..1. Call once per frame. */
  update(slosh: number, fizz: number, delta: number): void {
    const now = this.context.currentTime;
    this.wash.gain.gain.setTargetAtTime(slosh ** 1.6 * 0.2, now, 0.05);
    this.wash.filter.frequency.setTargetAtTime(300 + slosh * 420, now, 0.06);
    this.splash.gain.gain.setTargetAtTime(slosh ** 2.6 * 0.045, now, 0.04);
    this.splash.filter.frequency.setTargetAtTime(1000 + slosh * 1300, now, 0.06);
    this.hiss.gain.setTargetAtTime(fizz * 0.025, now, 0.12);
    // The gurgle of water comes from air pockets closing: short notes that rise in pitch.
    const expected = slosh ** 1.3 * 70 * delta;
    for (let left = expected; left > 0; left--) if (Math.random() < left) this.gurgle(slosh);
  }

  private gurgle(strength: number): void {
    const start = this.context.currentTime + Math.random() * 0.03;
    const frequency = 320 * 2 ** random(0, 2.2);
    const length = random(0.04, 0.12) * Math.sqrt(500 / frequency) + 0.02;
    const note = new OscillatorNode(this.context, { frequency });
    note.frequency.setValueAtTime(frequency, start);
    note.frequency.exponentialRampToValueAtTime(frequency * random(1.2, 1.9), start + length);
    this.pluck(
      note,
      (0.03 + Math.random() ** 2 * 0.24) * strength ** 0.7,
      start,
      length,
      0.004,
      this.liquid
    );
  }

  private pluck(
    source: OscillatorNode,
    level: number,
    start: number,
    length: number,
    attack = 0.0008,
    destination = this.output
  ): void {
    const gain = new GainNode(this.context, { gain: 0 });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + attack);
    gain.gain.exponentialRampToValueAtTime(1e-4, start + attack + length);
    source.connect(gain).connect(destination);
    source.start(start);
    source.stop(start + attack + length + 0.02);
  }

  /** The wall or the cap hitting something at `speed` cm/s. */
  knock(speed: number, onCap: boolean, closure: Closure): void {
    const now = this.context.currentTime;
    if (now - this.lastKnock < 0.035) return;
    this.lastKnock = now;
    const cork = onCap && closure === 'cork';
    const plastic = closure === 'screw';
    const level = Math.min(1, speed / 130) ** 1.3 * (cork ? 0.56 : 1);
    const pitch = random(0.97, 1.03);
    const partials = plastic ? PLASTIC : cork ? [] : onCap ? METAL : GLASS;
    for (const [frequency, share, decay] of partials) {
      const note = new OscillatorNode(this.context, {
        frequency: frequency * pitch * random(0.99, 1.01),
      });
      // Harder knocks excite more of the high partials.
      const bright = Math.min(1, level * 1.5 + 1500 / frequency);
      this.pluck(note, level * share * bright * 0.34, now, decay * (0.7 + level * 2));
    }
    const thump = new OscillatorNode(this.context, { frequency: 190 });
    thump.frequency.setValueAtTime(190, now);
    thump.frequency.exponentialRampToValueAtTime(75, now + 0.07);
    this.pluck(thump, level * (onCap ? 0.25 : 0.6), now, 0.1, 0.002);

    const click = new AudioBufferSourceNode(this.context, { buffer: this.noise });
    const gain = new GainNode(this.context, { gain: level * 0.35 });
    gain.gain.setValueAtTime(level * 0.35, now);
    gain.gain.exponentialRampToValueAtTime(1e-4, now + 0.02);
    click
      .connect(
        new BiquadFilterNode(this.context, {
          type: 'bandpass',
          frequency: cork ? 700 : plastic ? 1500 : 3200,
          Q: 0.7,
        })
      )
      .connect(gain)
      .connect(this.output);
    click.start(now, Math.random(), 0.03);
  }
}

const STORAGE_KEY = 'liquid-bottle:muted';

/** The sounds of the bottle on the engine's audio, which starts with the first tap. */
export class Sound {
  private engine: SoundEngine | null = null;
  private playback = false;

  constructor(private readonly audio: AudioManager) {
    audio.setMuted(localStorage.getItem(STORAGE_KEY) === '1');
    audio.onUnlock.add(this.start);
  }

  get muted(): boolean {
    return this.audio.isMuted;
  }

  setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
    this.setPlayback(!muted);
    if (!muted) {
      // Resume within the button's click, then let the user hear a light tap
      // even when the bottle is completely still.
      void this.audio.unlock().then(
        () => this.knock(40, false, 'crown'),
        () => {
          /* The next gesture can retry. */
        }
      );
    }
    localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
  }

  /** Request media audio on iOS only when the user explicitly turns Sound on.
   * Ordinary bottle gestures keep the default silent-switch behaviour. */
  private setPlayback(on: boolean): void {
    if (this.playback === on) return;
    try {
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (!session) return;
      if (on && session.type === 'auto') {
        session.type = 'playback';
        this.playback = true;
      } else if (!on) {
        if (session.type === 'playback') session.type = 'auto';
        this.playback = false;
      }
    } catch {
      // Some embedded browsers expose the API but disallow changing the session.
    }
  }

  update(slosh: number, fizz: number, delta: number): void {
    if (!this.muted && this.engine?.context.state === 'running') this.engine.update(slosh, fizz, delta);
  }

  knock(speed: number, onCap: boolean, closure: Closure): void {
    if (!this.muted && this.engine?.context.state === 'running')
      this.engine.knock(speed, onCap, closure);
  }

  dispose(): void {
    this.setPlayback(false);
    this.audio.onUnlock.remove(this.start);
    this.engine?.dispose();
    this.engine = null;
  }

  private readonly start = (): void => {
    const { context } = this.audio;
    const group = this.audio.ensureGroup('bottle');
    if (context && group) this.engine = new SoundEngine(context, group);
  };
}
