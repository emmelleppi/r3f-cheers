import { type EaseInput, resolveEase } from '@math/ease';
import { clamp, type EaseFn, mix } from '@math/math';

export type CssUnit = '%' | 'px' | 'vh' | 'vw' | 'em' | 'rem' | '';

export interface PropTrack {
  from: number;
  to: number;
  unit?: CssUnit;
}

export interface MotionProps {
  x?: PropTrack | [number, number, CssUnit?];
  y?: PropTrack | [number, number, CssUnit?];
  scale?: PropTrack | [number, number];
  scaleX?: PropTrack | [number, number];
  scaleY?: PropTrack | [number, number];
  rotate?: PropTrack | [number, number];
  rotateX?: PropTrack | [number, number];
  rotateY?: PropTrack | [number, number];
  opacity?: PropTrack | [number, number];
}

export interface SvgMorphConfig {
  attr: 'd' | 'points';
  from?: string;
  to: string;
}

export interface SvgLineConfig {
  /** Percentage visible at start (0..100, default 0) */
  from?: number;
  /** Percentage visible at end (0..100, default 100) */
  to?: number;
}

export interface MotionOptions {
  /** Target DOM element(s) or selector; omit when using `onUpdate` only */
  el?: Element | ArrayLike<Element> | string | null;
  /** Duration in seconds */
  duration?: number;
  /** Delay in seconds */
  delay?: number;
  /** Easing name (`'o5'`, `'io4'`, ...), cubic-bezier tuple `[x1,y1,x2,y2]`, or function */
  ease?: EaseInput;
  /** Decimal precision for DOM transform/opacity rounding (default 3; reduces font jitter) */
  precision?: number;
  /** GPU-composited transform & opacity tracks */
  props?: MotionProps;
  /** SVG path/polygon morphing */
  svgMorph?: SvgMorphConfig;
  /** SVG stroke dash drawing */
  svgLine?: SvgLineConfig;
  /** Custom per-frame callback (e.g. 3D uniform or canvas animation) */
  onUpdate?: (progress: number, eased: number) => void;
  onComplete?: () => void;
  /** Respect OS `prefers-reduced-motion` (default true) */
  respectReducedMotion?: boolean;
}

export interface MotionPlayOverrides {
  reverse?: boolean;
  duration?: number;
  delay?: number;
  ease?: EaseInput;
  onComplete?: () => void;
}

interface InternalProp {
  key: keyof MotionProps;
  originFrom: number;
  originTo: number;
  start: number;
  end: number;
  curr: number;
  unit: CssUnit;
}

interface InternalSvgMorph {
  attr: 'd' | 'points';
  originFrom: Array<string | number>;
  originTo: Array<string | number>;
  start: Array<string | number>;
  end: Array<string | number>;
  curr: Array<string | number>;
}

interface InternalSvgLine {
  lengths: number[];
  originFrom: number[];
  originTo: number[];
  start: number[];
  end: number[];
  curr: number[];
}

function resolveElements(el?: Element | ArrayLike<Element> | string | null): HTMLElement[] {
  if (!el) return [];
  if (typeof el === 'string') {
    return Array.from(document.querySelectorAll<HTMLElement>(el));
  }
  if (el instanceof Element) {
    return [el as HTMLElement];
  }
  return Array.from(el) as HTMLElement[];
}

function normalizeTrack(
  track: PropTrack | [number, number, CssUnit?],
  defaultUnit: CssUnit
): { from: number; to: number; unit: CssUnit } {
  if (Array.isArray(track)) {
    return { from: track[0], to: track[1], unit: track[2] ?? defaultUnit };
  }
  return { from: track.from, to: track.to, unit: track.unit ?? defaultUnit };
}

function splitSvgTokens(str: string): Array<string | number> {
  const tokens: Array<string | number> = [];
  const parts = str.trim().split(/[\s,]+/);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (!p) continue;
    const n = Number(p);
    tokens.push(Number.isNaN(n) ? p : n);
  }
  return tokens;
}

