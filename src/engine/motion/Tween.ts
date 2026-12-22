import { cubicOut } from '@math/ease';
import type { EaseFn } from '@math/math';

export interface TweenOptions {
  duration: number;
  delay?: number;
  ease?: EaseFn;
  onUpdate?: (progress: number) => void;
  onComplete?: () => void;
}

interface ActiveTween {
  target: Record<string, number>;
  keys: string[];
  from: number[];
  to: number[];
  duration: number;
  delay: number;
  elapsed: number;
  ease: EaseFn;
  onUpdate?: (progress: number) => void;
  onComplete?: () => void;
  killed: boolean;
}

/**
 * Ultra-lightweight RAF-driven tween manager (replaces GSAP for simple numeric tweens).
 */
export class TweenManager {
  private readonly active: ActiveTween[] = [];

  to<T extends Record<string, number>>(
    target: T,
    toValues: Partial<Record<keyof T, number>>,
    options: TweenOptions
  ): () => void {
    const keys: string[] = [];
    const from: number[] = [];
    const to: number[] = [];

    for (const key of Object.keys(toValues)) {
      const endVal = toValues[key as keyof T];
      if (typeof endVal !== 'number') continue;
      keys.push(key);
      from.push(target[key] ?? 0);
      to.push(endVal);
    }

    const entry: ActiveTween = {
      target,
      keys,
      from,
      to,
      duration: Math.max(0.0001, options.duration),
      delay: options.delay ?? 0,
      elapsed: 0,
      ease: options.ease ?? cubicOut,
      onUpdate: options.onUpdate,
      onComplete: options.onComplete,
      killed: false,
    };

    this.active.push(entry);
    return () => {
      entry.killed = true;
    };
  }

  killTarget(target: object): void {
    for (let i = 0; i < this.active.length; i++) {
      if (this.active[i]!.target === target) {
        this.active[i]!.killed = true;
      }
    }
  }

  update(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const tw = this.active[i]!;
      if (tw.killed) {
        this.active.splice(i, 1);
        continue;
      }

      tw.elapsed += dt;
      if (tw.elapsed < tw.delay) continue;

      const rawT = Math.min(1, (tw.elapsed - tw.delay) / tw.duration);
      const eased = tw.ease(rawT);

      for (let k = 0; k < tw.keys.length; k++) {
        const key = tw.keys[k]!;
        tw.target[key] = tw.from[k]! + (tw.to[k]! - tw.from[k]!) * eased;
      }

      tw.onUpdate?.(eased);

      if (rawT >= 1) {
        this.active.splice(i, 1);
        tw.onComplete?.();
      }
    }
  }

  clear(): void {
    this.active.length = 0;
  }
}
