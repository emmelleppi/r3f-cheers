import { smoothNoise } from '@bottle/materials/noise';
import { roughStudio } from '@bottle/studio/studio';
import { type BottleName, profiles } from '@profile';
import {
  cameraPosition,
  clamp,
  dot,
  Fn,
  float,
  If,
  max,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

/** The pores run across the grain in the stopper's own frame. */
export const corkColor = (point: THREE.Node<'vec3'>, tint: THREE.Node<'vec3'>) => {
  const grain = smoothNoise(point.mul(vec3(11, 26, 11))).toVar();
  const pits = smoothNoise(point.mul(vec3(4, 17, 4))).add(grain.mul(0.43));
  const bark = mix(tint, tint.mul(vec3(0.19, 0.14, 0.08)), smoothstep(0.16, 0.46, pits));
  return bark.mul(grain.mul(0.58).add(1));
};

/** Fluted plastic, plain cork and painted steel each reflect the studio differently. */
export class CapMaterial extends THREE.NodeMaterial {
  readonly paint = uniform(new THREE.Color());
  readonly corkBase = uniform(0);
  /** Radius and height of the end seated inside the neck. */
  readonly plug = uniform(new THREE.Vector2());
  private readonly plastic = uniform(0);

  setBottle(name: BottleName): void {
    const { closure, outer, inner } = profiles[name];
    this.plug.value.set(...inner.at(-1)!);
    this.corkBase.value = closure === 'cork' ? outer.at(-1)![1] : 0;
    this.plastic.value = closure === 'screw' ? 1 : 0;
  }

  constructor() {
    super();
    this.fragmentNode = Fn(() => {
      const n = normalWorld.normalize();
      const v = cameraPosition.sub(positionWorld).normalize().toVar();
      const facing = clamp(dot(n, v), 0, 1);
      const key = vec3(-0.57, 0.5, 0.65);
      const light = max(dot(n, key), 0).mul(0.8).add(0.36);
      const color = vec3(0).toVar();
      const wear = smoothNoise(positionLocal.mul(vec3(16, 28, 16)));
      If(this.corkBase.greaterThan(0), () => {
        const seat = smoothstep(0, 0.16, positionLocal.y.sub(this.corkBase)).mul(0.5).add(0.5);
        color.assign(corkColor(positionLocal, this.paint.rgb).mul(light).mul(seat));
      })
        .ElseIf(this.plastic.greaterThan(0), () => {
          // Pigmented polypropylene: broad white highlights on the crests of the ribs.
          const sheen = pow(max(dot(n, key.add(v).normalize()), 0), 18).mul(0.21);
          const rim = pow(facing.oneMinus(), 4).mul(0.12);
          const rub = smoothstep(0.3, 0.56, wear).mul(0.065);
          color.assign(this.paint.mul(light).add(sheen).add(rim).add(rub));
        })
        .Else(() => {
          // Small chips expose the tinplate, especially on the crests.
          const bare = smoothstep(0.35, 0.58, wear.add(facing.oneMinus().mul(0.12)));
          const metal = mix(this.paint, vec3(1), max(bare, pow(float(1).sub(facing), 5)));
          color.assign(roughStudio(reflect(v.negate(), n)).mul(metal));
        });
      return vec4(color, 1);
    })();
  }
}
