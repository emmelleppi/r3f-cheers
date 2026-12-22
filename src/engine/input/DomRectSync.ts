import type { ViewportMetrics } from '@core/Types';
import { clamp } from '@math/math';

export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TrackedDomRect {
  readonly id: string;
  readonly element: HTMLElement;
  /** Document-space rect cached on resize / ResizeObserver */
  readonly doc: Rect2D;
  /** Live viewport-relative CSS pixels (top-down) */
  readonly css: Rect2D;
  /** Live NDC coordinates: center (x, y) in [-1, 1] (Y up) & size (width, height) in [0, 2] */
  readonly ndc: Rect2D;
  /** Clamped bottom-up CSS pixels ready for Three.js `renderer.setScissor(x, y, w, h)` */
  readonly threeScissor: Rect2D;
  /** Clamped top-down integer render pixels ready for raw WebGPU `passEncoder.setScissorRect(...)` */
  readonly gpuScissor: Rect2D;
  /** True when the element intersects the viewport (safe offscreen culling flag) */
  visible: boolean;
}

/**
 * Zero-layout-thrash DOM <-> 3D coordinate & scissor portal synchronizer.
 *
 * - Measures `getBoundingClientRect()` ONLY on resize / ResizeObserver (never inside RAF).
 * - Updates viewport-relative CSS, NDC, Three.js scissor (bottom-up CSS px), and native WebGPU
 *   scissor (top-down integer render px) in O(1) with zero per-frame allocations.
 */
export class DomRectSync {
  private readonly items: TrackedDomRect[] = [];
  private readonly byId = new Map<string, TrackedDomRect>();
  private resizeObserver: ResizeObserver | null = null;

  track(element: HTMLElement, id?: string): TrackedDomRect {
    const resolvedId = id ?? element.id ?? element.dataset.glRect ?? `rect-${this.items.length}`;
    const existing = this.byId.get(resolvedId);
    if (existing && existing.element === element) {
      return existing;
    }

    const entry: TrackedDomRect = {
      id: resolvedId,
      element,
      doc: { x: 0, y: 0, width: 0, height: 0 },
      css: { x: 0, y: 0, width: 0, height: 0 },
      ndc: { x: 0, y: 0, width: 0, height: 0 },
      threeScissor: { x: 0, y: 0, width: 0, height: 0 },
      gpuScissor: { x: 0, y: 0, width: 0, height: 0 },
      visible: false,
    };

    this.items.push(entry);
    this.byId.set(resolvedId, entry);

    if (typeof ResizeObserver !== 'undefined') {
      if (!this.resizeObserver) {
        this.resizeObserver = new ResizeObserver(() => this.measureAll());
      }
      this.resizeObserver.observe(element);
    }

    this.measureItem(entry);
    return entry;
  }

  untrack(idOrEntry: string | TrackedDomRect): void {
    const entry = typeof idOrEntry === 'string' ? this.byId.get(idOrEntry) : idOrEntry;
    if (!entry) return;
    this.byId.delete(entry.id);
    const idx = this.items.indexOf(entry);
    if (idx !== -1) this.items.splice(idx, 1);
    this.resizeObserver?.unobserve(entry.element);
  }

  get(id: string): TrackedDomRect | undefined {
    return this.byId.get(id);
  }

  get count(): number {
    return this.items.length;
  }

  measureAll(): void {
    if (typeof window === 'undefined' || this.items.length === 0) return;
    const scrollX = window.scrollX || 0;
    const scrollY = window.scrollY || 0;
    for (let i = 0; i < this.items.length; i++) {
      this.measureItem(this.items[i]!, scrollX, scrollY);
    }
  }

  private measureItem(
    entry: TrackedDomRect,
    scrollX = typeof window !== 'undefined' ? window.scrollX || 0 : 0,
    scrollY = typeof window !== 'undefined' ? window.scrollY || 0 : 0
  ): void {
    const rect = entry.element.getBoundingClientRect();
    entry.doc.x = rect.left + scrollX;
    entry.doc.y = rect.top + scrollY;
    entry.doc.width = rect.width;
    entry.doc.height = rect.height;
  }

  /**
   * O(1) per-frame update locked to `scrollY` and `viewport` (zero DOM reads, zero allocations).
   */
  update(scrollY: number, viewport: ViewportMetrics, scrollX = 0): void {
    if (this.items.length === 0) return;

    const vw = viewport.cssWidth;
    const vh = viewport.cssHeight;
    const rw = viewport.renderWidth;
    const rh = viewport.renderHeight;
    const scaleX = rw / vw;
    const scaleY = rh / vh;

    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i]!;
      const x = item.doc.x - scrollX;
      const y = item.doc.y - scrollY;
      const w = item.doc.width;
      const h = item.doc.height;

      item.css.x = x;
      item.css.y = y;
      item.css.width = w;
      item.css.height = h;

      // Center & size in NDC [-1, 1] (Y up)
      const cx = x + w * 0.5;
      const cy = y + h * 0.5;
      item.ndc.x = (cx / vw) * 2 - 1;
      item.ndc.y = -((cy / vh) * 2 - 1);
      item.ndc.width = (w / vw) * 2;
      item.ndc.height = (h / vh) * 2;

      // Clamped intersection with viewport
      const left = clamp(x, 0, vw);
      const right = clamp(x + w, 0, vw);
      const top = clamp(y, 0, vh);
      const bottom = clamp(y + h, 0, vh);
      const cw = Math.max(0, right - left);
      const ch = Math.max(0, bottom - top);

      item.visible = cw > 0 && ch > 0;

      // Three.js scissor convention: bottom-up CSS pixels
      item.threeScissor.x = left;
      item.threeScissor.y = Math.max(0, vh - bottom);
      item.threeScissor.width = cw;
      item.threeScissor.height = ch;

      // Raw WebGPU scissor convention: top-down integer render pixels
      const gx0 = Math.floor(left * scaleX);
      const gy0 = Math.floor(top * scaleY);
      const gx1 = Math.min(rw, Math.ceil(right * scaleX));
      const gy1 = Math.min(rh, Math.ceil(bottom * scaleY));
      item.gpuScissor.x = gx0;
      item.gpuScissor.y = gy0;
      item.gpuScissor.width = Math.max(0, gx1 - gx0);
      item.gpuScissor.height = Math.max(0, gy1 - gy0);
    }
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.items.length = 0;
    this.byId.clear();
  }
}
