import { clamp, Fn, float, length, max, min, texture, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { ProfileField } from './fluid/field';
import type { Fill } from './fluid/fill';

const { WIDTH, HEIGHT, CELL, Y0 } = ProfileField;
const texels = new Uint16Array(WIDTH * HEIGHT * 4);
const field = new THREE.DataTexture(texels, WIDTH, HEIGHT, THREE.RGBAFormat, THREE.HalfFloatType);
field.minFilter = field.magFilter = THREE.LinearFilter;

/** Reuse the texture and all shader bindings when switching bottles. */
export function setShape({ cavity, body }: Fill): void {
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    texels[i * 4] = THREE.DataUtils.toHalfFloat(cavity[i]!);
    texels[i * 4 + 1] = THREE.DataUtils.toHalfFloat(body[i]!);
  }
  field.needsUpdate = true;
}

const SCALE = vec2(1 / (WIDTH * CELL), 1 / (HEIGHT * CELL));
const sampleAt = (r: THREE.Node<'float'>, y: THREE.Node<'float'>) =>
  texture(field, vec2(r, y.sub(Y0)).mul(SCALE)).level(float(0)).xy;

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

export function disposeShape(): void {
  field.dispose();
}
