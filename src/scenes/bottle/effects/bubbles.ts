import type { Disposer } from '@bottle/disposer';
import { CELLS, cellIndex, NX, NY, NZ, toGrid } from '@bottle/fluid/grid';
import type { FluidSolver } from '@bottle/fluid/solver';
import type { LiquidSurface } from '@bottle/fluid/surface';
import { QUALITY } from '@bottle/quality';
import { createRandom } from '@bottle/random';
import { cavityNormal, glassDistances } from '@bottle/shape';
import { type BottleName, innerProfile } from '@profile';
import {
  atomicAdd,
  atomicExchange,
  atomicMax,
  clamp,
  cos,
  dot,
  Fn,
  float,
  floor,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  ivec3,
  max,
  min,
  mix,
  Return,
  sin,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import type * as THREE from 'three/webgpu';

type Vec3 = THREE.Node<'vec3'>;

/** Spots on the glass that release a steady chain of bubbles. */
const SITES = 150;
const CHAIN = 16;
/** Bubbles that appear anywhere in the liquid when the bottle is shaken. */
const LOOSE = QUALITY.looseBubbles;
const COUNT = SITES * CHAIN + LOOSE;

/** Random points on the inner wall, evenly spread by area. */
function createSites(name: BottleName): Float32Array {
  const profile = innerProfile(name).filter(([, y]) => y < 9.5);
  const result = new Float32Array(SITES * 4);
  const random = createRandom(20);
  for (let i = 0; i < SITES; ) {
    const [r, y] = profile[Math.floor(random() * profile.length)]!;
    // Most chains start low, where they are longest.
    if (random() > (r / 2.9) * (y < 2 ? 1 : 0.45)) continue;
    const a = random() * Math.PI * 2;
    result.set([r * Math.cos(a), y, r * Math.sin(a), 0.09 + random() ** 2 * 0.6], i * 4);
    i++;
  }
  return result;
}

export class Bubbles {
  /** Multiplies the number of bubbles. */
  readonly amount = uniform(1);
  /** Share of the spots that release bubbles when nobody shakes the bottle, 0..1. */
  readonly restless = uniform(1);
  /** 0 while the liquid is not simulated and cannot take in the foam of bursting bubbles. */
  readonly foaming = uniform(1);
  /** How much bubbles follow the liquid. The air just above still liquid would hold them down. */
  readonly carried = uniform(1);
  private readonly time = uniform(0);
  private readonly dt = uniform(1 / 60);

  /** xyz, radius. Radius 0 means unused. */
  private readonly bodies;
  /** xyz velocity, w seconds spent at the surface. */
  private readonly motion;
  private readonly owners;
  private readonly sites;
  /** For every cell a bubble that touches it, for the renderer. */
  readonly grid;
  readonly passes: readonly THREE.ComputeNode[];

  constructor(
    private readonly solver: FluidSolver,
    private readonly surface: LiquidSurface,
    disposer: Disposer,
    name: BottleName
  ) {
    this.sites = disposer.buffer(instancedArray(createSites(name), 'vec4'));
    this.bodies = disposer.buffer(instancedArray(COUNT, 'vec4'));
    this.motion = disposer.buffer(instancedArray(COUNT, 'vec4'));
    this.owners = disposer.buffer(instancedArray(CELLS, 'int')).toAtomic();
    this.grid = disposer.buffer(instancedArray(CELLS, 'vec4'));
    this.passes = [this.move(), this.claim(), this.publish()].map((pass) => disposer.add(pass));
  }

  setBottle(name: BottleName): void {
    this.sites.value.array.set(createSites(name));
    this.sites.value.needsUpdate = true;
    this.bodies.value.array.fill(0);
    this.bodies.value.needsUpdate = true;
  }

  private flow(p: Vec3): Vec3 {
    const c = ivec3(floor(toGrid(p))).toVar();
    const v = this.solver.velocity;
    const i = cellIndex(c.x, c.y, c.z).toVar();
    // Average of opposite faces: accurate enough for something that drifts.
    return v
      .element(i)
      .xyz.add(vec3(v.element(i.add(1)).x, v.element(i.add(NX)).y, v.element(i.add(NX * NY)).z))
      .mul(0.5);
  }

  private move(): THREE.ComputeNode {
    const sites = this.sites;
    return Fn(() => {
      const i = int(instanceIndex);
      const body = this.bodies.element(i).toVar();
      const state = this.motion.element(i).toVar();
      const seed = instanceIndex.mul(31).add(this.time.mul(60).toUint().mul(1013)).toVar();
      const roll = hash(seed).toVar();
      const fizz = this.solver.fizz;
      const active = min(this.restless.add(fizz.mul(4)), 1).toVar();

      If(body.w.lessThanEqual(0), () => {
        If(i.lessThan(SITES * CHAIN), () => {
          // Each chain takes turns: a bubble leaves the glass every `period` seconds.
          const site = sites.element(i.mod(SITES)).toVar();
          const period = site.w.div(max(this.amount.mul(fizz.mul(2).add(1)), 0.05)).mul(CHAIN);
          const turn = this.time
            .div(period)
            .add(float(i.div(SITES)).div(CHAIN))
            .add(hash(i.mod(SITES)));
          const before = turn.sub(this.dt.div(period));
          If(
            floor(turn)
              .notEqual(floor(before))
              .and(this.amount.greaterThan(0.01))
              .and(float(i.mod(SITES)).lessThan(active.mul(SITES))),
            () => {
              body.assign(vec4(site.xyz.sub(cavityNormal(site.xyz).mul(0.025)), 0.012));
            }
          );
        }).Else(() => {
          const chance = fizz
            .mul(fizz)
            .mul(1.6)
            .add(this.restless.mul(0.012))
            .mul(this.amount)
            .mul(this.dt);
          If(roll.lessThan(chance), () => {
            const a = hash(seed.add(1)).mul(Math.PI * 2);
            const r = hash(seed.add(2)).sqrt().mul(2.7);
            const p = vec3(cos(a).mul(r), hash(seed.add(3)).mul(19.5).add(0.9), sin(a).mul(r)).toVar();
            If(glassDistances(p).x.lessThan(-0.05), () => {
              body.assign(vec4(p, hash(seed.add(4)).mul(0.014).add(0.01)));
            });
          });
        });
        state.assign(vec4(0));
        If(body.w.lessThanEqual(0).or(this.surface.sample(body.xyz).x.lessThan(0.6)), () => {
          this.bodies.element(i).assign(vec4(0));
          Return();
        });
      });

      const p = body.xyz.toVar();
      const r = body.w.toVar();
      const fill = this.surface.sample(p).x.toVar();
      const weight = this.solver.gravity.length().toVar();
      const up = this.solver.gravity.negate().div(max(weight, 1)).toVar();
      const size = hash(i).mul(0.045).add(0.028);
      r.assign(min(r.add(this.dt.mul(fizz.mul(0.04).add(0.022))), size));

      const floating = fill.lessThan(0.62).toVar();
      const rise = r.mul(230).mul(min(weight.div(250), 3));
      const wobble = vec3(
        sin(this.time.mul(17).add(hash(i).mul(40))),
        0,
        cos(this.time.mul(14).add(hash(i.add(9)).mul(40)))
      ).mul(r.mul(28));
      const drift = this.flow(p).mul(this.carried).add(wobble).toVar();
      // At the surface a bubble stops rising and rides just below it.
      const lift = floating.select(clamp(fill.sub(0.56).mul(60), -6, 4), rise);
      state.xyz.assign(mix(state.xyz, drift.add(up.mul(lift)), min(this.dt.mul(18), 1)));
      p.addAssign(state.xyz.mul(this.dt));

      const wall = glassDistances(p).x.add(r).toVar();
      If(wall.greaterThan(0), () => {
        const n = cavityNormal(p).toVar();
        p.subAssign(n.mul(wall));
        state.xyz.subAssign(n.mul(max(dot(state.xyz, n), 0)));
      });

      If(floating, () => {
        state.w.addAssign(this.dt);
        const life = hash(i.add(77)).pow(3).mul(5).add(0.12);
        If(state.w.greaterThan(life).or(fill.lessThan(0.3)), () => {
          // It bursts, and leaves some foam behind.
          const c = ivec3(floor(toGrid(p.sub(up.mul(0.1))))).toVar();
          atomicAdd(
            this.solver.foamSource.element(cellIndex(c.x, c.y, c.z)),
            int(r.mul(r).mul(this.foaming).mul(4.2e6))
          );
          r.assign(0);
        });
      }).Else(() => {
        state.w.assign(0);
      });
      this.bodies.element(i).assign(vec4(p, r));
      this.motion.element(i).assign(state);
    })().compute(COUNT) as THREE.ComputeNode;
  }

  /** Every bubble claims the cells its bounding box overlaps. */
  private claim(): THREE.ComputeNode {
    return Fn(() => {
      const body = this.bodies.element(instanceIndex).toVar();
      If(body.w.lessThanEqual(0), () => {
        Return();
      });
      const low = ivec3(floor(toGrid(body.xyz.sub(body.w)))).toVar();
      const high = ivec3(floor(toGrid(body.xyz.add(body.w)))).toVar();
      const limit = ivec3(NX - 1, NY - 1, NZ - 1);
      for (let k = 0; k < 8; k++) {
        const x = k & 1 ? high.x : low.x;
        const y = k & 2 ? high.y : low.y;
        const z = k & 4 ? high.z : low.z;
        const valid = x
          .greaterThan(0)
          .and(y.greaterThan(0))
          .and(z.greaterThan(0))
          .and(x.lessThan(limit.x))
          .and(y.lessThan(limit.y))
          .and(z.lessThan(limit.z));
        If(valid, () => {
          // Larger bubbles win the cell.
          atomicMax(
            this.owners.element(cellIndex(x, y, z)),
            int(body.w.mul(1000)).mul(COUNT).add(int(instanceIndex))
          );
        });
      }
    })().compute(COUNT) as THREE.ComputeNode;
  }

  private publish(): THREE.ComputeNode {
    return Fn(() => {
      const owner = int(atomicExchange(this.owners.element(instanceIndex), int(0))).toVar();
      this.grid
        .element(instanceIndex)
        .assign(owner.greaterThan(0).select(this.bodies.element(owner.mod(COUNT)), vec4(0)));
    })().compute(CELLS) as THREE.ComputeNode;
  }

  prepare(delta: number): void {
    this.dt.value = Math.min(delta, 1 / 30);
    this.time.value += this.dt.value;
  }
}
