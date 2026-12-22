export type QualityName = 'low' | 'medium' | 'high';

export interface Quality {
  particlesPerCell: number;
  pressureIterations: number;
  /** Upper limit for the device pixel ratio. */
  pixelRatio: number;
}

const LEVELS: Record<QualityName, Quality> = {
  low: { particlesPerCell: 2, pressureIterations: 12, pixelRatio: 1 },
  medium: { particlesPerCell: 4, pressureIterations: 18, pixelRatio: 1.5 },
  high: { particlesPerCell: 6, pressureIterations: 18, pixelRatio: 2 },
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

/** Lowers the resolution when frames take too long, and raises it back when there is room. */
export class AdaptiveResolution {
  scale = 1;
  private average = 1 / 60;
  private cooldown = 3;

  /** Returns true when the scale has changed. */
  update(delta: number): boolean {
    if (delta > 0.25) return false;
    this.average += (delta - this.average) * 0.05;
    this.cooldown -= delta;
    if (this.cooldown > 0) return false;
    const next = this.average > 1 / 45 ? this.scale - 0.15 : this.average < 1 / 57 ? this.scale + 0.1 : this.scale;
    const clamped = Math.min(1, Math.max(0.4, next));
    if (clamped === this.scale) return false;
    // Wait longer before going up again, to avoid flickering between two sizes.
    this.cooldown = clamped > this.scale ? 6 : 1.5;
    this.scale = clamped;
    return true;
  }
}
