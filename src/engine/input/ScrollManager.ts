import { Signal } from '@core/Signal';
import { clamp, cUnMix } from '@math/math';

export interface ScrollDomRange {
  id: string;
  element: HTMLElement;
  top: number;
  height: number;
  /** 0 when section top hits viewport bottom, 1 when section bottom leaves viewport top */
  ratio: number;
  /** 0 when section top hits viewport top, 1 when section bottom hits viewport bottom */
  innerRatio: number;
  isActive: boolean;
}

/**
 * 100% native, keyboard-accessible scroll manager locked 1:1 with WebGL/WebGPU rendering.
 *
 * Design rules:
 * - Non-smooth by default (`smooth = false`): reads `window.scrollY` directly every frame
 *   so 3D elements and native DOM stay in exact 1:1 sync with zero lag.
 * - Never hijacks or `preventDefault()`s keyboard keys (Arrow, PageUp/Down, Space, Home/End,
 *   Tab focus-scroll, Cmd+F, hash anchors, and native scrollbar all work natively).
 * - Optional opt-in smoothing (`smooth = true`) automatically disables itself when
 *   `prefers-reduced-motion: reduce` is enabled.
 * - DOM section rects are cached on resize / ResizeObserver (zero layout thrashing in RAF).
 */
export class ScrollManager {
  readonly onSectionChange = new Signal<[sectionId: string | null]>();

  isActive = true;
  /** Off by default for exact 1:1 DOM <-> 3D sync. Set true only if intentional inertia is desired. */
  smooth = false;
  easeCoeff = 11;

  /** Exact native window.scrollY in pixels */
  rawY = 0;
  /** Active scroll position in pixels (equals rawY when smooth === false) */
  currentY = 0;
  /** Exact native normalized scroll progress [0, 1] */
  rawProgress = 0;
  /** Active normalized scroll progress [0, 1] (equals rawProgress when smooth === false) */
  progress = 0;
  /** Instantaneous scroll velocity (px/s) */
  velocity = 0;
  /** Maximum scrollable distance in pixels */
  maxScroll = 0;
  /** Active section id whose center overlaps the viewport midpoint */
  activeSectionId: string | null = null;
  /** Mirrors OS prefers-reduced-motion setting */
  prefersReducedMotion = false;

