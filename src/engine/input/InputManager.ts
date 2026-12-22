import { Signal } from '@core/Signal';
import { clamp } from '@math/math';
import { SecondOrderDynamics2D } from '@motion/SecondOrderDynamics';

const CLICK_MAX_DIST = 40;
const CLICK_MAX_TIME_MS = 300;
const WHEEL_CLAMP = 200;

/**
 * Unified pointer, touch, and wheel input manager with zero-alloc SecondOrderDynamics
 * smoothed cursor streams.
 */
export class InputManager {
  readonly onPointerDown = new Signal<[x: number, y: number]>();
  readonly onPointerUp = new Signal<[x: number, y: number]>();
  readonly onClick = new Signal<[x: number, y: number]>();
  readonly onWheel = new Signal<[deltaY: number]>();

  /** Normalized device coordinates in [-1, 1] (Y up) */
  readonly ndc = { x: 0, y: 0 };
  /** Raw pixel coordinates relative to viewport */
  readonly pixel = { x: 0, y: 0 };
  /** Frame pointer delta in NDC */
  readonly deltaNdc = { x: 0, y: 0 };

  /** Smooth cursor followers (zero alloc) */
  readonly smooth = new SecondOrderDynamics2D(2.2, 0.88, 0.0);
  readonly slowSmooth = new SecondOrderDynamics2D(0.9, 0.92, 0.0);

  isDown = false;
  hasMoved = false;
  wheelDelta = 0;
  justClicked = false;

  private downPixelX = 0;
  private downPixelY = 0;
  private downTime = 0;
  private prevNdcX = 0;
  private prevNdcY = 0;
  private viewportW = 1;
  private viewportH = 1;
  private attached = false;

  attach(target: Window = window): void {
    if (this.attached) return;
    this.attached = true;
    this.viewportW = Math.max(1, target.innerWidth);
    this.viewportH = Math.max(1, target.innerHeight);

    target.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    target.addEventListener('pointerdown', this.handlePointerDown, { passive: true });
    target.addEventListener('pointerup', this.handlePointerUp, { passive: true });
    target.addEventListener('pointercancel', this.handlePointerUp, { passive: true });
    target.addEventListener('wheel', this.handleWheel, { passive: true });
  }

  resize(width: number, height: number): void {
    this.viewportW = Math.max(1, width);
    this.viewportH = Math.max(1, height);
  }

  update(dt: number): void {
    this.deltaNdc.x = this.ndc.x - this.prevNdcX;
    this.deltaNdc.y = this.ndc.y - this.prevNdcY;
    this.prevNdcX = this.ndc.x;
    this.prevNdcY = this.ndc.y;

    this.smooth.update(dt, this.ndc.x, this.ndc.y);
    this.slowSmooth.update(dt, this.ndc.x, this.ndc.y);
  }

  postUpdate(): void {
    this.wheelDelta = 0;
    this.justClicked = false;
  }

  dispose(target: Window = window): void {
    if (!this.attached) return;
    this.attached = false;
    target.removeEventListener('pointermove', this.handlePointerMove);
    target.removeEventListener('pointerdown', this.handlePointerDown);
    target.removeEventListener('pointerup', this.handlePointerUp);
    target.removeEventListener('pointercancel', this.handlePointerUp);
    target.removeEventListener('wheel', this.handleWheel);
    this.onPointerDown.clear();
    this.onPointerUp.clear();
    this.onClick.clear();
    this.onWheel.clear();
  }

  private readonly handlePointerMove = (e: PointerEvent): void => {
    this.hasMoved = true;
    this.pixel.x = e.clientX;
    this.pixel.y = e.clientY;
    this.ndc.x = (e.clientX / this.viewportW) * 2 - 1;
    this.ndc.y = -((e.clientY / this.viewportH) * 2 - 1);
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.isDown = true;
    this.downPixelX = e.clientX;
    this.downPixelY = e.clientY;
    this.downTime = performance.now();
    this.handlePointerMove(e);
    this.onPointerDown.dispatch(this.ndc.x, this.ndc.y);
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (!this.isDown) return;
    this.isDown = false;
    const dist = Math.hypot(e.clientX - this.downPixelX, e.clientY - this.downPixelY);
    const elapsed = performance.now() - this.downTime;
    if (dist < CLICK_MAX_DIST && elapsed < CLICK_MAX_TIME_MS) {
      this.justClicked = true;
      this.onClick.dispatch(this.ndc.x, this.ndc.y);
    }
    this.onPointerUp.dispatch(this.ndc.x, this.ndc.y);
  };

  private readonly handleWheel = (e: WheelEvent): void => {
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 32;
    else if (e.deltaMode === 2) dy *= this.viewportH;
    const clamped = clamp(dy, -WHEEL_CLAMP, WHEEL_CLAMP);
    this.wheelDelta += clamped;
    this.onWheel.dispatch(clamped);
  };
}
