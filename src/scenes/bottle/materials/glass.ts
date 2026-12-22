import type { Condensation } from '@bottle/effects/condensation';
import type { Label } from '@bottle/label/label';
import { LIGHT, studio } from '@bottle/studio/studio';
import {
  cameraPosition,
  cameraViewMatrix,
  clamp,
  dot,
  Fn,
  float,
  max,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  screenUV,
  smoothstep,
  texture,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { smoothNoise } from './noise';
import { schlick } from './trace';

type Vec2 = THREE.Node<'vec2'>;

/**
 * Outer surface of the bottle: reflections and condensation on top of the refracted
 * inside. Mist blurs what is behind it and every drop is a small lens.
 */
export function createGlassMaterial(
  inside: THREE.Texture,
  water: Condensation,
  label: Label
): THREE.NodeMaterial {
  const material = new THREE.NodeMaterial();
  // Alpha is 0 outside the bottle's outline, dividing by it keeps blurred edges clean.
  const behind = (uv: Vec2, blur: THREE.Node<'float'>) => {
    const s = texture(inside, uv).level(blur).toVar();
    return s.rgb.div(max(s.a, 0.02));
  };
  material.fragmentNode = Fn(() => {
    const v = cameraPosition.sub(positionWorld).normalize().toVar();
    const flat = normalWorld.normalize().toVar();
    const { lean, height, mist } = water.look(positionLocal);
    const tilt = modelWorldMatrix.mul(vec4(lean, 0)).xyz.toVar();
    const n = flat.add(tilt).normalize().toVar();
    const toLight = modelWorldMatrixInverse.mul(vec4(LIGHT.x, LIGHT.y, LIGHT.z, 0)).xyz.toVar();
    const half = v.add(vec3(LIGHT.x, LIGHT.y, LIGHT.z)).normalize();
    const drop = smoothstep(0.002, 0.007, height).toVar();

    const patchy = smoothNoise(positionLocal.mul(1.1)).mul(0.35).add(0.62);
    const grain = smoothNoise(positionLocal.mul(34)).mul(0.5).add(0.5).toVar();
    const fog = mist.mul(patchy).mul(drop.oneMinus()).clamp(0, 1).toVar();

    // Drops show what is behind them upside down.
    const shift = cameraViewMatrix.mul(vec4(tilt, 0)).xy.mul(height.mul(0.2).add(0.006)).toVar();
    const aspect = cameraViewMatrix.mul(vec4(flat, 0)).z.max(0.2);
    const uv = screenUV.sub(shift.mul(vec3(1, -1, 0).xy).mul(aspect));
    const clear = behind(uv, float(0)).toVar();
    const hazy = behind(screenUV.add(grain.sub(0.5).mul(0.003).mul(fog)), fog.mul(4.2)).toVar();
    const seen = mix(clear, hazy, fog.mul(0.85)).toVar();
    // Mist also scatters the light of the room.
    const facing = max(dot(flat, vec3(-0.35, 0.65, 0.67)), 0);
    const scatter = vec3(0.8, 0.86, 0.9).mul(facing.mul(0.6).add(0.45));
    seen.assign(mix(seen, scatter, fog.mul(grain.mul(0.16).add(0.13))));

    const paper = smoothstep(0.012, -0.012, label.distance(positionLocal)).toVar();
    const lamp = max(dot(flat, vec3(-0.45, 0.4, 0.8)), 0)
      .mul(0.62)
      .add(0.36);
    // Paper gets darker where it is damp.
    const damp = mist.mul(patchy).mul(0.1).oneMinus();
    seen.assign(mix(seen, label.front(positionLocal).mul(lamp).mul(damp), paper));

    // A drop focuses the light that enters on one side onto the other.
    const side = dot(lean, toLight).toVar();
    seen.mulAssign(mix(float(1), clamp(side.mul(-0.55).add(1.06), 0.35, 1.9), drop));
    const glint = pow(max(dot(n, half), 0), 260)
      .mul(drop)
      .mul(2.2);

    const f = schlick(max(dot(n, v), 0), mix(float(0.043), float(0.025), drop)).toVar();
    const reflected = studio(reflect(v.negate(), n))
      .mul(fog.mul(0.55).oneMinus())
      .mul(paper.mul(drop.oneMinus()).mul(0.75).oneMinus());
    return vec4(seen.mul(f.oneMinus()).add(reflected.mul(f)).add(glint), 1);
  })();
  return material;
}
