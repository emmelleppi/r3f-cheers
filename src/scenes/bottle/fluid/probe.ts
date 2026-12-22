import type { Disposer } from '@bottle/disposer';
import {
  atomicAdd,
  atomicStore,
  Fn,
  float,
  If,
  instancedArray,
  instanceIndex,
  int,
  min,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { CELLS, cellCoord, H, ORIGIN } from './grid';
import type { FluidSolver } from './solver';

const _center = new THREE.Vector3();

/** Reads the liquid's centre of mass back to the CPU without stalling. */
export class LiquidProbe {
  readonly center = new THREE.Vector3();
  /** Liquid volume in cm³, 0 until the first result arrives. */
  volume = 0;
  /** How fast the centre of mass moves inside the bottle, cm/s. */
  speed = 0;
  /** Called when a new reading has arrived. */
  onRead: (() => void) | null = null;

  readonly passes: readonly THREE.ComputeNode[];
  private readonly sums;
  /** Reused by every reading, so none of them creates a GPU buffer. */
  private readonly readback: THREE.ReadbackBuffer;
  private last = 0;
  private busy = false;
  private disposed = false;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    solver: FluidSolver,
    disposer: Disposer
  ) {
    this.sums = disposer.buffer(instancedArray(4, 'int')).toAtomic();
    this.readback = disposer.add(new THREE.ReadbackBuffer(16));
    const clear = Fn(() => {
      atomicStore(this.sums.element(instanceIndex), int(0));
    })().compute(4) as THREE.ComputeNode;
    const add = Fn(() => {
      const i = int(instanceIndex);
      const amount = min(solver.cells.element(i).x, 1.3).mul(solver.open.element(i).w).toVar();
      If(amount.greaterThan(0.05), () => {
        const c = cellCoord(instanceIndex).toVar();
        const weight = amount.mul(64);
        atomicAdd(this.sums.element(0), int(weight));
        atomicAdd(this.sums.element(1), int(weight.mul(float(c.x).add(0.5))));
        atomicAdd(this.sums.element(2), int(weight.mul(float(c.y).add(0.5))));
        atomicAdd(this.sums.element(3), int(weight.mul(float(c.z).add(0.5))));
      });
    })().compute(CELLS) as THREE.ComputeNode;
    this.passes = [disposer.add(clear), disposer.add(add)];
  }

  /** Asks for the sums computed by the last submitted `passes`. Does nothing while one is on its way. */
  async read(): Promise<void> {
    if (this.busy || this.disposed) return;
    this.busy = true;
    await this.renderer.getArrayBufferAsync(this.sums.value, this.readback);
    if (this.disposed) return;
    const [weight, x, y, z] = new Int32Array(this.readback.buffer!) as unknown as [
      number,
      number,
      number,
      number,
    ];
    this.readback.release();
    this.busy = false;
    if (weight <= 0) return;
    this.volume = (weight / 64) * H ** 3;
    _center.copy(this.center);
    this.center
      .set(x, y, z)
      .multiplyScalar(H / weight)
      .add(ORIGIN);
    const now = performance.now();
    if (this.last > 0) {
      this.speed = (_center.distanceTo(this.center) / Math.max(8, now - this.last)) * 1000;
    }
    this.last = now;
    this.onRead?.();
  }

  dispose(): void {
    this.disposed = true;
  }
}
