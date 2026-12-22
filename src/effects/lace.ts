import * as THREE from 'three/webgpu';
import {
  Fn, If, atan, clamp, cos, float, floor, fract, instanceIndex, instancedArray, int, max, min, mix,
  sin, smoothstep, texture, textureStore, uniform, uvec2, vec2, vec3, vec4,
} from 'three/tsl';
import { HEIGHT, innerProfile } from '../../assets/bottle/profile';
import { cells } from '../materials/cells';
import type { LiquidSurface } from '../fluid/surface';

type Vec3 = THREE.Node<'vec3'>;

const WIDTH = 384;
const ROWS = 512;
const RADII = 256;
const LOWEST = 1.4;
const TAU = Math.PI * 2;

/** Radius of the cavity at height y, on the side wall. */
function innerRadii(): Float32Array {
  const wall = innerProfile().filter(([r, y], i, all) => y > 0.72 && r > 1 && (i === 0 || y >= all[i - 1]![1]));
  return Float32Array.from({ length: RADII }, (_, i) => {
    const y = (i / (RADII - 1)) * HEIGHT;
    const k = Math.max(1, wall.findIndex((point) => point[1] >= y));
    const [ar, ay] = wall[k - 1]!;
    const [br, by] = wall[k]!;
    return ar + (br - ar) * Math.min(1, Math.max(0, (y - ay) / Math.max(1e-6, by - ay)));
  });
}

/** Foam that stays stuck to the inside of the glass when the liquid goes down, and slowly slides and breaks up. */
export class Lace {
  /** 0 for drinks whose foam does not cling. */
  readonly amount = uniform(1);
  private readonly dt = uniform(1 / 60);
  private readonly film = instancedArray(WIDTH * ROWS, 'float');
  private readonly map: THREE.StorageTexture;
  private readonly pass: THREE.ComputeNode;

  constructor(private readonly renderer: THREE.WebGPURenderer, surface: LiquidSurface) {
    this.map = new THREE.StorageTexture(WIDTH, ROWS);
    this.map.type = THREE.HalfFloatType;
    this.map.wrapS = THREE.RepeatWrapping;
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.generateMipmaps = false;
    const radii = instancedArray(innerRadii(), 'float');

    this.pass = Fn(() => {
      const i = int(instanceIndex);
      const x = i.mod(WIDTH).toVar();
      const row = i.div(WIDTH).toVar();
      const angle = float(x).add(0.5).div(WIDTH).mul(TAU);
      const v = float(row).add(0.5).div(ROWS).toVar();
      const r = radii.element(int(floor(v.mul(RADII - 1)))).sub(0.12);
      const content = surface.sample(vec3(sin(angle).mul(r), v.mul(HEIGHT), cos(angle).mul(r))).toVar();

      const old = this.film.element(i).toVar();
      const above = this.film.element(row.lessThan(ROWS - 1).select(row.add(1), row).mul(WIDTH).add(x));
      // Out of the liquid it drains and dries, thin parts first.
      const dry = mix(old, above, min(this.dt.mul(1.6), 0.5))
        .sub(this.dt.mul(mix(float(0.06), float(0.022), smoothstep(0.2, 0.7, old))));
      // Where the liquid touches the glass, it leaves what it carries: foam, or nothing.
      const wet = mix(old, smoothstep(0.12, 0.5, content.y).mul(this.amount), min(this.dt.mul(9), 1));
      const value = clamp(mix(dry, wet, smoothstep(0.25, 0.5, content.x)), 0, 1).toVar();
      this.film.element(i).assign(value);
      textureStore(this.map, uvec2(x.toUint(), row.toUint()), vec4(value, 0, 0, 1)).toWriteOnly();
    })().compute(WIDTH * ROWS) as THREE.ComputeNode;
  }

  update(delta: number): void {
    this.dt.value = Math.min(delta, 1 / 30);
    this.renderer.compute(this.pass);
  }

  /** How much of the light is stopped at a point of the inner wall, 0..1. */
  readonly cover = Fn(([p]: [Vec3]) => {
    const uv = vec2(fract(atan(p.x, p.z).div(TAU).add(1)), clamp(p.y.div(HEIGHT), 0, 1));
    const film = texture(this.map, uv).level(float(0)).x.mul(smoothstep(LOWEST - 0.3, LOWEST, p.y)).toVar();
    const result = float(0).toVar();
    // Thinner films are all holes.
    If(film.greaterThan(0.1), () => {
      // The film breaks up into a net around growing holes.
      const net = cells(p.mul(vec3(2.6, 2.1, 2.6))).mul(0.75).add(cells(p.mul(9)).mul(0.35));
      result.assign(smoothstep(0, 0.3, film.mul(0.72).sub(max(net.oneMinus(), 0))).mul(0.8));
    });
    return result;
  });
}
