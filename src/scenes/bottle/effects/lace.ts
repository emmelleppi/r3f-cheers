import type { Disposer } from '@bottle/disposer';
import type { LiquidSurface } from '@bottle/fluid/surface';
import { cells, smoothNoise } from '@bottle/materials/noise';
import { QUALITY } from '@bottle/quality';
import { HEIGHT, innerProfile } from '@profile';
import {
  atan,
  clamp,
  cos,
  Fn,
  float,
  floor,
  fract,
  If,
  instancedArray,
  instanceIndex,
  int,
  max,
  min,
  mix,
  sin,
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

const WIDTH = QUALITY.lace.width;
const ROWS = (WIDTH * 4) / 3;
const RADII = 256;
const LOWEST = 1.4;
const TAU = Math.PI * 2;

/** Radius of the cavity at height y, on the side wall. */
function innerRadii(): Float32Array {
  const wall = innerProfile().filter(
    ([r, y], i, all) => y > 0.72 && r > 1 && (i === 0 || y >= all[i - 1]![1])
  );
  return Float32Array.from({ length: RADII }, (_, i) => {
    const y = (i / (RADII - 1)) * HEIGHT;
    const k = Math.max(
      1,
      wall.findIndex((point) => point[1] >= y)
    );
    const [ar, ay] = wall[k - 1]!;
    const [br, by] = wall[k]!;
    return ar + (br - ar) * Math.min(1, Math.max(0, (y - ay) / Math.max(1e-6, by - ay)));
  });
}

/** Foam that stays stuck to the inside of the glass when the liquid goes down, and slowly slides and breaks up. */
export class Lace {
  /** 0 for drinks whose foam does not cling. */
  readonly amount = uniform(1);
  /** Liquid that clings to the glass as slime, 0..1. It runs down in streaks instead of breaking up. */
  readonly slime = uniform(0);
  private readonly dt = uniform(1 / 60);
  private readonly map: THREE.StorageTexture;
  readonly passes: readonly THREE.ComputeNode[];

  constructor(surface: LiquidSurface, disposer: Disposer) {
    const filmBuffer = disposer.buffer(instancedArray(WIDTH * ROWS, 'float'));
    this.map = disposer.add(new THREE.StorageTexture(WIDTH, ROWS));
    this.map.type = THREE.HalfFloatType;
    this.map.wrapS = THREE.RepeatWrapping;
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.generateMipmaps = false;
    const radii = disposer.buffer(instancedArray(innerRadii(), 'float'));

    const pass = Fn(() => {
      const i = int(instanceIndex);
      const x = i.mod(WIDTH).toVar();
      const row = i.div(WIDTH).toVar();
      const angle = float(x).add(0.5).div(WIDTH).mul(TAU);
      const v = float(row).add(0.5).div(ROWS).toVar();
      const r = radii.element(int(floor(v.mul(RADII - 1)))).sub(0.12);
      const content = surface.sample(vec3(sin(angle).mul(r), v.mul(HEIGHT), cos(angle).mul(r))).toVar();

      const old = filmBuffer.element(i).toVar();
      // Slime runs off quickly, from the top, until only slow drips are left.
      const run = mix(float(0.022), float(0.2), smoothstep(0.3, 0.75, old)).mul(v.mul(1.4).add(0.3));
      const above = filmBuffer.element(
        row
          .lessThan(ROWS - 1)
          .select(row.add(1), row)
          .mul(WIDTH)
          .add(x)
      );
      // Out of the liquid it drains and dries, thin parts first.
      const dry = mix(old, above, min(this.dt.mul(1.6), 0.5)).sub(
        this.dt.mul(
          this.slime.greaterThan(0).select(run, mix(float(0.14), float(0.06), smoothstep(0.2, 0.7, old)))
        )
      );
      // Where the liquid touches the glass, it leaves what it carries: foam, or nothing.
      const left = max(smoothstep(0.12, 0.5, content.y).mul(this.amount), this.slime);
      const wet = mix(old, left, min(this.dt.mul(9), 1));
      const value = clamp(mix(dry, wet, smoothstep(0.25, 0.5, content.x)), 0, 1).toVar();
      filmBuffer.element(i).assign(value);
      textureStore(this.map, uvec2(x.toUint(), row.toUint()), vec4(value, 0, 0, 1)).toWriteOnly();
    })().compute(WIDTH * ROWS) as THREE.ComputeNode;
    this.passes = [disposer.add(pass)];
  }

  prepare(delta: number): void {
    this.dt.value = Math.min(delta, 1 / 15);
  }

  /** How much of the light is stopped at a point of the inner wall, 0..1. */
  readonly cover = Fn(([p]: [Vec3]) => {
    const uv = vec2(fract(atan(p.x, p.z).div(TAU).add(1)), clamp(p.y.div(HEIGHT), 0, 1));
    const film = texture(this.map, uv)
      .level(float(0))
      .x.mul(smoothstep(LOWEST - 0.3, LOWEST, p.y))
      .toVar();
    const result = float(0).toVar();
    // Thinner films are all holes.
    If(film.greaterThan(0.1), () => {
      // The film breaks up into a net around growing holes.
      const net = cells(p.mul(vec3(4.2, 3.2, 4.2)))
        .mul(0.75)
        .add(cells(p.mul(15)).mul(0.35));
      result.assign(smoothstep(0, 0.3, film.mul(0.6).sub(max(net.oneMinus(), 0))).mul(0.6));
      If(this.slime.greaterThan(0), () => {
        const streaks = smoothNoise(p.mul(vec3(2.6, 0.32, 2.6)))
          .mul(0.75)
          .add(0.5);
        // Thicker where a drip is wider, thin and see-through between them.
        const depth = film.sub(streaks).toVar();
        result.assign(smoothstep(0, 0.12, depth).mul(smoothstep(0, 0.8, depth).mul(0.55).add(0.35)));
      });
    });
    return result;
  });
}
