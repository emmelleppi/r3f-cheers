import * as THREE from 'three/webgpu';
import { Fn, If, atomicAdd, atomicStore, float, instanceIndex, instancedArray, int, min } from 'three/tsl';
import { CELLS, H, ORIGIN, cellCoord } from './grid';
import type { FluidSolver } from './solver';

/** Reads the liquid's centre of mass back to the CPU without stalling. */
export class LiquidProbe {
  readonly center = new THREE.Vector3();
  /** Liquid volume in cm³, 0 until the first result arrives. */
  volume = 0;
  /** How fast the centre of mass moves inside the bottle, cm/s. */
  speed = 0;
  private last = 0;

  private readonly sums = instancedArray(4, 'int').toAtomic();
  private readonly passes: THREE.ComputeNode[];
  private busy = false;

  constructor(private readonly renderer: THREE.WebGPURenderer, solver: FluidSolver) {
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
    this.passes = [clear, add];
  }

  async update(): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    this.renderer.compute(this.passes);
    const data = new Int32Array((await this.renderer.getArrayBufferAsync(this.sums.value)) as ArrayBuffer);
    this.busy = false;
    const weight = data[0]!;
    if (weight <= 0) return false;
    this.volume = (weight / 64) * H ** 3;
    const before = this.center.clone();
    this.center.set(data[1]!, data[2]!, data[3]!).divideScalar(weight).multiplyScalar(H).add(ORIGIN);
    const now = performance.now();
    if (this.last > 0) this.speed = (before.distanceTo(this.center) / Math.max(8, now - this.last)) * 1000;
    this.last = now;
    return true;
  }
}
