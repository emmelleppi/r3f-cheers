import * as THREE from 'three/webgpu';
import { Fn, abs, float, mix, normalWorldGeometry, smoothstep, vec3 } from 'three/tsl';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Direction towards the key light. */
export const LIGHT = new THREE.Vector3(-0.5, 1, 0.4).normalize();

/** Soft-edged rectangle centred on (a, b) in the plane coordinates (u, v). */
const panel = (u: Float, v: Float, a: number, b: number, w: number, h: number, soft: number) =>
  smoothstep(w, w - soft, abs(u.sub(a))).mul(smoothstep(h, h - soft, abs(v.sub(b))));

/**
 * Procedural photo studio seen in direction `dir` (world space).
 * Two softboxes in front of the bottle draw the long highlights, dark flags on the
 * sides give the glass its dark edges against the bright background.
 */
export const studio = Fn(([dir]: [Vec3]) => {
  const d = dir.normalize();
  const front = smoothstep(0.0, 0.12, d.z);
  const k = float(1).div(d.z.max(0.02));
  const u = d.x.mul(k);
  const v = d.y.mul(k);

  const sky = mix(vec3(0.5, 0.49, 0.47), vec3(0.72, 0.76, 0.82), smoothstep(-0.6, 0.8, d.y));
  const flags = smoothstep(0.62, 0.92, abs(d.x)).mul(0.86).oneMinus();
  const room = mix(float(1), float(0.45), front);

  const key = panel(u, v, -1.05, 0.55, 0.42, 1.35, 0.06).mul(7.0);
  const strip = panel(u, v, 1.5, 0.35, 0.14, 1.5, 0.05).mul(4.5);
  const top = smoothstep(0.86, 0.97, d.y).mul(2.5);

  return sky
    .mul(flags)
    .mul(room)
    .add(vec3(1.0, 0.97, 0.92).mul(key).mul(front))
    .add(vec3(0.88, 0.94, 1.0).mul(strip).mul(front))
    .add(vec3(top));
});

/** Prefiltered version of the studio for the standard materials. */
export function createStudioEnvironment(renderer: THREE.WebGPURenderer): THREE.Texture {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  material.colorNode = studio(normalWorldGeometry.negate());
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), material));
  const pmrem = new THREE.PMREMGenerator(renderer);
  return pmrem.fromScene(scene, 0, 0.1, 100).texture;
}
