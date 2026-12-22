import { type EaseInput, resolveEase } from '@math/ease';
import { clamp, mix } from '@math/math';
import type { Motion, MotionScheduler } from './Motion';

export interface TextRevealOptions {
  /** Grouped lines of masked inner elements (e.g. `splitText(el).lines`) */
  lines: HTMLElement[][];
  /** Translation axis (`'y'` for classic vertical curtain, `'x'` for editorial horizontal wipe) */
  axis?: 'x' | 'y';
  /** Start offset in % before reveal (default `105` — slightly past 100% for descenders/italics) */
  from?: number;
  /** Exit offset in % on hide (default `-105` for pass-through curtain, or same as `from` for return) */
  to?: number;
  /** Per-item normalized stagger step (default `0.055`) */
  stagger?: number;
  /** Start all lines simultaneously vs cascading line-by-line (default `false`) */
  linesTogether?: boolean;
  /** Shuffle item order on each fresh reveal (default `false`) */
  random?: boolean;
}

export interface TextRevealPlayOptions {
  duration?: number;
  delay?: number;
  ease?: EaseInput;
  reverse?: boolean;
}

interface RevealUnit {
  el: HTMLElement;
  showStart: number;
  showEnd: number;
  startVal: number;
  endVal: number;
  curr: number;
}

