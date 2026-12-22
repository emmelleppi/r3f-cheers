import { clamp } from '@math/math';
import type { Motion, MotionOptions, MotionPlayOverrides, MotionScheduler } from './Motion';

interface TimelineEntry {
  motion: Motion;
  startTime: number;
  duration: number;
}

/**
 * Lightweight composable stagger timeline built on top of `Motion`.
 * Supports cumulative relative delays, full play/reverse/pause, Promise completion,
 * and deterministic `seek(progress)` for 1:1 scroll choreography.
 */
export class Timeline {
  private readonly scheduler: MotionScheduler;
  private readonly entries: TimelineEntry[] = [];
  private cursorSec = 0;
  private totalDurationSec = 0;

  constructor(scheduler: MotionScheduler) {
    this.scheduler = scheduler;
  }

  /**
   * Adds a motion step with an optional relative offset (in seconds) from the previous step's start.
   */
  add(options: MotionOptions, relativeDelay = 0): this {
    this.cursorSec = Math.max(0, this.cursorSec + relativeDelay);
    const startTime = this.cursorSec + (options.delay ?? 0);
    const duration = Math.max(0, options.duration ?? 0.6);
    const motion = this.scheduler.create({ ...options, delay: startTime });

    this.entries.push({ motion, startTime, duration });
    this.totalDurationSec = Math.max(this.totalDurationSec, startTime + duration);
    return this;
  }

  get duration(): number {
    return this.totalDurationSec;
  }

  async play(overrides?: MotionPlayOverrides): Promise<void> {
    await Promise.all(this.entries.map((entry) => entry.motion.play(overrides)));
  }

  async reverse(overrides?: Omit<MotionPlayOverrides, 'reverse'>): Promise<void> {
    await Promise.all(this.entries.map((entry) => entry.motion.reverse(overrides)));
  }

  pause(): void {
    for (let i = 0; i < this.entries.length; i++) {
      this.entries[i]!.motion.pause();
    }
  }

  /**
   * Scrubs the entire timeline deterministically to normalized progress `t ∈ [0, 1]`.
   */
  seek(t: number): void {
    const timeSec = clamp(t, 0, 1) * this.totalDurationSec;
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i]!;
      const local =
        e.duration > 0
          ? clamp((timeSec - e.startTime) / e.duration, 0, 1)
          : timeSec >= e.startTime
            ? 1
            : 0;
      e.motion.seek(local);
    }
  }

  dispose(): void {
    for (let i = 0; i < this.entries.length; i++) {
      this.entries[i]!.motion.dispose();
    }
    this.entries.length = 0;
    this.cursorSec = 0;
    this.totalDurationSec = 0;
  }
}
