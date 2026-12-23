import type { Disposer } from '@bottle/disposer';
import { smoothNoise } from '@bottle/materials/noise';
import { schlick } from '@bottle/materials/trace';
import { QUALITY } from '@bottle/quality';
import { distanceToBody } from '@bottle/shape';
import { studio } from '@bottle/studio/studio';
import {
  cameraPosition,
  clamp,
  dot,
  exp,
  Fn,
  float,
  floor,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  max,
  min,
  mix,
  reflect,
  smoothstep,
  texture,
  textureStore,
  uniform,
  uvec2,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

type Vec3 = THREE.Node<'vec3'>;

const WIDTH = QUALITY.puddle.width;
const ROWS = WIDTH / 2;
/** Area of the floor covered by the map, cm. */
const SIZE = { x: 60, z: 30 };
/** Side of the squares that receive at most one flying drop each. */
const CELL = 0.9;

/** Water that the cold bottle leaves on the floor: rings, smears and drops thrown off by a knock. */
export class Puddle {
  /** How wet the glass is, 0..1. */
  readonly amount = uniform(1);
  private readonly dt = uniform(1 / 60);
  private readonly toBottle = uniform(new THREE.Matrix4());
  /** x, z of the last knock, strength, seed. */
  private readonly splash = uniform(new THREE.Vector4());
  /** Strength of the splash that the next run has to draw. */
  private waiting = 0;
  private readonly waterBuffer;
  private readonly map: THREE.StorageTexture;
  readonly passes: readonly THREE.ComputeNode[];

  constructor(disposer: Disposer) {
    const waterBuffer = disposer.buffer(instancedArray(WIDTH * ROWS, 'float'));
    this.waterBuffer = waterBuffer;
    this.map = disposer.add(new THREE.StorageTexture(WIDTH, ROWS));
    this.map.type = THREE.HalfFloatType;
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.generateMipmaps = false;

    const pass = Fn(() => {
      const i = int(instanceIndex);
      const x = i.mod(WIDTH).toVar();
      const row = i.div(WIDTH).toVar();
      const ground = vec2(
        float(x).add(0.5).div(WIDTH).sub(0.5).mul(SIZE.x),
        float(row).add(0.5).div(ROWS).sub(0.5).mul(SIZE.z)
      ).toVar();
      const water = waterBuffer.element(i).toVar();

      const distance = distanceToBody(this.toBottle.mul(vec4(ground.x, 0, ground.y, 1)).xyz).toVar();
      const ragged = smoothNoise(vec3(ground.mul(2.3), 0.5))
        .mul(0.03)
        .add(smoothNoise(vec3(ground.mul(0.9), 3.5)).mul(0.035))
        .add(0.055);
      const press = smoothstep(ragged, ragged.mul(0.3), distance).mul(this.amount).toVar();
      water.assign(max(water, press));

      If(this.splash.z.greaterThan(0), () => {
        const cell = floor(ground.div(CELL)).toVar();
        const seed = cell.x
          .add(200)
          .add(cell.y.add(200).mul(401))
          .add(this.splash.w.mul(1777))
          .toUint()
          .toVar();
        const size = hash(seed).pow(3).mul(0.24).add(0.05).toVar();
        const center = cell
          .add(
            vec2(hash(seed.add(1)), hash(seed.add(2)))
              .mul(0.5)
              .add(0.25)
          )
          .mul(CELL);
        const away = center.sub(this.splash.xy).length().toVar();
        const chance = exp(away.mul(-0.32)).mul(this.splash.z).mul(0.55);
        const d = ground.sub(center).length().div(size);
        If(hash(seed.add(3)).lessThan(chance).and(d.lessThan(1)), () => {
          water.assign(max(water, float(1).sub(d.mul(d)).sqrt()));
        });
      });

      // It evaporates from the edges inwards.
      water.subAssign(this.dt.mul(mix(float(0.05), float(0.012), water)));
      water.assign(clamp(water, 0, 1));
      waterBuffer.element(i).assign(water);
      textureStore(this.map, uvec2(x.toUint(), row.toUint()), vec4(water, 0, 0, 1)).toWriteOnly();
    })().compute(WIDTH * ROWS) as THREE.ComputeNode;
    this.passes = [disposer.add(pass)];
  }

  clear(): void {
    this.waiting = 0;
    this.splash.value.z = 0;
    this.waterBuffer.value.array.fill(0);
    this.waterBuffer.value.needsUpdate = true;
  }

  /** Throws drops around a point on the floor. */
  throwDrops(x: number, z: number, strength: number): void {
    this.waiting = Math.max(this.waiting, strength);
    const { value } = this.splash;
    value.set(x, z, 0, (value.w + 1) % 64);
  }

  prepare(bottle: THREE.Object3D, delta: number): void {
    this.dt.value = Math.min(delta, 1 / 15);
    this.toBottle.value.copy(bottle.matrixWorld).invert();
    // A knock splashes once: whatever is waiting goes in this run.
    this.splash.value.z = this.waiting;
    this.waiting = 0;
  }

  /** Adds the water to the colour of the floor at a world position. */
  wet(color: Vec3, ground: Vec3): Vec3 {
    const result = color.toVar();
    const uv = vec2(ground.x.div(SIZE.x), ground.z.div(SIZE.z)).add(0.5).toVar();
    const at = (dx: number, dz: number) =>
      smoothstep(0.02, 0.5, texture(this.map, uv.add(vec2(dx / WIDTH, dz / ROWS))).level(float(0)).x);
    const inside = min(min(uv.x, uv.x.oneMinus()), min(uv.y, uv.y.oneMinus()));
    const water = at(0, 0)
      .mul(smoothstep(0, 0.02, inside))
      .mul(smoothstep(0.06, 0.01, ground.y))
      .toVar();
    // Most of the floor is dry.
    If(this.amount.greaterThan(0).and(water.greaterThan(0.002)), () => {
      const slope = vec2(at(1, 0).sub(at(-1, 0)), at(0, 1).sub(at(0, -1)))
        .mul(0.55)
        .toVar();
      const n = vec3(slope.x.negate(), 1, slope.y.negate()).normalize().toVar();
      const v = cameraPosition.sub(ground).normalize().toVar();
      const shine = schlick(max(dot(n, v), 0), 0.025);
      // Thicker edges bend the light: one side is darker, the other brighter.
      const lens = slope.x.mul(-0.5).add(slope.y.mul(0.35)).add(1).clamp(0.6, 1.25);
      const seen = result
        .mul(vec3(0.86, 0.885, 0.91))
        .mul(lens)
        .add(studio(reflect(v.negate(), n)).mul(shine).mul(0.6));
      result.assign(mix(result, seen, water));
    });
    return result;
  }
}
