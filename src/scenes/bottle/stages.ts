import type { ProfileStage } from '@core/Types';
import type * as THREE from 'three/webgpu';

/** Compute passes that run together, every frame or once every few frames. */
export class ComputeStage implements ProfileStage {
  enabled = true;
  /** Runs in one frame, on average. */
  perFrame: number;
  /** Seconds since the last run. */
  elapsed = 0;
  /** Refresh a map after its source data changed, regardless of the staggered schedule. */
  dirty = false;

  /** `offset` spreads the stages that run every few frames over different frames. */
  constructor(
    readonly id: string,
    readonly label: string,
    readonly passes: readonly THREE.ComputeNode[],
    private readonly renderer: THREE.WebGPURenderer,
    private readonly every = 1,
    private readonly offset = 0
  ) {
    this.perFrame = 1 / every;
  }

  /** Whether it runs in this frame. When it does, `elapsed` covers all the time since the last run. */
  isDue(tick: number, delta: number): boolean {
    this.elapsed += delta;
    if (!this.enabled || (!this.dirty && tick % this.every !== this.offset % this.every)) return false;
    this.dirty = false;
    return true;
  }

  submit(): void {
    this.renderer.compute(this.passes as THREE.ComputeNode[]);
  }
}

/** A render that can be measured and skipped. */
export class RenderStage implements ProfileStage {
  enabled = true;
  readonly perFrame = 1;

  constructor(
    readonly id: string,
    readonly label: string,
    readonly submit: () => void
  ) {}
}