function shuffledIndices(count: number): number[] {
  const arr = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Masked typography & UI reveal controller inspired by editorial creative-dev motion systems:
 * - Equal perceptual duration per line/word/char via normalized stagger windows
 * - Smart mid-flight reversal (hiding before 30% revealed smoothly retreats to `from` without snapping)
 * - Automatic `prefers-reduced-motion` fallback (clean opacity fade, 0px slide)
 * - Deterministic `seek(0..1)` for 1:1 scroll-driven text reveals
 */
export class TextReveal {
  private readonly scheduler: MotionScheduler;
  private readonly axis: 'x' | 'y';
  private readonly fromVal: number;
  private readonly toVal: number;
  private readonly randomOrder: boolean;
  private readonly units: RevealUnit[] = [];
  private readonly minShowEnd: number;

  private order: number[] = [];
  private activeMotion: Motion | null = null;
  private isRunning = false;

  constructor(scheduler: MotionScheduler, options: TextRevealOptions) {
    this.scheduler = scheduler;
    this.axis = options.axis ?? 'y';
    this.fromVal = options.from ?? 105;
    this.toVal = options.to ?? -105;
    this.randomOrder = options.random ?? false;

    const stagger = clamp(options.stagger ?? 0.055, 0, 0.25);
    const totalCount = options.linesTogether
      ? Math.max(1, ...options.lines.map((l) => l.length))
      : options.lines.reduce((sum, l) => sum + l.length, 0);

    let minEnd = 1;
    let globalIdx = 0;

    for (let l = 0; l < options.lines.length; l++) {
      const line = options.lines[l]!;
      for (let i = 0; i < line.length; i++) {
        const idx = options.linesTogether ? i : globalIdx++;
        const showStart = idx * stagger;
        const showEnd = Math.max(showStart + 0.15, 1 - (totalCount - 1 - idx) * stagger);
        if (showEnd < minEnd) minEnd = showEnd;

        this.units.push({
          el: line[i]!,
          showStart,
          showEnd,
          startVal: this.fromVal,
          endVal: 0,
          curr: this.fromVal,
        });
      }
    }

    this.minShowEnd = minEnd;
    this.order = this.units.map((_, i) => i);
    this.applyOffsets();
  }

  show(options: TextRevealPlayOptions = {}): Promise<void> {
    return this.run('show', {
      duration: options.duration ?? 1.15,
      delay: options.delay ?? 0,
      ease: options.ease ?? 'o5',
      reverse: options.reverse ?? false,
    });
  }

  hide(options: TextRevealPlayOptions = {}): Promise<void> {
    return this.run('hide', {
      duration: options.duration ?? 0.45,
      delay: options.delay ?? 0,
      ease: options.ease ?? 'o4',
      reverse: options.reverse ?? false,
    });
  }

  /**
   * Deterministically scrubs the reveal progress `[0, 1]` (e.g. tied to a `ScrollDomRange.ratio`).
   */
  seek(progress: number, ease: EaseInput = 'o5'): void {
    this.activeMotion?.pause();
    this.isRunning = false;
    const easeFn = resolveEase(ease);
    const p = clamp(progress, 0, 1);

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[this.order[i]!]!;
      const span = Math.max(1e-4, u.showEnd - u.showStart);
      const local = clamp((p - u.showStart) / span, 0, 1);
      u.curr = mix(this.fromVal, 0, easeFn(local));
    }
    this.applyOffsets();
  }

  dispose(): void {
    this.activeMotion?.dispose();
    this.activeMotion = null;
    this.isRunning = false;
  }

  private run(
    action: 'show' | 'hide',
    opts: { duration: number; delay: number; ease: EaseInput; reverse: boolean }
  ): Promise<void> {
    this.activeMotion?.pause();

    const isShow = action === 'show';
    const startOrigin = opts.reverse ? this.toVal : this.fromVal;
    const endOrigin = opts.reverse ? this.fromVal : this.toVal;

    if (this.scheduler.prefersReducedMotion) {
      for (let i = 0; i < this.units.length; i++) {
        const u = this.units[i]!;
        u.curr = 0;
        u.el.style.transform = 'translate3d(0,0,0)';
        u.el.style.opacity = isShow ? '1' : '0';
      }
      this.isRunning = false;
      return Promise.resolve();
    }

    if (!this.isRunning && this.randomOrder && isShow) {
      this.order = shuffledIndices(this.units.length);
    }

    const firstCurr = this.units[0]?.curr ?? startOrigin;
    // Smart mid-flight reversal: if hiding while barely revealed, slide back to start instead of crossing through
    const exitToEnd =
      !isShow &&
      ((startOrigin < 0 && firstCurr > 0) ||
        (startOrigin > 0 && firstCurr < 0) ||
        Math.abs(firstCurr) < Math.abs(startOrigin * 0.3));

    const effectiveDelay = Math.abs(firstCurr - startOrigin) < 1 ? opts.delay : 0;

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i]!;
      u.el.style.opacity = '1';
      if (isShow) {
        u.startVal = this.isRunning ? u.curr : startOrigin;
        u.endVal = 0;
      } else {
        u.startVal = u.curr;
        u.endVal = exitToEnd ? endOrigin : startOrigin;
      }
    }

    const useStagger = isShow && !this.isRunning;
    const totalDuration = useStagger ? opts.duration * (2 - this.minShowEnd) : opts.duration;
    const easeFn = resolveEase(opts.ease);

    this.isRunning = true;
    this.activeMotion = this.scheduler.create({
      duration: totalDuration,
      delay: effectiveDelay,
      ease: 'linear',
      onUpdate: (prog) => {
        for (let i = 0; i < this.units.length; i++) {
          const u = this.units[this.order[i]!]!;
          let local: number;
          if (useStagger) {
            const span = Math.max(1e-4, u.showEnd - u.showStart);
            local = clamp((prog - u.showStart) / span, 0, 1);
          } else {
            local = prog;
          }
          u.curr = mix(u.startVal, u.endVal, easeFn(local));
        }
        this.applyOffsets();
      },
      onComplete: () => {
        this.isRunning = false;
      },
    });

    return this.activeMotion.play();
  }

  private applyOffsets(): void {
    const isX = this.axis === 'x';
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i]!;
      const rounded = Math.round(u.curr * 100) / 100;
      u.el.style.transform = isX ? `translate3d(${rounded}%,0,0)` : `translate3d(0,${rounded}%,0)`;
    }
  }
}