function measureSvgLength(el: Element): number {
  const tag = el.tagName.toLowerCase();
  if (tag === 'circle') {
    return 2 * Math.PI * Number(el.getAttribute('r') || 0);
  }
  if (tag === 'line') {
    const dx = Number(el.getAttribute('x2') || 0) - Number(el.getAttribute('x1') || 0);
    const dy = Number(el.getAttribute('y2') || 0) - Number(el.getAttribute('y1') || 0);
    return Math.hypot(dx, dy);
  }
  if ('getTotalLength' in el && typeof (el as SVGGeometryElement).getTotalLength === 'function') {
    return (el as SVGGeometryElement).getTotalLength();
  }
  return 0;
}

function roundTo(v: number, factor: number): number {
  return Math.round(v * factor) / factor;
}

/**
 * Central scheduler ticked inside Engine's main RAF loop so UI motion stays
 * locked 1:1 with WebGPU frames, pauses cleanly on tab switch, and obeys `?fixTime`.
 */
export class MotionScheduler {
  private readonly active = new Set<Motion>();
  prefersReducedMotion = false;
  private mql: MediaQueryList | null = null;

  constructor() {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.prefersReducedMotion = this.mql.matches;
      this.mql.addEventListener('change', this.handleReducedMotion);
    }
  }

  register(motion: Motion): void {
    this.active.add(motion);
  }

  unregister(motion: Motion): void {
    this.active.delete(motion);
  }

  update(dt: number): void {
    if (dt <= 0 || this.active.size === 0) return;
    for (const m of this.active) {
      m._tick(dt);
    }
  }

  create(options: MotionOptions): Motion {
    return new Motion(this, options);
  }

  clear(): void {
    for (const m of this.active) {
      m.pause();
    }
    this.active.clear();
  }

  dispose(): void {
    this.clear();
    this.mql?.removeEventListener('change', this.handleReducedMotion);
    this.mql = null;
  }

  private readonly handleReducedMotion = (e: MediaQueryListEvent): void => {
    this.prefersReducedMotion = e.matches;
  };
}

/**
 * Interruptible GPU-composited DOM / SVG / custom-callback motion primitive.
 * Mid-flight reversal starts seamlessly from the live `curr` value with proportional
 * remaining duration — zero jumps, zero glitches, zero external dependencies.
 */
export class Motion {
  private readonly scheduler: MotionScheduler;
  private readonly elements: HTMLElement[];
  private readonly props: InternalProp[] = [];
  private readonly propMap = new Map<keyof MotionProps, InternalProp>();
  private readonly svgMorph: InternalSvgMorph | null = null;
  private readonly svgLine: InternalSvgLine | null = null;
  private readonly onUpdate?: (progress: number, eased: number) => void;
  private readonly respectReducedMotion: boolean;
  private readonly roundFactor: number;

  private readonly originDuration: number;
  private currDuration: number;
  private delay: number;
  private delayRemaining = 0;
  private elapsed = 0;
  private progress = 0;
  private eased = 0;
  private easeFn: EaseFn;
  private onComplete?: () => void;
  private resolveFinished: (() => void) | null = null;
  private isPlaying = false;

