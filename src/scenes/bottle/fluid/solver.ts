import type { Disposer } from '@bottle/disposer';
import type { FrameMotion } from '@bottle/physics/world';
import { cavityNormal, glassDistances } from '@bottle/shape';
import {
  abs,
  atomicAdd,
  atomicExchange,
  atomicLoad,
  clamp,
  cross,
  dot,
  exp,
  Fn,
  float,
  floor,
  fract,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  ivec3,
  Loop,
  max,
  min,
  mix,
  pow,
  Return,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Fill } from './fill';
import { CELLS, cellCoord, cellIndex, H, NX, NY, NZ, ORIGIN, onBorder, toGrid } from './grid';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
type IVec3 = THREE.Node<'ivec3'>;

const FIXED = 1 << 14;
/** Constants that count what is in one cell were tuned with cells of this size, cm. */
const TUNED_H = 0.16;
const LAYER_FIXED = 1 << 10;
const SLOTS = 8;
const AXES = ['x', 'y', 'z'] as const;
const CORNERS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1, (i >> 1) & 1, i >> 2] as const);
/** Where each velocity component lives inside its cell. */
const FACE = [vec3(0, 0.5, 0.5), vec3(0.5, 0, 0.5), vec3(0.5, 0.5, 0)];

const unit = (axis: number) => ivec3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0);

/** How much more room foam takes than the liquid it is made of. */
export const FOAM_SWELL = 1.5;

export interface SolverOptions {
  particlesPerCell: number;
  pressureIterations: number;
}

/**
 * Incompressible liquid in the bottle's own frame of reference.
 * APIC particles, staggered grid, pressure projection with cut cells at the glass
 * and a ghost-fluid free surface.
 */
export class FluidSolver {
  readonly count: number;

  /** xyz position in the bottle's frame, w foam amount. */
  readonly positions;
  readonly velocities;
  /** Staggered velocity, w is a bit mask of the components that are known. */
  readonly velocity;
  /** x fill (1 = full of liquid), y foam, z shear, w right-hand side of the pressure solve. */
  readonly cells;
  /** Static, see buildOpenness. */
  readonly open;
  /** Foam released into a cell by bursting bubbles, fixed point. */
  readonly foamSource;

  readonly dt = uniform(1 / 120);
  readonly gravity = uniform(new THREE.Vector3(0, -250, 0));
  readonly spin = uniform(new THREE.Vector3());
  readonly spinRate = uniform(new THREE.Vector3());
  /** How quickly sloshing dies out, 1/s. Stands in for the friction at the glass. */
  readonly drag = uniform(0.7);
  /** 0 = water, 1 = syrup, which does not swirl or splash. */
  readonly thickness = uniform(0);
  private readonly tick = uniform(0);
  readonly foamAmount = uniform(1);
  /** How quickly foam disappears where the head meets the liquid and the air, 1/s. */
  readonly foamCollapse = uniform(0);
  /** 1 while there is room for more foam, 0 when the drink cannot make any more. */
  readonly foamRoom = uniform(1);
  /** Foam that forms at the top on its own, 1/s, while the head is thinner than it should be. */
  readonly foamFeed = uniform(0);
  /** 0..1, how much gas shaking has freed. */
  readonly fizz = uniform(0);

  private readonly affine;
  private readonly accumulator;
  private readonly scratch;
  /** Always 0 in cells without liquid. */
  private readonly pressure;
  /** 1 / diagonal of each row of the pressure system, 0 in cells without liquid. */
  private readonly inverse;
  private readonly restDensity: number;
  private readonly layerSums;
  private readonly layers;
  /** Every pass of one step, in order. */
  readonly passes: readonly THREE.ComputeNode[];

