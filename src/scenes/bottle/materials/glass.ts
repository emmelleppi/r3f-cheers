import type { Condensation } from '@bottle/effects/condensation';
import type { Label } from '@bottle/label/label';
import { LIGHT, roughStudio, studio } from '@bottle/studio/studio';
import { HEIGHT } from '@profile';
import {
  cameraPosition,
  cameraViewMatrix,
  clamp,
  dot,
  Fn,
  float,
  If,
  max,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  refract,
  screenUV,
  smoothstep,
  sqrt,
  texture,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { type CapMaterial, corkColor } from './cap';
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
  label: Label,
  cap: CapMaterial,
  wallIndex: THREE.Node<'float'>,
  wear: THREE.Texture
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

    // Drops show what is behind them upside down.
    const shift = cameraViewMatrix.mul(vec4(tilt, 0)).xy.mul(height.mul(0.2).add(0.006)).toVar();
    const aspect = cameraViewMatrix.mul(vec4(flat, 0)).z.max(0.2);
    const uv = screenUV.sub(shift.mul(vec3(1, -1, 0).xy).mul(aspect));
    const seen = behind(uv, float(0)).toVar();
    const facing = max(dot(flat, vec3(-0.35, 0.65, 0.67)), 0);
    const scatter = vec3(0.8, 0.86, 0.9).mul(facing.mul(0.6).add(0.45));
    // Skip both noise reads and the blurred refraction on dry surfaces.
    const damp = float(1).toVar();
    const fog = float(0).toVar();
    If(mist.greaterThan(0), () => {
      const patchy = smoothNoise(positionLocal.mul(1.1)).mul(0.35).add(0.62);
      const grain = smoothNoise(positionLocal.mul(34)).mul(0.5).add(0.5).toVar();
      damp.assign(mist.mul(patchy).mul(0.1).oneMinus());
      fog.assign(mist.mul(patchy).mul(drop.oneMinus()).clamp(0, 1));
      const hazy = behind(screenUV.add(grain.sub(0.5).mul(0.003).mul(fog)), fog.mul(4.2));
      seen.assign(mix(seen, hazy, fog.mul(0.85)));
      seen.assign(mix(seen, scatter, fog.mul(grain.mul(0.16).add(0.13))));
    });

    // The cork's seated end is visible through the neck. Intersect it just here,
    // outside the tracing loop, so it costs nothing along the rest of the bottle.
    If(cap.corkBase.greaterThan(0).and(positionLocal.y.greaterThan(cap.plug.y.sub(0.5))), () => {
      const ray = refract(v.negate(), flat, wallIndex.reciprocal());
      const d = modelWorldMatrixInverse.mul(vec4(ray, 0)).xyz.toVar();
      const a = max(dot(d.xz, d.xz), 0.0001);
      const b = dot(positionLocal.xz, d.xz);
      const c = dot(positionLocal.xz, positionLocal.xz).sub(cap.plug.x.mul(cap.plug.x));
      const disc = b.mul(b).sub(a.mul(c)).toVar();
      const t = b
        .negate()
        .sub(sqrt(max(disc, 0)))
        .div(a)
        .toVar();
      const point = positionLocal.add(d.mul(t)).toVar();
      const mask = smoothstep(0, 0.06, disc)
        .mul(smoothstep(-0.02, 0.02, point.y.sub(cap.plug.y)))
        .mul(smoothstep(0.27, 0.6, dot(flat, v)))
        .mul(smoothstep(0.02, -0.02, point.y.sub(cap.corkBase)))
        .mul(smoothstep(-0.02, 0, t));
      const cork = corkColor(point, cap.paint.rgb).mul(facing.mul(0.43).add(0.18));
      seen.assign(mix(seen, cork.mul(vec3(0.64, 0.8, 0.45)), mask));
    });

    const { ink, coverage: paper, angle } = label.front(positionLocal, flat, v);
    // Paper gets darker where it is damp.
    seen.assign(mix(seen, ink.mul(damp), paper));

    // A drop focuses the light that enters on one side onto the other.
    const side = dot(lean, toLight).toVar();
    seen.mulAssign(mix(float(1), clamp(side.mul(-0.55).add(1.06), 0.35, 1.9), drop));
    const glint = pow(max(dot(n, half), 0), 260)
      .mul(drop)
      .mul(2.2);

    const pet = wallIndex.greaterThan(1.55);
    const f = schlick(
      max(dot(n, v), 0),
      mix(pet.select(float(0.049), float(0.043)), float(0.025), drop)
    ).toVar();
    const reflection = vec3(0).toVar();
    If(pet, () => {
      // Blow moulding leaves soft vertical ripples visible in the broad highlights.
      const wave = smoothNoise(positionLocal.mul(vec3(3.2, 0.55, 3.2))).toVar();
      const warped = n
        .add(modelWorldMatrix.mul(vec4(wave.mul(0.044), wave.mul(0.018), 0, 0)).xyz)
        .normalize();
      reflection.assign(roughStudio(reflect(v.negate(), warped)).mul(0.8));
    }).Else(() => {
      reflection.assign(studio(reflect(v.negate(), n)));
    });
    // A scratch scatters a highlight and catches light on a dark part of the wall.
    // It belongs to the bottle, beneath both the paper and the condensation.
    const uvWear = vec2(angle.div(2 * Math.PI).add(label.wearOffset), positionLocal.y.div(HEIGHT));
    const scuff = texture(wear, uvWear)
      .r.mul(paper.oneMinus())
      .mul(drop.oneMinus())
      .mul(fog.oneMinus())
      .toVar();
    const reflected = reflection
      .mul(scuff.mul(0.7).oneMinus())
      .mul(fog.mul(0.55).oneMinus())
      .mul(paper.mul(drop.oneMinus()).mul(0.93).oneMinus());
    seen.assign(mix(seen, scatter, scuff.mul(pet.select(float(0.54), float(0.36)))));
    return vec4(seen.mul(f.oneMinus()).add(reflected.mul(f)).add(glint), 1);
  })();
  return material;
}