  constructor(scheduler: MotionScheduler, options: MotionOptions) {
    this.scheduler = scheduler;
    this.elements = resolveElements(options.el);
    this.originDuration = Math.max(0, options.duration ?? 0.6);
    this.currDuration = this.originDuration;
    this.delay = Math.max(0, options.delay ?? 0);
    this.easeFn = resolveEase(options.ease ?? 'o5');
    this.roundFactor = 10 ** (options.precision ?? 3);
    this.onUpdate = options.onUpdate;
    this.onComplete = options.onComplete;
    this.respectReducedMotion = options.respectReducedMotion ?? true;

    if (options.props) {
      const entries = Object.entries(options.props) as Array<
        [keyof MotionProps, PropTrack | [number, number, CssUnit?]]
      >;
      for (const [key, rawTrack] of entries) {
        if (!rawTrack) continue;
        const defaultUnit: CssUnit = key === 'x' || key === 'y' ? '%' : '';
        const { from, to, unit } = normalizeTrack(rawTrack, defaultUnit);
        const item: InternalProp = {
          key,
          originFrom: from,
          originTo: to,
          start: from,
          end: to,
          curr: from,
          unit,
        };
        this.props.push(item);
        this.propMap.set(key, item);
      }
    }

    if (options.svgMorph && this.elements.length > 0) {
      const fromStr =
        options.svgMorph.from ?? this.elements[0]!.getAttribute(options.svgMorph.attr) ?? '';
      const originFrom = splitSvgTokens(fromStr);
      const originTo = splitSvgTokens(options.svgMorph.to);
      this.svgMorph = {
        attr: options.svgMorph.attr,
        originFrom,
        originTo,
        start: originFrom.slice(),
        end: originTo.slice(),
        curr: originFrom.slice(),
      };
    }

    if (options.svgLine && this.elements.length > 0) {
      const fromCoeff = (100 - (options.svgLine.from ?? 0)) / 100;
      const toCoeff = (100 - (options.svgLine.to ?? 100)) / 100;
      const lengths = this.elements.map((el) => measureSvgLength(el));
      const originFrom = lengths.map((l) => l * fromCoeff);
      const originTo = lengths.map((l) => l * toCoeff);
      for (let i = 0; i < this.elements.length; i++) {
        this.elements[i]!.style.strokeDasharray = `${lengths[i]}`;
      }
      this.svgLine = {
        lengths,
        originFrom,
        originTo,
        start: originFrom.slice(),
        end: originTo.slice(),
        curr: originFrom.slice(),
      };
    }
  }

  get playing(): boolean {
    return this.isPlaying;
  }