  constructor(options: SolverOptions, disposer: Disposer, { seeds, open }: Fill) {
    this.count = seeds.length / 4;
    this.restDensity = options.particlesPerCell;

    const buffer = disposer.buffer.bind(disposer);
    this.positions = buffer(instancedArray(seeds, 'vec4'));
    this.velocities = buffer(instancedArray(this.count, 'vec4'));
    this.affine = buffer(instancedArray(this.count * 3, 'vec4'));
    this.accumulator = buffer(instancedArray(CELLS * SLOTS, 'int')).toAtomic();
    this.foamSource = buffer(instancedArray(CELLS, 'int')).toAtomic();
    this.velocity = buffer(instancedArray(CELLS, 'vec4'));
    this.scratch = buffer(instancedArray(CELLS, 'vec4'));
    this.cells = buffer(instancedArray(CELLS, 'vec4'));
    this.pressure = buffer(instancedArray(CELLS, 'float'));
    this.inverse = buffer(instancedArray(CELLS, 'float'));
    this.open = buffer(instancedArray(open, 'vec4'));
    this.layerSums = buffer(instancedArray(NY * 3, 'int')).toAtomic();
    this.layers = buffer(instancedArray(NY, 'vec4'));

    const before = [
      this.particlesToGrid(),
      this.gather(),
      this.measure(),
      this.divergence(),
      this.invertDiagonal(),
    ];
    const sweep = [this.relax(0), this.relax(1)];
    const columns = [this.sumLayers(), this.solveLayers(), this.applyLayers()];
    const after = [
      this.project(),
      this.extrapolate(this.velocity, this.scratch),
      this.extrapolate(this.scratch, this.velocity),
      this.gridToParticles(),
    ];
    const solve: THREE.ComputeNode[] = [];
    for (let i = 0; i < options.pressureIterations; i++) {
      if (i % 6 === 0) solve.push(...columns);
      solve.push(...sweep);
    }
    this.passes = [...before, ...solve, ...after];
    for (const pass of [...before, ...columns, ...sweep, ...after]) disposer.add(pass);
  }

  refill({ seeds, open }: Fill): void {
    this.positions.value.array.set(seeds);
    this.positions.value.needsUpdate = true;
    this.open.value.array.set(open);
    this.open.value.needsUpdate = true;
    for (const { value } of [this.velocities, this.affine, this.pressure, this.foamSource]) {
      value.array.fill(0);
      value.needsUpdate = true;
    }
  }

  setMotion(motion: FrameMotion): void {
    // Beyond this the pressure solve cannot keep up and the liquid would lose volume.
    this.gravity.value.copy(motion.gravity).clampLength(0, 2200);
    this.spin.value.copy(motion.angularVelocity).clampLength(0, 16);
    this.spinRate.value.copy(motion.angularAcceleration).clampLength(0, 350);
  }

  /** Sets how long the next step is. Its passes are submitted by the caller. */
  prepare(seconds: number): void {
    this.dt.value = seconds;
    this.tick.value = (this.tick.value + 1) % 4096;
  }

  /** Calls `visit` for the 8 grid samples around a point given in cells. */
  private corners(
    grid: Vec3,
    offset: Vec3,
    visit: (index: THREE.Node<'int'>, weight: Float, delta: Vec3, gradient: Vec3) => void
  ): void {
    const q = grid.sub(offset).toVar();
    const base = ivec3(floor(q)).toVar();
    const f = fract(q).toVar();
    for (const [i, j, k] of CORNERS) {
      const w = vec3(
        i ? f.x : f.x.oneMinus(),
        j ? f.y : f.y.oneMinus(),
        k ? f.z : f.z.oneMinus()
      ).toVar();
      const gradient = vec3(
        w.y.mul(w.z).mul(i ? 1 : -1),
        w.x.mul(w.z).mul(j ? 1 : -1),
        w.x.mul(w.y).mul(k ? 1 : -1)
      );
      visit(
        cellIndex(base.x.add(i), base.y.add(j), base.z.add(k)),
        w.x.mul(w.y).mul(w.z),
        vec3(i, j, k).sub(f).mul(H),
        gradient.div(H)
      );
    }
  }

  private particlesToGrid(): THREE.ComputeNode {
    return Fn(() => {
      const particle = this.positions.element(instanceIndex).toVar();
      const p = particle.xyz;
      const foam = particle.w;
      const v = this.velocities.element(instanceIndex).xyz.toVar();

      // The bottle's motion shows up as fictitious forces.
      const force = this.gravity
        .sub(cross(this.spinRate, p))
        .sub(cross(this.spin, cross(this.spin, p)))
        .sub(cross(this.spin, v).mul(2));
      // Foam is lighter than the liquid around it and rises.
      const lift = this.gravity.mul(foam.mul(foam.mul(0.35).add(0.3)).negate());
      v.addAssign(force.add(lift).mul(this.dt));

      const grid = toGrid(p).toVar();
      AXES.forEach((axis, a) => {
        const c = this.affine.element(instanceIndex.mul(3).add(a)).xyz.toVar();
        this.corners(grid, FACE[a]!, (index, weight, delta) => {
          const slot = index.mul(SLOTS).add(a * 2);
          const momentum = v[axis].add(dot(c, delta)).mul(weight);
          atomicAdd(this.accumulator.element(slot), int(momentum.mul(FIXED)));
          atomicAdd(this.accumulator.element(slot.add(1)), int(weight.mul(FIXED)));
        });
      });

      // Foamy liquid takes more room, so the level rises as the head builds up.
      const volume = foam.mul(FOAM_SWELL).add(1);
      this.corners(grid, vec3(0.5), (index, weight) => {
        const slot = index.mul(SLOTS).add(6);
        const share = weight.mul(volume);
        atomicAdd(this.accumulator.element(slot), int(share.mul(FIXED)));
        atomicAdd(this.accumulator.element(slot.add(1)), int(share.mul(foam).mul(FIXED)));
      });
    })().compute(this.count) as THREE.ComputeNode;
  }

