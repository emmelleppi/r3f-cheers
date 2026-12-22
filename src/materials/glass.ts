import * as THREE from 'three/webgpu';
import { Fn, cameraPosition, dot, max, normalWorld, positionWorld, reflect, screenUV, texture, vec4 } from 'three/tsl';
import { studio } from '../scene/studio';
import { schlick } from './trace';

/** Outer surface of the bottle: reflections on top of the refracted inside. */
export function createGlassMaterial(inside: THREE.Texture): THREE.NodeMaterial {
  const material = new THREE.NodeMaterial();
  material.fragmentNode = Fn(() => {
    const n = normalWorld.normalize().toVar();
    const v = cameraPosition.sub(positionWorld).normalize().toVar();
    const f = schlick(max(dot(n, v), 0), 0.043).toVar();
    const seen = texture(inside, screenUV).rgb;
    const reflected = studio(reflect(v.negate(), n));
    return vec4(seen.mul(f.oneMinus()).add(reflected.mul(f)), 1);
  })();
  return material;
}
