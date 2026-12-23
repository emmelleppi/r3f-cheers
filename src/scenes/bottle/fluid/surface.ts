import type { Disposer } from '@bottle/disposer';
import { smoothNoise } from '@bottle/materials/noise';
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
  smoothstep,
  texture3D,
  textureStore,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { CELLS, cellCoord, cellIndex, H, NX, NY, NZ, onBorder, origin, toTexture } from './grid';
import type { FluidSolver } from './solver';

/** Smooth 3D texture for the renderer. R: fill, 0.5 at the surface. G: foam. B: suspended dye. */
export class LiquidSurface {
  private readonly map: THREE.Storage3DTexture;
  /** 0..1, averages over a longer time when the liquid is meant to be still. */
  readonly calm = uniform(0);
  private readonly drift = uniform(new THREE.Vector3());
  private readonly rise = uniform(new THREE.Vector3());
  private readonly dt = uniform(0);
  /** Negative for a clear liquid, zero to start with a fresh pattern. */
  private readonly retain = uniform(-1);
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
      const value = mix(old, next, rate).toVar();
      value.z.assign(0);
      // Transport a passive dye in Slurm. Read last frame's texture here, before
      // the blur pass replaces it. Velocity lives on the six faces of the cell.
      If(this.retain.greaterThanEqual(0).and(cell.x.greaterThan(0.05)), () => {
        const i = int(instanceIndex);
        const p = vec3(cellCoord(instanceIndex)).add(0.5).mul(H).add(origin).toVar();
        const opposite = vec3(
          solver.velocity.element(i.add(1)).x,
          solver.velocity.element(i.add(NX)).y,
          solver.velocity.element(i.add(NX * NY)).z
        );
        // The bright syrup also rises through darker regions as bubbles form.
        const lift = smoothstep(-0.15, 0.2, old.z);
        const step = solver.velocity
          .element(i)
          .xyz.add(opposite)
          .mul(0.5)
          .mul(this.dt)
          .add(this.rise.mul(lift));
        const source = this.sample(p.sub(step)).toVar();
        // Renew detail lost to interpolation, and seed newly wetted cells.
        const keep = this.retain.mul(smoothstep(0.1, 0.55, source.x));
        value.z.assign(mix(this.clouds(p), source.z, keep));
      });
      history.element(instanceIndex).assign(value);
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
      // Blurring dye every frame would erase the swirls in a few steps.
      textureStore(this.map, c, vec4(value, history.element(instanceIndex).z, 1)).toWriteOnly();
    })().compute(CELLS) as THREE.ComputeNode;

    this.passes = [disposer.add(settle), disposer.add(blur)];
  }

  prepare(delta: number, dye: boolean, reset = false): void {
    this.dt.value = delta;
    if (!dye) this.retain.value = -1;
    else this.retain.value = reset || this.retain.value < 0 ? 0 : Math.exp(-0.85 * delta);
  }

  // Carry the source of fresh detail too. Otherwise diffusion constantly restores
  // the same bright spots, particularly against the nearly stationary side wall.
  driftClouds(dt: number, up: THREE.Vector4, agitation: number): void {
    const height = (0.44 + 3 * agitation) * dt;
    const rise = this.rise.value.set(up.x * height, up.y * height, up.z * height);
    const drift = this.drift.value;
    drift.x += 0.06 * dt - 0.62 * rise.x;
    drift.y -= 0.45 * rise.y;
    drift.z += 0.05 * dt - 0.62 * rise.z;
  }

  clouds(p: THREE.Node<'vec3'>) {
    return smoothNoise(p.mul(vec3(0.62, 0.45, 0.62)).add(this.drift));
  }

  sample = (p: THREE.Node<'vec3'>): THREE.Node<'vec3'> =>
    texture3D(this.map, toTexture(p)).level(int(0)).xyz as unknown as THREE.Node<'vec3'>;

  /** Points out of the liquid. */
  normal = Fn(([p]: [THREE.Node<'vec3'>]) => {
    const e = H * 0.9;
    const d = (x: number, y: number, z: number) =>
      this.sample(p.sub(vec3(x, y, z))).x.sub(this.sample(p.add(vec3(x, y, z))).x);
    return vec3(d(e, 0, 0), d(0, e, 0).add(float(1e-6)), d(0, 0, e)).normalize();
  });
}