  /** Turns the sums into velocities and clears them for the next step. */
  private gather(): THREE.ComputeNode {
    return Fn(() => {
      const i = int(instanceIndex);
      const take = (slot: number) =>
        float(atomicExchange(this.accumulator.element(i.mul(SLOTS).add(slot)), int(0))).div(FIXED);
      const known = float(0).toVar();
      const v = vec3(0).toVar();
      AXES.forEach((axis, a) => {
        const momentum = take(a * 2).toVar();
        const weight = take(a * 2 + 1).toVar();
        If(weight.greaterThan(1e-3), () => {
          v[axis].assign(momentum.div(weight));
          known.addAssign(1 << a);
        });
      });
      const mass = take(6).toVar();
      const foam = take(7).toVar();
      const burst = float(atomicExchange(this.foamSource.element(i), int(0)));
      atomicAdd(this.foamSource.element(i), int(burst.mul(pow(float(0.9), this.dt.mul(120)))));
      this.velocity.element(i).assign(vec4(v, known));
      // Borrowed until the velocities are extrapolated.
      this.scratch.element(i).assign(vec4(mass.div(this.restDensity), foam.div(max(mass, 1e-4)), 0, 0));
    })().compute(CELLS) as THREE.ComputeNode;
  }

  /**
   * Decides how full every cell is. Cells squeezed against the glass hold a handful of
   * particles, too few to judge on their own: one read as air would open a hole in the
   * pressure field. So the fill is averaged with the neighbours, by open volume.
   */
  private measure(): THREE.ComputeNode {
    return Fn(() => {
      const c = cellCoord(instanceIndex).toVar();
      const i = int(instanceIndex);
      If(onBorder(c), () => {
        this.cells.element(i).assign(vec4(0));
        Return();
      });
      const raw = this.scratch.element(i).toVar();
      const room = this.open.element(i).w.toVar();
      const mass = raw.x.mul(2).toVar();
      const space = room.mul(2).toVar();
      for (let a = 0; a < 3; a++) {
        for (const n of [c.add(unit(a)), c.sub(unit(a))]) {
          const other = cellIndex(n.x, n.y, n.z).toVar();
          mass.addAssign(this.scratch.element(other).x);
          space.addAssign(this.open.element(other).w);
        }
      }
      const average = mass.div(max(space, 0.3));
      const own = raw.x.div(max(room, 0.3));
      this.cells
        .element(i)
        .assign(vec4(average, raw.y, mix(average, own, smoothstep(0.3, 0.8, room)), 0));
    })().compute(CELLS) as THREE.ComputeNode;
  }

  private readonly isLiquid = (cell: Vec4, open: Vec4) =>
    cell.x.greaterThan(0.5).and(open.w.greaterThan(0.02));