  private viewportH = 1;
  private readonly ranges: ScrollDomRange[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private reducedMotionQuery: MediaQueryList | null = null;
  private attached = false;

  attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    this.attached = true;

    if (typeof window.matchMedia === 'function') {
      this.reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.prefersReducedMotion = this.reducedMotionQuery.matches;
      this.reducedMotionQuery.addEventListener('change', this.handleReducedMotionChange);
    }

    this.rawY = window.scrollY || 0;
    this.currentY = this.rawY;
    window.addEventListener('scroll', this.handleNativeScroll, { passive: true });
    window.addEventListener('hashchange', this.handleHashChange, { passive: true });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.measure());
      this.resizeObserver.observe(document.body);
    }

    this.measure();
    this.syncImmediate();
  }

  registerElement(element: HTMLElement, id?: string): ScrollDomRange {
    const resolvedId = id ?? element.dataset.section ?? element.id ?? `section-${this.ranges.length}`;
    const range: ScrollDomRange = {
      id: resolvedId,
      element,
      top: 0,
      height: 0,
      ratio: 0,
      innerRatio: 0,
      isActive: false,
    };
    this.ranges.push(range);
    this.measureRange(range);
    this.evaluateRanges();
    return range;
  }

  getRange(id: string): ScrollDomRange | undefined {
    for (let i = 0; i < this.ranges.length; i++) {
      if (this.ranges[i]!.id === id) return this.ranges[i];
    }
    return undefined;
  }

  measure(): void {
    if (typeof window === 'undefined') return;
    this.viewportH = Math.max(1, window.innerHeight);
    this.maxScroll = Math.max(0, document.documentElement.scrollHeight - this.viewportH);
    for (let i = 0; i < this.ranges.length; i++) {
      this.measureRange(this.ranges[i]!);
    }
    this.evaluateRanges();
  }

  private measureRange(range: ScrollDomRange): void {
    const rect = range.element.getBoundingClientRect();
    const scrollY = window.scrollY || 0;
    range.top = rect.top + scrollY;
    range.height = rect.height;
  }

  jumpTo(y: number, behavior: ScrollBehavior = 'instant'): void {
    const clamped = clamp(y, 0, this.maxScroll);
    const effectiveBehavior: ScrollBehavior =
      this.prefersReducedMotion || behavior === 'instant' ? 'instant' : 'smooth';
    window.scrollTo({ top: clamped, behavior: effectiveBehavior });
    if (effectiveBehavior === 'instant') {
      this.rawY = clamped;
      this.currentY = clamped;
      this.velocity = 0;
      this.evaluateRanges();
    }
  }

  /**
   * Scrolls cleanly to a registered section (or element) and optionally moves keyboard focus
   * onto it without causing unwanted visual rings unless navigated via keyboard.
   */
  scrollToSection(
    sectionIdOrElement: string | HTMLElement,
    options: { behavior?: ScrollBehavior; focus?: boolean } = {}
  ): boolean {
    const targetEl =
      typeof sectionIdOrElement === 'string'
        ? (this.getRange(sectionIdOrElement)?.element ??
          document.querySelector<HTMLElement>(
            `[data-section="${sectionIdOrElement}"], #${sectionIdOrElement}`
          ))
        : sectionIdOrElement;

    if (!targetEl) return false;

    const top = targetEl.getBoundingClientRect().top + (window.scrollY || 0);
    this.jumpTo(top, options.behavior ?? 'instant');

    if (options.focus) {
      const hadTabIndex = targetEl.hasAttribute('tabindex');
      if (!hadTabIndex) targetEl.setAttribute('tabindex', '-1');
      targetEl.focus({ preventScroll: true });
    }
    return true;
  }

  /**
   * Immediately aligns state with `window.scrollY` (useful on boot, resize, or `?fixTime`).
   */
  syncImmediate(): void {
    if (typeof window === 'undefined') return;
    this.rawY = window.scrollY || 0;
    this.currentY = this.rawY;
    this.velocity = 0;
    this.evaluateRanges();
  }

  update(dt: number): void {
    if (!this.isActive || typeof window === 'undefined') return;

    // Poll window.scrollY directly inside RAF so 3D is locked 1:1 with the exact rendered DOM scroll
    this.rawY = window.scrollY || 0;
    const prevY = this.currentY;

    const useSmooth = this.smooth && !this.prefersReducedMotion && dt > 0;
    if (useSmooth) {
      const factor = 1 - Math.exp(-this.easeCoeff * dt);
      this.currentY += (this.rawY - this.currentY) * factor;
      if (Math.abs(this.rawY - this.currentY) < 0.05) {
        this.currentY = this.rawY;
      }
    } else {
      this.currentY = this.rawY;
    }

    this.velocity = dt > 0 ? (this.currentY - prevY) / dt : 0;
    this.evaluateRanges();
  }

  private evaluateRanges(): void {
    this.rawProgress = this.maxScroll > 0 ? clamp(this.rawY / this.maxScroll, 0, 1) : 0;
    this.progress = this.maxScroll > 0 ? clamp(this.currentY / this.maxScroll, 0, 1) : 0;

    const midY = this.currentY + this.viewportH * 0.5;
    let nextActiveSection: string | null = null;

    for (let i = 0; i < this.ranges.length; i++) {
      const r = this.ranges[i]!;
      const start = r.top - this.viewportH;
      const end = r.top + r.height;
      r.ratio = cUnMix(start, end, this.currentY);
      const innerEnd = Math.max(r.top + 1, r.top + r.height - this.viewportH);
      r.innerRatio = cUnMix(r.top, innerEnd, this.currentY);
      r.isActive = r.ratio > 0 && r.ratio < 1;

      if (midY >= r.top && midY < r.top + r.height) {
        nextActiveSection = r.id;
      }
    }

    if (nextActiveSection !== this.activeSectionId) {
      this.activeSectionId = nextActiveSection;
      this.onSectionChange.dispatch(nextActiveSection);
    }
  }

  dispose(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('scroll', this.handleNativeScroll);
    window.removeEventListener('hashchange', this.handleHashChange);
    this.reducedMotionQuery?.removeEventListener('change', this.handleReducedMotionChange);
    this.reducedMotionQuery = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.ranges.length = 0;
    this.onSectionChange.clear();
  }

  private readonly handleNativeScroll = (): void => {
    this.rawY = window.scrollY || 0;
  };

  private readonly handleHashChange = (): void => {
    this.syncImmediate();
  };

  private readonly handleReducedMotionChange = (e: MediaQueryListEvent): void => {
    this.prefersReducedMotion = e.matches;
    if (e.matches) {
      this.syncImmediate();
    }
  };
}
