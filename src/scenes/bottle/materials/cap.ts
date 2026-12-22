import { roughStudio } from '@bottle/studio/studio';
import {
  cameraPosition,
  clamp,
  dot,
  Fn,
  float,
  mix,
  normalWorld,
  positionWorld,
  pow,
  reflect,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

/** Painted metal of the crown cap: the blurred studio, tinted by the paint and white at grazing angles. */
export class CapMaterial extends THREE.NodeMaterial {
  readonly paint = uniform(new THREE.Color());

  constructor() {
    super();
    this.fragmentNode = Fn(() => {
      const n = normalWorld.normalize();
      const v = cameraPosition.sub(positionWorld).normalize().toVar();
      const facing = clamp(dot(n, v), 0, 1);
      const f = mix(this.paint, vec3(1), pow(float(1).sub(facing), 5));
      return vec4(roughStudio(reflect(v.negate(), n)).mul(f), 1);
    })();
  }
}