  private divergence(): THREE.ComputeNode {
    return Fn(() => {
      const c = cellCoord(instanceIndex).toVar();
      If(onBorder(c), () => {
        Return();
      });
      const i = int(instanceIndex);
      const cell = this.cells.element(i).toVar();
      const open = this.open.element(i).toVar();
      If(this.isLiquid(cell, open).not(), () => {
        this.pressure.element(i).assign(0);
        this.inverse.element(i).assign(0);
        Return();
      });

      const here = this.velocity.element(i).toVar();
      const total = float(0).toVar();
      const shear = float(0).toVar();
      const emptiest = float(1).toVar();
      AXES.forEach((axis, a) => {
        const n = c.add(unit(a));
        const next = cellIndex(n.x, n.y, n.z).toVar();
        const m = c.sub(unit(a));
        const previous = cellIndex(m.x, m.y, m.z).toVar();
        const ahead = this.velocity.element(next)[axis].toVar();
        total.addAssign(ahead.mul(this.open.element(next)[axis]).sub(here[axis].mul(open[axis])));
        shear.addAssign(abs(ahead.sub(here[axis])));
        emptiest.assign(
          min(
            emptiest,
            min(
              mix(float(1), this.cells.element(next).x, this.open.element(next)[axis]),
              mix(float(1), this.cells.element(previous).x, open[axis])
            )
          )
        );
      });

      // Particles drift together or apart over time. Asking for a little extra outflow
      // where they are crowded, and inflow where they are sparse, keeps the volume right.
      const crowded = clamp(cell.z.sub(1.02), 0, 6);
      const sparse = clamp(cell.z.sub(0.97), -0.25, 0).mul(smoothstep(0.7, 0.85, emptiest));
      const correction = crowded
        .add(sparse)
        .mul(H * 0.12)
        .div(this.dt)
        .mul(open.w)
        .toVar();
      this.cells.element(i).z.assign(shear);
      this.cells.element(i).w.assign(total.sub(correction));
    })().compute(CELLS) as THREE.ComputeNode;
  }

  /** Distance, in cells, from a liquid cell's centre to the surface before an air cell. */
  private readonly surfaceGap = (liquid: Float, air: Float) =>
    clamp(liquid.sub(0.5).div(max(liquid.sub(air), 1e-3)), 0.2, 1);

  /**
   * The row of the pressure system for one liquid cell: calls `visit` with each face's
   * open area, divided by the distance to the surface when there is air behind it.
   */
  private row(
    c: IVec3,
    i: THREE.Node<'int'>,
    fill: Float,
    visit: (
      neighbour: THREE.Node<'int'>,
      wet: THREE.Node<'bool'>,
      area: Float,
      axis: number,
      side: 1 | -1
    ) => void
  ): void {
    const face = (n: THREE.Node<'int'>, area: Float, axis: number, side: 1 | -1) => {
      const other = this.cells.element(n).x.toVar();
      const wet = other.greaterThan(0.5).toVar();
      visit(n, wet, wet.select(area, area.div(this.surfaceGap(fill, other))).toVar(), axis, side);
    };
    AXES.forEach((axis, a) => {
      const n = c.add(unit(a));
      const next = cellIndex(n.x, n.y, n.z).toVar();
      const m = c.sub(unit(a));
      face(next, this.open.element(next)[axis].toVar(), a, 1);
      face(cellIndex(m.x, m.y, m.z).toVar(), this.open.element(i)[axis].toVar(), a, -1);
    });
  }

  private invertDiagonal(): THREE.ComputeNode {
    return Fn(() => {
      const c = cellCoord(instanceIndex).toVar();
      If(onBorder(c), () => {
        Return();
      });
      const i = int(instanceIndex);
      const cell = this.cells.element(i).toVar();
      const diagonal = float(0).toVar();
      If(this.isLiquid(cell, this.open.element(i)), () => {
        this.row(c, i, cell.x, (_n, _wet, area) => {
          diagonal.addAssign(area);
        });
      });
      this.inverse.element(i).assign(diagonal.greaterThan(1e-3).select(diagonal.reciprocal(), float(0)));
    })().compute(CELLS) as THREE.ComputeNode;
  }

  /** One half of a red-black over-relaxed sweep. Visits only the cells of its colour. */
  private relax(parity: 0 | 1): THREE.ComputeNode {
    return Fn(() => {
      const half = int(instanceIndex);
      const y = half
        .div(NX / 2)
        .mod(NY)
        .toVar();
      const z = half.div((NX / 2) * NY).toVar();
      const x = half
        .mod(NX / 2)
        .mul(2)
        .add(y.add(z).add(parity).bitAnd(1));
      const i = cellIndex(x, y, z).toVar();
      const inverse = this.inverse.element(i).toVar();
      If(inverse.equal(0), () => {
        Return();
      });

      const p = this.pressure;
      const right = i.add(1).toVar();
      const up = i.add(NX).toVar();
      const front = i.add(NX * NY).toVar();
      const open = this.open.element(i).toVar();
      const sum = p
        .element(i.sub(1))
        .mul(open.x)
        .add(p.element(i.sub(NX)).mul(open.y))
        .add(p.element(i.sub(NX * NY)).mul(open.z))
        .add(p.element(right).mul(this.open.element(right).x))
        .add(p.element(up).mul(this.open.element(up).y))
        .add(p.element(front).mul(this.open.element(front).z));
      const solved = sum.sub(this.cells.element(i).w).mul(inverse);
      p.element(i).assign(mix(p.element(i), solved, 1.8));
    })().compute(CELLS / 2) as THREE.ComputeNode;
  }

