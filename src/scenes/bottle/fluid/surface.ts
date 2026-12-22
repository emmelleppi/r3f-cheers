import type { Disposer } from '@bottle/disposer';
import {
  abs,
  clamp,
  Fn,
  float,
  If,
  instancedArray,
  instanceIndex,
  int,
  max,
  mix,
  Return,
  texture3D,
  textureStore,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { CELLS, cellCoord, cellIndex, H, NX, NY, NZ, onBorder, toTexture } from './grid';
import type { FluidSolver } from './solver';

/** Smooth 3D texture of the liquid for the renderer. r: fill, 0.5 at the surface. g: foam. */
export class LiquidSurface {
  private readonly map: THREE.Storage3DTexture;
  /** 0..1, averages over a longer time when the liquid is meant to be still. */
  readonly calm = uniform(0);
  readonly passes: readonly THREE.ComputeNode[];

  constructor(solver: FluidSolver, disposer: Disposer) {
    const history = disposer.buffer(instancedArray(CELLS, 'vec4'));
    this.map = disposer.add(new THREE.Storage3DTexture(NX, NY, NZ));
    this.map.format = THREE.RGBAFormat;
    this.map.type = THREE.HalfFloatType;
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.wrapS = this.map.wrapT = this.map.wrapR = THREE.ClampToEdgeWrapping;
    this.map.generateMipmaps = false;

    // Particles jitter by a fraction of a cell: follow big changes at once, small ones slowly.
    const settle = Fn(() => {
      const old = history.element(instanceIndex).toVar();
      const cell = solver.cells.element(instanceIndex).toVar();
      const next = vec4(clamp(cell.x, 0, 1.2), cell.y, 0, 0).toVar();
      const rate = clamp(
        abs(next.x.sub(old.x))
          .mul(mix(float(4), float(0.5), this.calm))
          .add(mix(float(0.12), float(0.03), this.calm)),
        0,
        1
      );
      history.element(instanceIndex).assign(mix(old, next, rate));
    })().compute(CELLS) as THREE.ComputeNode;

    const blur = Fn(() => {
      const c = cellCoord(instanceIndex).toVar();
      If(onBorder(c), () => {
        Return();
      });
      const sum = vec3(0).toVar();
      for (let z = -1; z <= 1; z++) {
        for (let y = -1; y <= 1; y++) {
          for (let x = -1; x <= 1; x++) {
            const index = cellIndex(c.x.add(x), c.y.add(y), c.z.add(z)).toVar();
            const kernel = 1 / (1 << (Math.abs(x) + Math.abs(y) + Math.abs(z)));
            const weight = solver.open.element(index).w.add(1e-4).mul(kernel).toVar();
            sum.addAssign(vec3(history.element(index).xy, 1).mul(weight));
          }
        }
      }
      const value = sum.xy.div(max(sum.z, 1e-5));
      textureStore(this.map, c, vec4(value, 0, 1)).toWriteOnly();
    })().compute(CELLS) as THREE.ComputeNode;

    this.passes = [disposer.add(settle), disposer.add(blur)];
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
