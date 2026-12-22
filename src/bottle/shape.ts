import * as THREE from 'three/webgpu';
import { Fn, clamp, float, length, max, min, texture, vec2, vec3 } from 'three/tsl';
import { innerProfile, outerProfile, type Point } from '../../assets/bottle/profile';

/** Signed distance to a closed profile in the (radius, y) half plane, stored on a grid. */
class ProfileField {
  static readonly CELL = 0.025;
  static readonly WIDTH = 140;
  static readonly HEIGHT = 872;
  static readonly Y0 = -0.35;

  readonly data = new Float32Array(ProfileField.WIDTH * ProfileField.HEIGHT);

  constructor(profile: Point[]) {
    const { WIDTH, HEIGHT, CELL, Y0 } = ProfileField;
    // Close the top of the shape with a lid back to the axis.
    const points: Point[] = [...profile, [0, profile[profile.length - 1]![1]]];
    for (let j = 0; j < HEIGHT; j++) {
      const y = Y0 + (j + 0.5) * CELL;
      for (let i = 0; i < WIDTH; i++) {
        const r = (i + 0.5) * CELL;
        let best = Infinity;
        let inside = false;
        for (let k = 1; k < points.length; k++) {
          const [ar, ay] = points[k - 1]!;
          const [br, by] = points[k]!;
          const dr = br - ar;
          const dy = by - ay;
          const t = Math.min(1, Math.max(0, ((r - ar) * dr + (y - ay) * dy) / (dr * dr + dy * dy)));
          const er = r - ar - t * dr;
          const ey = y - ay - t * dy;
          best = Math.min(best, er * er + ey * ey);
          // Cross the profile walking outwards along r.
          if (ay > y !== by > y && r < ar + ((y - ay) / dy) * dr) inside = !inside;
        }
        this.data[j * WIDTH + i] = inside ? -Math.sqrt(best) : Math.sqrt(best);
      }
    }
  }

  sample(r: number, y: number): number {
    const { WIDTH, HEIGHT, CELL, Y0 } = ProfileField;
    const u = Math.min(WIDTH - 1.001, Math.max(0, r / CELL - 0.5));
    const v = Math.min(HEIGHT - 1.001, Math.max(0, (y - Y0) / CELL - 0.5));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const at = (a: number, b: number) => this.data[b * WIDTH + a]!;
    const low = at(i, j) + (at(i + 1, j) - at(i, j)) * (u - i);
    const high = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * (u - i);
    return low + (high - low) * (v - j);
  }
}

const cavity = new ProfileField(innerProfile());
const body = new ProfileField(outerProfile());

/** Signed distance to the space inside the glass, negative inside. */
export const cavityDistance = (x: number, y: number, z: number): number => cavity.sample(Math.hypot(x, z), y);

function createTexture(): THREE.DataTexture {
  const { WIDTH, HEIGHT } = ProfileField;
  const texels = new Uint16Array(WIDTH * HEIGHT * 4);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    texels[i * 4] = THREE.DataUtils.toHalfFloat(cavity.data[i]!);
    texels[i * 4 + 1] = THREE.DataUtils.toHalfFloat(body.data[i]!);
  }
  const map = new THREE.DataTexture(texels, WIDTH, HEIGHT, THREE.RGBAFormat, THREE.HalfFloatType);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

const field = createTexture();
const SCALE = vec2(
  1 / (ProfileField.WIDTH * ProfileField.CELL),
  1 / (ProfileField.HEIGHT * ProfileField.CELL),
);

const sampleAt = (r: THREE.Node<'float'>, y: THREE.Node<'float'>) =>
  texture(field, vec2(r, y.sub(ProfileField.Y0)).mul(SCALE)).level(float(0)).xy;

/** x: distance to the cavity, y: distance to the outer surface. Both negative inside. */
export const glassDistances = Fn(([p]: [THREE.Node<'vec3'>]) => sampleAt(length(p.xz), p.y));

/** Distance to the outer surface from any point, also far away. Never overestimates by much. */
export const distanceToBody = Fn(([p]: [THREE.Node<'vec3'>]) => {
  const r = length(p.xz).toVar();
  const near = vec2(min(r, 3.4), clamp(p.y, -0.3, 21.2)).toVar();
  const rest = length(vec2(r, p.y).sub(near));
  const d = sampleAt(near.x, near.y).y;
  return rest.greaterThan(0).select(length(vec2(rest, max(d, 0))), d);
});

const gradient = (channel: 'x' | 'y') =>
  Fn(([p]: [THREE.Node<'vec3'>]) => {
    const e = 0.03;
    const r = length(p.xz).toVar();
    const dr = sampleAt(r.add(e), p.y)[channel].sub(sampleAt(r.sub(e).abs(), p.y)[channel]);
    const dy = sampleAt(r, p.y.add(e))[channel].sub(sampleAt(r, p.y.sub(e))[channel]);
    const radial = dr.div(r.max(1e-4));
    return vec3(p.x.mul(radial), dy.add(float(1e-6)), p.z.mul(radial)).normalize();
  });

/** Outward normals of the two surfaces. */
export const cavityNormal = gradient('x');
export const bodyNormal = gradient('y');