  /**
   * Relaxation moves information a couple of cells per sweep, far too slow for a column
   * a hundred cells tall. These three passes solve exactly for one pressure offset per
   * horizontal layer (a tridiagonal system), which removes the slow part of the error.
   */
  private sumLayers(): THREE.ComputeNode {
    return Fn(() => {
      const c = cellCoord(instanceIndex).toVar();
      If(onBorder(c), () => {
        Return();
      });
      const i = int(instanceIndex);
      const cell = this.cells.element(i).toVar();
      If(this.isLiquid(cell, this.open.element(i)).not(), () => {
        Return();
      });

      const p = this.pressure.element(i).toVar();
      const residual = cell.w.negate().toVar();
      const toAir = float(0).toVar();
      const above = float(0).toVar();
      this.row(c, i, cell.x, (n, wet, area, axis, side) => {
        residual.addAssign(wet.select(this.pressure.element(n), float(0)).sub(p).mul(area));
        toAir.addAssign(wet.select(float(0), area));
        if (axis === 1 && side === 1) above.assign(wet.select(area, float(0)));
      });
      const slot = c.y.mul(3).toVar();
      atomicAdd(this.layerSums.element(slot), int(residual.mul(LAYER_FIXED)));
      atomicAdd(this.layerSums.element(slot.add(1)), int(toAir.mul(LAYER_FIXED)));
      atomicAdd(this.layerSums.element(slot.add(2)), int(above.mul(LAYER_FIXED)));
    })().compute(CELLS) as THREE.ComputeNode;
  }

  private solveLayers(): THREE.ComputeNode {
    return Fn(() => {
      // Thomas algorithm in a single invocation. layers: x = c', y = d', then z = solution.
      const below = float(0).toVar();
      const ratio = float(0).toVar();
      const carried = float(0).toVar();
      Loop(NY, ({ i }) => {
        const take = (k: number) =>
          float(atomicExchange(this.layerSums.element(int(i).mul(3).add(k)), int(0))).div(LAYER_FIXED);
        const residual = take(0).toVar();
        const toAir = take(1).toVar();
        const above = take(2).toVar();
        const pivot = toAir.add(above).add(below).sub(below.mul(ratio)).toVar();
        If(pivot.greaterThan(1e-2), () => {
          carried.assign(residual.add(below.mul(carried)).div(pivot));
          ratio.assign(above.div(pivot));
        }).Else(() => {
          carried.assign(0);
          ratio.assign(0);
        });
        this.layers.element(i).assign(vec4(ratio, carried, 0, 0));
        below.assign(above);
      });
      const solution = float(0).toVar();
      Loop(NY, ({ i }) => {
        const j = int(NY - 1)
          .sub(int(i))
          .toVar();
        const row = this.layers.element(j).toVar();
        solution.assign(row.y.add(row.x.mul(solution)));
        this.layers.element(j).z.assign(solution);
      });
    })().compute(1, [1]) as THREE.ComputeNode;
  }

  private applyLayers(): THREE.ComputeNode {
    return Fn(() => {
      const i = int(instanceIndex);
      If(this.isLiquid(this.cells.element(i), this.open.element(i)), () => {
        this.pressure.element(i).addAssign(this.layers.element(cellCoord(instanceIndex).y).z);
      });
    })().compute(CELLS) as THREE.ComputeNode;
  }