  /**
   * Starts or reverses seamlessly from the live current value.
   * Returns a Promise that resolves when this play completes (or immediately if interrupted/paused).
   */
  play(overrides: MotionPlayOverrides = {}): Promise<void> {
    this.pause();

    const reverse = Boolean(overrides.reverse);
    const reduced = this.respectReducedMotion && this.scheduler.prefersReducedMotion;

    // Retarget smoothly from live `curr`
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i]!;
      p.start = p.curr;
      p.end = reverse ? p.originFrom : p.originTo;
    }

    if (this.svgMorph) {
      this.svgMorph.start = this.svgMorph.curr.slice();
      this.svgMorph.end = reverse ? this.svgMorph.originFrom : this.svgMorph.originTo;
    }

    if (this.svgLine) {
      for (let i = 0; i < this.svgLine.lengths.length; i++) {
        this.svgLine.start[i] = this.svgLine.curr[i]!;
        this.svgLine.end[i] = reverse ? this.svgLine.originFrom[i]! : this.svgLine.originTo[i]!;
      }
    }

    if (overrides.ease) {
      this.easeFn = resolveEase(overrides.ease);
    }
    if (overrides.onComplete !== undefined) {
      this.onComplete = overrides.onComplete;
    }

    // Proportional duration on mid-flight reversal (avoids sluggish full-duration backtrack)
    const computedDuration =
      overrides.duration !== undefined
        ? overrides.duration
        : this.elapsed > 0 && this.progress < 1
          ? Math.max(0.05, this.originDuration - this.currDuration + this.elapsed)
          : this.originDuration;

    this.currDuration = reduced ? 0 : Math.max(0, computedDuration);
    this.delayRemaining = reduced ? 0 : Math.max(0, overrides.delay ?? this.delay);
    this.elapsed = 0;
    this.progress = this.currDuration === 0 ? 1 : 0;
    this.eased = this.easeFn(this.progress);

    if (this.currDuration === 0 && this.delayRemaining === 0) {
      this.applyCurrent();
      this.onComplete?.();
      return Promise.resolve();
    }

    this.isPlaying = true;
    this.scheduler.register(this);

    return new Promise<void>((resolve) => {
      this.resolveFinished = resolve;
    });
  }

  reverse(overrides: Omit<MotionPlayOverrides, 'reverse'> = {}): Promise<void> {
    return this.play({ ...overrides, reverse: true });
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.scheduler.unregister(this);
    this.resolveFinished?.();
    this.resolveFinished = null;
  }

  /**
   * Deterministically scrubs the motion to normalized progress `t ∈ [0, 1]`
   * (ideal for 1:1 scroll-driven reveals and `?fixTime` regression checks).
   */
  seek(t: number): void {
    this.pause();
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i]!;
      p.start = p.originFrom;
      p.end = p.originTo;
    }
    if (this.svgMorph) {
      this.svgMorph.start = this.svgMorph.originFrom;
      this.svgMorph.end = this.svgMorph.originTo;
    }
    if (this.svgLine) {
      for (let i = 0; i < this.svgLine.lengths.length; i++) {
        this.svgLine.start[i] = this.svgLine.originFrom[i]!;
        this.svgLine.end[i] = this.svgLine.originTo[i]!;
      }
    }
    this.progress = clamp(t, 0, 1);
    this.eased = this.easeFn(this.progress);
    this.applyCurrent();
  }

  dispose(): void {
    this.pause();
  }

  /** @internal */
  _tick(dt: number): void {
    if (!this.isPlaying) return;

    if (this.delayRemaining > 0) {
      this.delayRemaining -= dt;
      if (this.delayRemaining > 0) return;
      dt = -this.delayRemaining;
      this.delayRemaining = 0;
    }

    this.elapsed = Math.min(this.currDuration, this.elapsed + dt);
    this.progress = this.currDuration > 0 ? clamp(this.elapsed / this.currDuration, 0, 1) : 1;
    this.eased = this.easeFn(this.progress);
    this.applyCurrent();

    if (this.progress >= 1) {
      this.isPlaying = false;
      this.scheduler.unregister(this);
      const done = this.resolveFinished;
      this.resolveFinished = null;
      this.onComplete?.();
      done?.();
    }
  }

  private applyCurrent(): void {
    const e = this.eased;
    const rf = this.roundFactor;

    if (this.props.length > 0 && this.elements.length > 0) {
      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i]!;
        p.curr = roundTo(mix(p.start, p.end, e), rf);
      }

      const tx = this.propMap.get('x');
      const ty = this.propMap.get('y');
      const s = this.propMap.get('scale');
      const sx = this.propMap.get('scaleX');
      const sy = this.propMap.get('scaleY');
      const r = this.propMap.get('rotate');
      const rx = this.propMap.get('rotateX');
      const ry = this.propMap.get('rotateY');
      const op = this.propMap.get('opacity');

      let transform = '';
      if (tx || ty) {
        const xStr = tx ? `${tx.curr}${tx.unit}` : '0';
        const yStr = ty ? `${ty.curr}${ty.unit}` : '0';
        transform += `translate3d(${xStr},${yStr},0)`;
      }
      if (r) transform += `${transform ? ' ' : ''}rotate(${r.curr}deg)`;
      if (rx) transform += `${transform ? ' ' : ''}rotateX(${rx.curr}deg)`;
      if (ry) transform += `${transform ? ' ' : ''}rotateY(${ry.curr}deg)`;
      if (s) transform += `${transform ? ' ' : ''}scale(${s.curr})`;
      if (sx) transform += `${transform ? ' ' : ''}scaleX(${sx.curr})`;
      if (sy) transform += `${transform ? ' ' : ''}scaleY(${sy.curr})`;

      for (let i = 0; i < this.elements.length; i++) {
        const style = this.elements[i]!.style;
        if (transform) style.transform = transform;
        if (op) style.opacity = `${op.curr}`;
      }
    }

    if (this.svgMorph && this.elements.length > 0) {
      const m = this.svgMorph;
      let out = '';
      for (let i = 0; i < m.start.length; i++) {
        const a = m.start[i]!;
        const b = m.end[i]!;
        if (typeof a === 'number' && typeof b === 'number') {
          const val = roundTo(mix(a, b, e), rf);
          m.curr[i] = val;
          out += `${val} `;
        } else {
          m.curr[i] = a;
          out += `${a} `;
        }
      }
      const trimmed = out.trim();
      for (let i = 0; i < this.elements.length; i++) {
        this.elements[i]!.setAttribute(m.attr, trimmed);
      }
    }

    if (this.svgLine && this.elements.length > 0) {
      const l = this.svgLine;
      for (let i = 0; i < this.elements.length; i++) {
        const val = roundTo(mix(l.start[i]!, l.end[i]!, e), rf);
        l.curr[i] = val;
        this.elements[i]!.style.strokeDashoffset = `${val}`;
      }
    }

    this.onUpdate?.(this.progress, e);
  }
}
