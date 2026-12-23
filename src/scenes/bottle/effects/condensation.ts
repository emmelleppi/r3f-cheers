import type { Disposer } from '@bottle/disposer';
import type { FluidSolver } from '@bottle/fluid/solver';
import type { LiquidSurface } from '@bottle/fluid/surface';
import { smoothNoise } from '@bottle/materials/noise';
import { QUALITY } from '@bottle/quality';
import { type BottleName, HEIGHT, outerProfile, wallRadius } from '@profile';
import {
  atan,
  atomicAdd,
  atomicExchange,
  atomicLoad,
  atomicMax,
  clamp,
  cos,
  dot,
  Fn,
  float,
  floor,
  fract,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  Loop,
  max,
  min,
  mix,
  pow,
  Return,
  sin,
  smoothstep,
  sqrt,
  texture,
  textureStore,
  uniform,
  uvec2,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

type Float = THREE.Node<'float'>;
type Int = THREE.Node<'int'>;
type Vec3 = THREE.Node<'vec3'>;

const DROPS = QUALITY.condensation.drops;
/** Texels around the bottle, and along its height. */
const WIDTH = QUALITY.condensation.size;
const ROWS = QUALITY.condensation.size;
const RADII = 256;
const LOWEST = 0.4;
const HIGHEST = 19.9;
const TAU = Math.PI * 2;
/** A texel stores the height of the water and the drop it belongs to in one integer. */
const ID_BITS = 14;
const HEIGHT_SCALE = 12000;

/**
 * Water on the outside of the cold glass, simulated on the unrolled surface.
 * A fine mist covers the glass and beads grow out of it. They merge when they touch, and
 * run down once they are too heavy, wiping the mist as they go.
 */
export class Condensation {
  /** 0 = dry glass, 1 = straight from the fridge. */
  readonly amount = uniform(1);
  private readonly dt = uniform(1 / 60);
  private readonly time = uniform(0);

  /** Angle, height, radius (0 = unused), speed. */
  private readonly drops;
  /** Direction of travel on the surface. */
  private readonly headings;
  /** Volume collected from absorbed drops, fixed point. */
  private readonly gains;
  private readonly cover;
  /** x: mist, y: how recently a finger has dried the glass here. */
  private readonly mist;
  /** Angle and height where the finger is, and where it was. */
  private readonly finger = uniform(new THREE.Vector4());
  /** Size of the fingertip in cm, 0 when nothing touches the glass. */
  private readonly fingertip = uniform(0);
  /** Where the finger has been since the last frame, and where its stroke comes from. */
  private readonly strokeStart = new THREE.Vector2();
  private readonly strokeEnd = new THREE.Vector2();
  private hasStroke = false;
  private touching = false;
  private readonly radii;
  private readonly map: THREE.StorageTexture;
  readonly passes: readonly THREE.ComputeNode[];

  constructor(
    private readonly solver: FluidSolver,
    private readonly surface: LiquidSurface,
    disposer: Disposer,
    name: BottleName
  ) {
    this.drops = disposer.buffer(instancedArray(DROPS, 'vec4'));
    this.headings = disposer.buffer(instancedArray(DROPS, 'vec2'));
    this.gains = disposer.buffer(instancedArray(DROPS, 'int')).toAtomic();
    this.cover = disposer.buffer(instancedArray(WIDTH * ROWS, 'int')).toAtomic();
    this.mist = disposer.buffer(instancedArray(WIDTH * ROWS, 'vec2'));
    this.radii = disposer.buffer(instancedArray(RADII, 'float'));
    this.setBottle(name);
    this.map = disposer.add(new THREE.StorageTexture(WIDTH, ROWS));
    this.map.type = THREE.HalfFloatType;
    this.map.wrapS = THREE.RepeatWrapping;
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.generateMipmaps = false;
    this.passes = [this.splat(), this.move(), this.resolve()].map((pass) => disposer.add(pass));
  }

  /** Outer radius of the bottle at height y. */
  private radius(y: Float): Float {
    const x = clamp(y.div(HEIGHT), 0, 1)
      .mul(RADII - 1.001)
      .toVar();
    const i = int(floor(x)).toVar();
    return mix(this.radii.element(i), this.radii.element(i.add(1)), fract(x));
  }

  private readonly texel = (x: Int, y: Int): Int => x.add(WIDTH).mod(WIDTH).add(y.mul(WIDTH)) as Int;

  /** How cold the glass is: the liquid keeps it cold, above it the glass warms up. */
  private cold(angle: Float, y: Float, radius: Float): Float {
    const r = radius.sub(0.4);
    const wet = this.surface.sample(vec3(sin(angle).mul(r), y, cos(angle).mul(r))).x;
    return mix(float(0.4), float(1), smoothstep(0.2, 0.6, wet)).mul(this.amount);
  }

  /** Distance in cm from the last stroke of the finger, along the glass. */
  private toFinger(angle: Float, y: Float, radius: Float): Float {
    const flat = (a: Float, h: Float) =>
      vec2(fract(angle.sub(a).div(TAU).add(1.5)).sub(0.5).mul(TAU).mul(radius), y.sub(h));
    const p = flat(this.finger.z, this.finger.w).toVar();
    const stroke = p.sub(flat(this.finger.x, this.finger.y)).toVar();
    const along = clamp(dot(p, stroke).div(max(dot(stroke, stroke), 1e-6)), 0, 1);
    return p.sub(stroke.mul(along)).length();
  }

  private splat(): THREE.ComputeNode {
    return Fn(() => {
      const drop = this.drops.element(instanceIndex).toVar();
      const r = drop.z;
      If(r.lessThanEqual(0), () => {
        Return();
      });
      const around = this.radius(drop.y).mul(TAU).toVar();
      const center = vec2(drop.x.div(TAU).mul(WIDTH), drop.y.div(HEIGHT).mul(ROWS)).toVar();
      // Size of a texel in cm.
      const pitch = vec2(around.div(WIDTH), HEIGHT / ROWS).toVar();
      const heading = this.headings.element(instanceIndex).toVar();
      const stretch = smoothstep(0.5, 9, drop.w).mul(0.55).toVar();
      const reach = r.mul(stretch.mul(1.4).add(1)).toVar();
      const span = vec2(reach).div(pitch).ceil().toVar();
      const wobble = hash(instanceIndex.add(5)).mul(TAU).toVar();

      const rows = {
        start: int(span.y.negate()),
        end: int(span.y),
        type: 'int',
        condition: '<=',
      } as const;
      const columns = {
        start: int(span.x.negate()),
        end: int(span.x),
        type: 'int',
        condition: '<=',
      } as const;
      Loop(rows, columns, ({ i, j }) => {
        const cell = vec2(floor(center.x).add(float(j)), floor(center.y).add(float(i))).toVar();
        const offset = cell.add(0.5).sub(center).mul(pitch).toVar();
        // A running drop is a teardrop: round in front, tapering behind.
        const ahead = dot(offset, heading).toVar();
        const side = offset.sub(heading.mul(ahead)).toVar();
        const tail = smoothstep(0, reach.negate(), ahead).mul(stretch).toVar();
        const scaled = ahead.div(ahead.lessThan(0).select(stretch.mul(1.4).add(1), float(1)));
        const uneven = sin(atan(offset.y, offset.x).mul(2).add(wobble)).mul(0.09).add(1);
        const d = side.mul(tail.add(1)).add(heading.mul(scaled)).length().div(r.mul(uneven)).toVar();
        If(
          d
            .lessThan(1)
            .and(cell.y.greaterThan(0))
            .and(cell.y.lessThan(ROWS - 1)),
          () => {
            const height = sqrt(d.mul(d).oneMinus()).mul(r).mul(0.62);
            const packed = int(height.mul(HEIGHT_SCALE))
              .add(1)
              .shiftLeft(ID_BITS)
              .add(int(instanceIndex));
            atomicMax(this.cover.element(this.texel(int(cell.x), int(cell.y))), packed);
          }
        );
      });
    })().compute(DROPS) as THREE.ComputeNode;
  }

  private move(): THREE.ComputeNode {
    return Fn(() => {
      const me = int(instanceIndex);
      const drop = this.drops.element(me).toVar();
      const gain = float(atomicExchange(this.gains.element(me), int(0)))
        .div(1e7)
        .toVar();
      const seed = instanceIndex.mul(17).add(this.time.mul(60).toUint().mul(4099)).toVar();
      const kind = hash(me.add(11)).toVar();

      If(drop.z.lessThanEqual(0), () => {
        // Beads form where there is mist.
        If(hash(seed).lessThan(this.dt.mul(0.9).mul(this.amount)), () => {
          const y = mix(float(LOWEST), float(HIGHEST), hash(seed.add(1))).toVar();
          const angle = hash(seed.add(2)).mul(TAU).toVar();
          const r = this.radius(y).toVar();
          const spot = this.texel(int(angle.div(TAU).mul(WIDTH)), int(y.div(HEIGHT).mul(ROWS)));
          const likely = this.mist
            .element(spot)
            .x.mul(this.cold(angle, y, r))
            .mul(r.div(3.05));
          If(hash(seed.add(3)).lessThan(likely), () => {
            this.drops.element(me).assign(vec4(angle, y, 0.012, 0));
          });
        });
        Return();
      });

      const radius = this.radius(drop.y).toVar();
      const slope = this.radius(drop.y.add(0.1))
        .sub(this.radius(drop.y.sub(0.1)))
        .div(0.2)
        .toVar();
      const r = pow(drop.z.pow(3).add(gain), 1 / 3).toVar();

      If(
        this.toFinger(drop.x, drop.y, radius)
          .lessThan(this.fingertip.mul(0.95).add(r.mul(0.5)))
          .and(this.fingertip.greaterThan(0)),
        () => {
          this.drops.element(me).assign(vec4(0));
          Return();
        }
      );

      // Overlapping a larger drop? Then this one becomes part of it.
      const host = int(-1).toVar();
      for (const [dx, dy] of [
        [0, 0],
        [0.75, 0],
        [-0.75, 0],
        [0, 0.75],
        [0, -0.75],
      ] as const) {
        const spot = this.texel(
          int(drop.x.add(r.mul(dx).div(radius)).div(TAU).mul(WIDTH)),
          int(clamp(drop.y.add(r.mul(dy)).div(HEIGHT), 0, 0.999).mul(ROWS))
        );
        const top = atomicLoad(this.cover.element(spot)).toVar();
        const other = top.bitAnd((1 << ID_BITS) - 1).toVar();
        const rival = this.drops.element(other).z;
        If(top.greaterThan(0).and(other.notEqual(me)).and(rival.greaterThan(r)), () => {
          host.assign(other);
        });
      }
      If(host.greaterThanEqual(0), () => {
        atomicAdd(this.gains.element(host), int(r.pow(3).mul(1e7)));
        this.drops.element(me).assign(vec4(0));
        Return();
      });

      // Most beads stay tiny, a few keep growing.
      const cold = this.cold(drop.x, drop.y, radius).toVar();
      const limit = kind
        .pow(9)
        .mul(0.11)
        .add(hash(me.add(3)).mul(0.02))
        .add(0.014);
      r.addAssign(max(limit.sub(r), 0).mul(cold).mul(this.dt).mul(0.35));
      r.subAssign(this.amount.oneMinus().mul(this.dt).mul(0.02));

      // Gravity along the glass, including every jolt of the bottle.
      const around = vec3(cos(drop.x), 0, sin(drop.x).negate());
      const upward = vec3(sin(drop.x).mul(slope), 1, cos(drop.x).mul(slope)).normalize();
      const pull = vec2(dot(this.solver.gravity, around), dot(this.solver.gravity, upward))
        .div(250)
        .toVar();
      const strength = pull.length().toVar();
      const heading = this.headings.element(me);
      // Surface tension holds a drop until it is heavy enough; a running one stops later.
      const hold = drop.w
        .greaterThan(0.1)
        .select(float(0.075), hash(me.add(29)).mul(0.03).add(0.105))
        .toVar();
      const force = r.mul(r).mul(strength).sub(hold.mul(hold)).toVar();
      const grip = smoothNoise(vec3(drop.x.mul(5), drop.y.mul(1.7), 0.5))
        .mul(0.6)
        .add(0.8);
      const target = clamp(force.mul(1500).mul(max(grip, 0.12)), 0, 45);
      const speed = mix(drop.w, target, min(this.dt.mul(7), 1)).toVar();
      If(speed.lessThan(0.08), () => {
        speed.assign(0);
      });

      const wander = smoothNoise(vec3(drop.y.mul(1.3), kind.mul(90), 7.5)).mul(0.45);
      const direction = pull.div(max(strength, 1e-3)).add(vec2(wander, 0)).normalize().toVar();
      heading.assign(mix(heading, direction, 0.25).normalize());
      const travel = heading.mul(speed).mul(this.dt).toVar();
      drop.x.assign(fract(drop.x.add(travel.x.div(radius)).div(TAU)).mul(TAU));
      drop.y.addAssign(travel.y);
      // It leaves a thin film behind.
      r.subAssign(speed.mul(this.dt).mul(0.0022));

      If(drop.y.lessThan(LOWEST).or(drop.y.greaterThan(HIGHEST)).or(r.lessThan(0.008)), () => {
        r.assign(0);
      });
      this.drops.element(me).assign(vec4(drop.x, drop.y, min(r, 0.2), speed));
    })().compute(DROPS) as THREE.ComputeNode;
  }

  private resolve(): THREE.ComputeNode {
    return Fn(() => {
      const x = int(instanceIndex).mod(WIDTH).toVar();
      const y = int(instanceIndex).div(WIDTH).toVar();
      const top = atomicExchange(this.cover.element(instanceIndex), int(0)).toVar();
      const height = float(top.shiftRight(ID_BITS)).div(HEIGHT_SCALE).toVar();
      const film = this.mist.element(instanceIndex).toVar();
      const mist = film.x.toVar();
      const rubbed = film.y.toVar();
      const angle = float(x).add(0.5).div(WIDTH).mul(TAU).toVar();
      const h = float(y).add(0.5).div(ROWS).mul(HEIGHT).toVar();
      const radius = this.radius(h).toVar();
      If(this.fingertip.greaterThan(0), () => {
        const d = this.toFinger(angle, h, radius).div(this.fingertip);
        rubbed.assign(max(rubbed, smoothstep(1.05, 0.8, d)));
      });
      rubbed.mulAssign(this.dt.mul(0.02).oneMinus());
      const goal = this.cold(angle, h, radius)
        .mul(smoothstep(0.55, 0.95, rubbed).oneMinus())
        .toVar();
      mist.assign(min(mist, smoothstep(0.9, 1, rubbed).oneMinus()));
      mist.addAssign(goal.sub(mist).mul(this.dt).mul(0.16));
      If(top.greaterThan(0), () => {
        const speed = this.drops.element(top.bitAnd((1 << ID_BITS) - 1)).w;
        mist.mulAssign(smoothstep(0.05, 0.6, speed).mul(0.6).oneMinus());
      });
      this.mist.element(instanceIndex).assign(vec2(mist, rubbed));
      textureStore(this.map, uvec2(x.toUint(), y.toUint()), vec4(height, mist, 0, 1)).toWriteOnly();
    })().compute(WIDTH * ROWS) as THREE.ComputeNode;
  }

  /** A finger touches the outside of the glass at a point in the bottle's frame. */
  touch(point: THREE.Vector3): void {
    const angle = Math.atan2(point.x, point.z);
    // A stroke goes on from where the last one ended, as long as the finger stays down.
    if (!this.hasStroke) {
      if (this.touching) this.strokeStart.copy(this.strokeEnd);
      else this.strokeStart.set(angle, point.y);
    }
    this.strokeEnd.set(angle, point.y);
    this.hasStroke = this.touching = true;
  }

  setBottle(name: BottleName): void {
    this.touching = this.hasStroke = false;
    const wall = outerProfile(name);
    for (let i = 0; i < RADII; i++)
      this.radii.value.array[i] = wallRadius(wall, (i / (RADII - 1)) * HEIGHT);
    this.radii.value.needsUpdate = true;
    // A cold bottle can be replaced by one served at room temperature.
    for (const { value } of [this.drops, this.mist, this.gains]) {
      value.array.fill(0);
      value.needsUpdate = true;
    }
  }

  lift(): void {
    this.touching = false;
  }

  prepare(delta: number): void {
    this.fingertip.value = this.hasStroke ? 0.42 : 0;
    if (this.hasStroke) {
      const { strokeStart: from, strokeEnd: to } = this;
      this.finger.value.set(from.x, from.y, to.x, to.y);
      this.hasStroke = false;
    }
    this.dt.value = Math.min(delta, 1 / 15);
    this.time.value += this.dt.value;
  }

  /**
   * Water at a point of the glass, in the bottle's frame.
   * xyz: how much the surface normal leans because of the drops, w: mist.
   * The height of the water is returned separately.
   */
  look(p: Vec3): { lean: Vec3; height: Float; mist: Float } {
    const lean = vec3(0).toVar();
    const height = float(0).toVar();
    const mist = float(0).toVar();
    If(this.amount.greaterThan(0), () => {
      const film = this.sampleFilm(p);
      lean.assign(film.lean);
      height.assign(film.height);
      mist.assign(film.mist);
    });
    return { lean, height, mist };
  }

  private sampleFilm(p: Vec3) {
    const radius = max(p.xz.length(), 0.5).toVar();
    const angle = atan(p.x, p.z).toVar();
    const uv = vec2(fract(angle.div(TAU).add(1)), clamp(p.y.div(HEIGHT), 0, 1)).toVar();
    const at = (du: number, dv: number) =>
      texture(this.map, uv.add(vec2(du / WIDTH, dv / ROWS))).level(float(0)).xy;
    const e = 0.9;
    const here = at(0, 0).toVar();
    const across = at(e, 0)
      .x.sub(at(-e, 0).x)
      .div(radius.mul((TAU / WIDTH) * 2 * e));
    const along = at(0, e)
      .x.sub(at(0, -e).x)
      .div((HEIGHT / ROWS) * 2 * e);
    const tangent = vec3(cos(angle), 0, sin(angle).negate());
    const lean = tangent
      .mul(across)
      .add(vec3(0, along, 0))
      .negate()
      .toVar();
    lean.mulAssign(min(1, float(1.6).div(max(lean.length(), 1e-3))));
    // The base and the lip are handled, they stay dry.
    const side = smoothstep(0.2, 0.7, p.y)
      .mul(smoothstep(20.2, 19.6, p.y))
      .toVar();
    return { lean: lean.mul(side), height: here.x.mul(side), mist: here.y.mul(side) };
  }
}