  /** Subtracts the pressure gradient so that the flow neither compresses nor enters the glass. */
  private project(): THREE.ComputeNode {
    return Fn(() => {
      const c = cellCoord(instanceIndex).toVar();
      If(onBorder(c), () => {
        Return();
      });
      const i = int(instanceIndex);
      const v = this.velocity.element(i).toVar();
      const open = this.open.element(i).toVar();
      const fill = this.cells.element(i).x.toVar();
      const wet = fill.greaterThan(0.5).toVar();
      const p = this.pressure.element(i).toVar();
      const known = int(v.w).toVar();
      const mask = float(0).toVar();
      AXES.forEach((axis, a) => {
        const m = c.sub(unit(a));
        const previous = cellIndex(m.x, m.y, m.z).toVar();
        const otherFill = this.cells.element(previous).x.toVar();
        const otherWet = otherFill.greaterThan(0.5).toVar();
        If(open[axis].greaterThan(0).and(wet.or(otherWet).or(known.bitAnd(1 << a).notEqual(0))), () => {
          const difference = p.sub(this.pressure.element(previous)).toVar();
          If(wet.and(otherWet.not()), () => {
            difference.divAssign(this.surfaceGap(fill, otherFill));
          }).ElseIf(otherWet.and(wet.not()), () => {
            difference.divAssign(this.surfaceGap(otherFill, fill));
          });
          v[axis].subAssign(difference);
          mask.addAssign(1 << a);
        }).Else(() => {
          v[axis].assign(0);
        });
      });
      this.velocity.element(i).assign(vec4(v.xyz, mask));
    })().compute(CELLS) as THREE.ComputeNode;
  }

  /** Extends known velocities by one cell, so particles near the edges read sensible values. */
  private extrapolate(from: typeof this.velocity, to: typeof this.velocity): THREE.ComputeNode {
    return Fn(() => {
      const c = cellCoord(instanceIndex).toVar();
      const i = int(instanceIndex);
      const v = from.element(i).toVar();
      const known = int(v.w).toVar();
      If(onBorder(c).not().and(known.notEqual(7)), () => {
        const sum = vec3(0).toVar();
        const weight = vec3(0).toVar();
        for (let a = 0; a < 3; a++) {
          for (const n of [c.add(unit(a)), c.sub(unit(a))]) {
            const other = from.element(cellIndex(n.x, n.y, n.z)).toVar();
            const bits = int(other.w).toVar();
            AXES.forEach((axis, b) => {
              const has = float(bits.shiftRight(b).bitAnd(1)).toVar();
              sum[axis].addAssign(other[axis].mul(has));
              weight[axis].addAssign(has);
            });
          }
        }
        AXES.forEach((axis, b) => {
          If(
            known
              .bitAnd(1 << b)
              .equal(0)
              .and(weight[axis].greaterThan(0)),
            () => {
              v[axis].assign(sum[axis].div(weight[axis]));
              v.w.addAssign(1 << b);
            }
          );
        });
      });
      to.element(i).assign(v);
    })().compute(CELLS) as THREE.ComputeNode;
  }

  private sampleVelocity(p: Vec3): Vec3 {
    const grid = toGrid(p).toVar();
    const v = vec3(0).toVar();
    AXES.forEach((axis, a) => {
      this.corners(grid, FACE[a]!, (index, weight) => {
        v[axis].addAssign(this.velocity.element(index)[axis].mul(weight));
      });
    });
    return v;
  }

