export type QualityName = 'low' | 'medium' | 'high';

export interface Quality {
  particlesPerCell: number;
  pressureIterations: number;
  /** Device pixel ratio at the start, and the highest one worth reaching. */
  pixelRatio: number;
  maxPixelRatio: number;
}

const LEVELS: Record<QualityName, Quality> = {
  low: { particlesPerCell: 2, pressureIterations: 12, pixelRatio: 1.5, maxPixelRatio: 2.5 },
  medium: { particlesPerCell: 4, pressureIterations: 18, pixelRatio: 1.5, maxPixelRatio: 2 },
  high: { particlesPerCell: 6, pressureIterations: 18, pixelRatio: 2, maxPixelRatio: 2 },
};

export const QUALITY_NAMES = Object.keys(LEVELS) as QualityName[];

/** ?quality=low|medium|high, otherwise a guess from the kind of device. */
export function qualityName(): QualityName {
  const asked = new URLSearchParams(location.search).get('quality') as QualityName | null;
  if (asked && asked in LEVELS) return asked;
  return matchMedia('(pointer: coarse)').matches ? 'low' : 'high';
}

export const currentQuality = (): Quality => LEVELS[qualityName()];

/** Buffers are sized at startup, so changing level restarts the page. */
export function switchQuality(name: QualityName): void {
  const url = new URL(location.href);
  url.searchParams.set('quality', name);
  location.assign(url);
}

const SLOW = 1 / 48;
const FAST = 1 / 57;
const LOWEST = 0.75;

/**
 * Finds the sharpest resolution the device can keep up with. It climbs while frames are
 * on time and steps back when they are not. A size that was too slow is not tried again.
 */
export class AdaptiveResolution {
  ratio: number;
  private ceiling: number;
  private average = 1 / 60;
  private wait = 4;
  /** Frame time and ratio before the last step down, to check that it helped. */
  private before: { average: number; ratio: number } | null = null;
  /** Seconds left in which resolution is left alone, because it is not what makes frames slow. */
  private pause = 0;

  constructor({ pixelRatio, maxPixelRatio }: Quality, device = window.devicePixelRatio) {
    this.ceiling = Math.min(maxPixelRatio, device);
    this.ratio = Math.min(pixelRatio, this.ceiling);
  }

  get helpless(): boolean {
    return this.pause > 0;
  }

  /** Takes the time since the last frame, returns true when the ratio has changed. */
  update(delta: number): boolean {
    if (delta > 0.25) return false;
    this.average += (delta - this.average) * 0.05;
    this.pause -= delta;
    if (this.pause > 0) return false;
    this.wait -= delta;
    if (this.wait > 0) return false;

    if (this.average > SLOW) {
      if (this.before && this.average > this.before.average * 0.93) {
        // Fewer pixels did not help: the limit is elsewhere, for example a 30 fps power saving mode.
        this.ratio = this.before.ratio;
        this.before = null;
        this.pause = 20;
        return true;
      }
      if (this.ratio <= LOWEST) return false;
      this.before = { average: this.average, ratio: this.ratio };
      return this.set(this.ratio * 0.8, 1.5);
    }
    if (this.before) {
      // It did help, so the size before was too much.
      this.ceiling = Math.max(LOWEST, this.before.ratio - 0.1);
      this.before = null;
    }
    if (this.average < FAST && this.ratio < this.ceiling - 0.01) return this.set(this.ratio + 0.25, 2);
    return false;
  }

  private set(ratio: number, wait: number): boolean {
    this.ratio = Math.min(this.ceiling, Math.max(LOWEST, ratio));
    this.wait = wait;
    return true;
  }
}
