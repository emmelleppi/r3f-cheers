import * as THREE from 'three/webgpu';
import {
  Fn, If, Return, abs, clamp, float, instanceIndex, instancedArray, int, max, mix, texture3D, textureStore, vec3, vec4,
} from 'three/tsl';
import { CELLS, H, NX, NY, NZ, cellCoord, cellIndex, onBorder, toTexture } from './grid';
import type { FluidSolver } from './solver';

/** Smooth 3D texture of the liquid for the renderer. r: fill, 0.5 at the surface. g: foam. */
export class LiquidSurface {
  private readonly map: THREE.Storage3DTexture;
  private readonly history = instancedArray(CELLS, 'vec4');
  private readonly passes: THREE.ComputeNode[];

  constructor(private readonly renderer: THREE.WebGPURenderer, solver: FluidSolver) {
    this.map = new THREE.Storage3DTexture(NX, NY, NZ);
    this.map.format = THREE.RGBAFormat;
    this.map.type = THREE.HalfFloatType;
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.wrapS = this.map.wrapT = this.map.wrapR = THREE.ClampToEdgeWrapping;
    this.map.generateMipmaps = false;

    // Particles jitter by a fraction of a cell: follow big changes at once, small ones slowly.
    const settle = Fn(() => {
      const old = this.history.element(instanceIndex).toVar();
      const cell = solver.cells.element(instanceIndex).toVar();
      const next = vec4(clamp(cell.x, 0, 1.2), cell.y, 0, 0).toVar();
      const rate = clamp(abs(next.x.sub(old.x)).mul(4).add(0.12), 0, 1);
      this.history.element(instanceIndex).assign(mix(old, next, rate));
    })().compute(CELLS) as THREE.ComputeNode;

    const blur = Fn(() => {
      const c = cellCoord(instanceIndex).toVar();
      If(onBorder(c), () => { Return(); });
      const sum = vec3(0).toVar();
      for (let z = -1; z <= 1; z++) {
        for (let y = -1; y <= 1; y++) {
          for (let x = -1; x <= 1; x++) {
            const index = cellIndex(c.x.add(x), c.y.add(y), c.z.add(z)).toVar();
            const kernel = 1 / (1 << (Math.abs(x) + Math.abs(y) + Math.abs(z)));
            const weight = solver.open.element(index).w.add(1e-4).mul(kernel).toVar();
            sum.addAssign(vec3(this.history.element(index).xy, 1).mul(weight));
          }
        }
      }
      const value = sum.xy.div(max(sum.z, 1e-5));
      textureStore(this.map, c, vec4(value, 0, 1)).toWriteOnly();
    })().compute(CELLS) as THREE.ComputeNode;

    this.passes = [settle, blur];
  }

  update(): void {
    this.renderer.compute(this.passes);
  }

  /** x: fill, y: foam at a point in the bottle's frame. */
  sample = (p: THREE.Node<'vec3'>): THREE.Node<'vec2'> =>
    texture3D(this.map, toTexture(p)).level(int(0)).xy as unknown as THREE.Node<'vec2'>;

  /** Points out of the liquid. */
  normal = Fn(([p]: [THREE.Node<'vec3'>]) => {
    const e = H * 0.9;
    const d = (x: number, y: number, z: number) =>
      this.sample(p.sub(vec3(x, y, z))).x.sub(this.sample(p.add(vec3(x, y, z))).x);
    return vec3(d(e, 0, 0), d(0, e, 0).add(float(1e-6)), d(0, 0, e)).normalize();
  });
}