  private gridToParticles(): THREE.ComputeNode {
    return Fn(() => {
      const particle = this.positions.element(instanceIndex).toVar();
      const p = particle.xyz.toVar();
      const foam = particle.w.toVar();
      const grid = toGrid(p).toVar();

      const fill = float(0).toVar();
      const agitation = float(0).toVar();
      const froth = float(0).toVar();
      this.corners(grid, vec3(0.5), (index, weight) => {
        const cell = this.cells.element(index).toVar();
        fill.addAssign(cell.x.mul(weight));
        agitation.addAssign(cell.z.mul(weight));
        froth.addAssign(cell.y.mul(weight));
      });

      const v = vec3(0).toVar();
      // Foam is stiff: it moves with the flow but does not swirl.
      const keep = foam.mul(-0.6).add(0.97).mul(this.thickness.oneMinus());
      const slow = exp(this.drag.mul(foam.mul(4).add(1)).mul(this.dt).negate()).toVar();
      AXES.forEach((axis, a) => {
        const c = vec3(0).toVar();
        this.corners(grid, FACE[a]!, (index, weight, _delta, gradient) => {
          const u = this.velocity.element(index)[axis].toVar();
          v[axis].addAssign(u.mul(weight));
          c.addAssign(gradient.mul(u));
        });
        this.affine.element(instanceIndex.mul(3).add(a)).assign(vec4(c.mul(keep), 0));
      });

      v.mulAssign(slow);

      // Midpoint step.
      const limit = float(10 * H).div(this.dt);
      const speed = v.length().toVar();
      v.mulAssign(min(1, limit.div(max(speed, 1e-3))));
      const middle = this.sampleVelocity(p.add(v.mul(this.dt.mul(0.5)))).toVar();
      const pace = middle.length().toVar();
      middle.mulAssign(min(1, limit.div(max(pace, 1e-3))));
      // A drop about to land finds still liquid halfway: it would hang there, falling faster and
      // faster without moving, and keep the surface trembling. Let it dive in, one cell at most.
      const now = v.length();
      If(pace.lessThan(now.mul(0.5)), () => {
        middle.assign(v.mul(min(1, float(H).div(this.dt).div(max(now, 1e-3)))));
      });
      p.addAssign(middle.mul(this.dt));

      // Particles pushed into the same corner would share one position, and one velocity,
      // forever. Shake them apart wherever it is too crowded.
      const seed = instanceIndex.add(this.tick.toUint().mul(7919)).toVar();
      const nudge = vec3(hash(seed), hash(seed.add(this.count)), hash(seed.add(this.count * 2))).sub(
        0.5
      );
      p.addAssign(nudge.mul(clamp(fill.sub(1.6).mul(0.5), 0, 2)).mul(H));

      // The distance field ends a little outside the glass: bring runaways back over it.
      const radius = p.xz.length().toVar();
      const inward = min(1, float(3.1).div(max(radius, 1e-3)));
      p.assign(vec3(p.x.mul(inward), clamp(p.y, 0.5, 21), p.z.mul(inward)));

      // Crowded particles are nudged off the glass, back to where the grid can move them.
      const skin = clamp(fill.sub(1.15).mul(0.1), 0, 0.1).add(0.015).toVar();
      for (let pass = 0; pass < 2; pass++) {
        const wall = glassDistances(p).x.toVar();
        If(wall.greaterThan(skin.negate()), () => {
          const n = cavityNormal(p).toVar();
          p.subAssign(n.mul(wall.add(skin)));
          v.subAssign(n.mul(max(dot(v, n), 0)));
          // Stray drops cling to the glass.
          v.mulAssign(mix(pow(float(0.9), this.dt.mul(120)), float(1), smoothstep(0.3, 0.6, fill)));
        });
      }
      const low = vec3(ORIGIN.x, ORIGIN.y, ORIGIN.z).add(1.6 * H);
      const high = low.add(vec3(NX - 3.2, NY - 3.2, NZ - 3.2).mul(H));
      p.assign(clamp(p, low, high));

      // Foam: whipped up where the surface breaks, released by bubbles, slowly draining.
      const surface = smoothstep(1.02, 0.7, fill);
      const whipped = smoothstep(18, 90, agitation.mul(TUNED_H / H))
        .mul(surface.add(this.fizz.mul(0.22)))
        .mul(5.5);
      const cell = ivec3(floor(grid));
      const burst = float(atomicLoad(this.foamSource.element(cellIndex(cell.x, cell.y, cell.z)))).div(
        FIXED
      );
      const gain = whipped
        .add(burst.mul(40 * (TUNED_H / H) ** 3))
        .mul(this.foamAmount)
        .mul(this.foamRoom)
        .toVar();
      // The head grows from the surface down, into the liquid that touches it.
      gain.addAssign(max(surface, smoothstep(0.12, 0.4, froth)).mul(this.foamFeed));
      foam.addAssign(gain.mul(foam.oneMinus()).mul(this.dt));
      // The liquid drains out of dense foam, which keeps it together as a head.
      const drained = froth.sub(0.22).mul(foam).mul(foam.oneMinus()).mul(1.9);
      foam.addAssign(drained.mul(this.dt).mul(this.foamAmount.min(1)).mul(this.foamRoom));
      // The head is eaten away from its edges, so it gets shorter but stays dense.
      const edge = max(surface, smoothstep(0.9, 0.45, froth));
      foam.mulAssign(exp(this.foamCollapse.mul(edge).mul(this.dt).negate()));
      const decay = mix(float(0.22), float(0.035), smoothstep(0.12, 0.5, foam)).add(surface.mul(0.12));
      foam.mulAssign(float(1).sub(decay.mul(this.dt)));

      this.positions.element(instanceIndex).assign(vec4(p, clamp(foam, 0, 1)));
      this.velocities.element(instanceIndex).assign(vec4(v, fill));
    })().compute(this.count) as THREE.ComputeNode;
  }
}
