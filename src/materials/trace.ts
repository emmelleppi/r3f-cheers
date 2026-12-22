import * as THREE from 'three/webgpu';
import {
  Break, Fn, If, Loop, abs, clamp, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, dot, exp, float, floor, int, ivec3, max,
  min, mix, modelWorldMatrix, mx_worley_noise_float, modelWorldMatrixInverse, normalLocal, pow, positionLocal, reflect, refract, smoothstep, sqrt,
  uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { bodyNormal, cavityNormal, glassDistances } from '../bottle/shape';
import { cellIndex, toGrid } from '../fluid/grid';
import type { LiquidSurface } from '../fluid/surface';
import { studio } from '../scene/studio';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

const GLASS = 0;
const AIR = 1;
const LIQUID = 2;
const OUTSIDE = 3;
const IOR = { glass: 1.52, air: 1, liquid: 1.345 };

export const schlick = (cosine: Float, f0: Float | number): Float => {
  const base = typeof f0 === 'number' ? float(f0) : f0;
  return base.add(base.oneMinus().mul(pow(clamp(float(1).sub(cosine), 0, 1), 5)));
};

/** Light absorbed per cm, so that `depth` cm of the material have the given colour. */
export function setAbsorption(target: THREE.Vector3, color: string, depth: number): void {
  const { r, g, b } = new THREE.Color(color);
  target.set(r, g, b).clampScalar(0.004, 0.999);
  target.set(-Math.log(target.x), -Math.log(target.y), -Math.log(target.z)).divideScalar(depth);
}

export class BottleOptics {
  readonly glassAbsorption = uniform(new THREE.Vector3());
  readonly liquidAbsorption = uniform(new THREE.Vector3());

  constructor(
    private readonly liquid: LiquidSurface,
    private readonly bubbles: THREE.StorageBufferNode<'vec4'>,
  ) {}

  /**
   * Follows one ray, in the bottle's frame, from just inside the outer surface until it
   * leaves the glass. Refracts at every interface: outer wall, inner wall and liquid.
   */
  trace(start: Vec3, direction: Vec3, options: { steps: number; toWorld?: (d: Vec3) => Vec3 }) {
    const p = start.toVar();
    const d = direction.toVar();
    const medium = int(GLASS).toVar();
    const light = vec3(1).toVar();
    const color = vec3(0).toVar();
    // The lettering stands proud of the body, so a ray may start slightly outside of it.
    const entered = int(0).toVar();
    const field = glassDistances(p).toVar();
    const content = this.liquid.sample(p).toVar();

    Loop(options.steps, () => {
      const inGlass = medium.equal(GLASS).toVar();
      const stride = inGlass
        .select(
          clamp(min(abs(field.x), abs(field.y)), 0.015, 0.4),
          clamp(min(field.x.negate(), abs(content.x.sub(0.5)).mul(0.4)), 0.025, 0.1),
        )
        .toVar();
      if (options.toWorld) this.crossBubble(p, d, medium.equal(LIQUID), light, color, options.toWorld);
      const q = p.add(d.mul(stride)).toVar();
      const nextField = glassDistances(q).toVar();
      const nextContent = this.liquid.sample(q).toVar();
      If(nextField.y.lessThan(0), () => { entered.assign(1); });

      const next = int(AIR).toVar();
      If(nextField.y.greaterThan(0).and(entered.equal(1).or(nextField.y.greaterThan(0.12))), () => {
        next.assign(OUTSIDE);
      }).ElseIf(nextField.x.greaterThan(0), () => {
        next.assign(GLASS);
      }).ElseIf(nextContent.x.greaterThan(0.5), () => {
        next.assign(LIQUID);
      });

      // Travel through the current medium.
      If(inGlass, () => {
        light.mulAssign(exp(this.glassAbsorption.mul(stride.negate())));
      }).ElseIf(medium.equal(LIQUID), () => {
        light.mulAssign(exp(this.liquidAbsorption.mul(stride.negate())));
        if (options.toWorld) this.shadeFoam(q, nextContent.y, stride, light, color);
      });

      If(next.equal(medium), () => {
        p.assign(q);
        field.assign(nextField);
        content.assign(nextContent);
      }).Else(() => {
        const crossing = (a: Float, b: Float) => clamp(a.div(a.sub(b)), 0, 1);
        const t = float(0).toVar();
        const n = vec3(0).toVar();
        If(next.equal(OUTSIDE), () => {
          t.assign(crossing(field.y, nextField.y));
          n.assign(bodyNormal(p.add(d.mul(stride.mul(t)))));
        }).ElseIf(inGlass.or(next.equal(GLASS)), () => {
          t.assign(crossing(field.x, nextField.x));
          n.assign(cavityNormal(p.add(d.mul(stride.mul(t)))));
        }).Else(() => {
          t.assign(crossing(content.x.sub(0.5), nextContent.x.sub(0.5)));
          n.assign(this.liquid.normal(p.add(d.mul(stride.mul(t)))));
        });
        const hit = p.add(d.mul(stride.mul(t))).toVar();
        If(dot(n, d).greaterThan(0), () => { n.assign(n.negate()); });

        const index = (m: THREE.Node<'int'>) =>
          m.equal(GLASS).select(float(IOR.glass), m.equal(LIQUID).select(float(IOR.liquid), float(IOR.air)));
        const from = index(medium).toVar();
        const to = index(next).toVar();
        const bent = refract(d, n, from.div(to)).toVar();
        If(dot(bent, bent).lessThan(0.5), () => {
          // Total internal reflection.
          d.assign(reflect(d, n).normalize());
          p.assign(hit.add(n.mul(0.012)));
        }).Else(() => {
          const f0 = pow(from.sub(to).div(from.add(to)), 2).toVar();
          const f = schlick(max(dot(n, d).negate(), dot(n, bent).negate()).min(1), f0).toVar();
          if (options.toWorld) {
            color.addAssign(light.mul(f).mul(studio(options.toWorld(reflect(d, n)))).mul(0.55));
          }
          light.mulAssign(f.oneMinus());
          d.assign(bent.normalize());
          p.assign(hit.sub(n.mul(0.012)));
          medium.assign(next);
        });
        field.assign(glassDistances(p));
        content.assign(this.liquid.sample(p));
      });
      If(medium.equal(OUTSIDE).or(max(light.x, max(light.y, light.z)).lessThan(0.01)), () => { Break(); });
    });
    return { position: p, direction: d, light, color, escaped: medium.equal(OUTSIDE) };
  }

  /** Bends the ray through the bubble in the current cell, if it meets one. */
  private crossBubble(
    p: Vec3, d: Vec3, submerged: THREE.Node<'bool'>, light: Vec3, color: Vec3, toWorld: (d: Vec3) => Vec3,
  ): void {
    If(submerged, () => {
      const c = ivec3(floor(toGrid(p))).toVar();
      const bubble = this.bubbles.element(cellIndex(c.x, c.y, c.z)).toVar();
      const offset = p.sub(bubble.xyz).toVar();
      const b = dot(offset, d).toVar();
      const h = b.mul(b).sub(dot(offset, offset)).add(bubble.w.mul(bubble.w)).toVar();
      const near = b.negate().sub(sqrt(max(h, 0))).toVar();
      If(bubble.w.greaterThan(0).and(h.greaterThan(0)).and(near.greaterThan(0)).and(near.lessThan(0.2)), () => {
        const n = offset.add(d.mul(near)).div(bubble.w).toVar();
        const facing = dot(n, d).negate().toVar();
        const shine = schlick(facing, 0.02).toVar();
        color.addAssign(light.mul(shine).mul(studio(toWorld(reflect(d, n)))).mul(0.8));
        light.mulAssign(shine.oneMinus());
        const enter = refract(d, n, IOR.liquid).toVar();
        If(dot(enter, enter).lessThan(0.5), () => {
          d.assign(reflect(d, n).normalize());
          p.assign(bubble.xyz.add(n.mul(bubble.w.add(0.002))));
        }).Else(() => {
          enter.assign(enter.normalize());
          const m = n.add(enter.mul(dot(n, enter).mul(-2))).toVar();
          d.assign(refract(enter, m.negate(), 1 / IOR.liquid).normalize());
          p.assign(bubble.xyz.add(m.mul(bubble.w.add(0.002))));
        });
      });
    });
  }

  private shadeFoam(p: Vec3, foam: Float, stride: Float, light: Vec3, color: Vec3): void {
    If(foam.greaterThan(0.06), () => {
      // Cells of the froth: thin bright films around darker bubbles.
      const cell = mx_worley_noise_float(p.mul(8)).toVar();
      const fine = mx_worley_noise_float(p.mul(19)).toVar();
      const density = smoothstep(0.06, 0.55, foam.add(cell.sub(0.45).mul(0.16)));
      const cover = exp(density.mul(stride).mul(-26)).oneMinus().toVar();
      const shade = mix(float(0.78), float(1.04), smoothstep(0.1, 0.7, cell)).mul(fine.mul(0.16).add(0.9));
      const tint = mix(vec3(0.86, 0.66, 0.36), vec3(0.97, 0.92, 0.82), density);
      color.addAssign(light.mul(cover).mul(tint).mul(shade));
      light.mulAssign(cover.oneMinus());
    });
  }

  /** What the camera sees through the front of the bottle, without anything on the glass. */
  createMaterial(behind: (uv: THREE.Node<'vec2'>, ground: Vec3) => Vec3): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();
    material.fragmentNode = Fn(() => {
      const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const view = positionLocal.sub(eye).normalize().toVar();
      const n = normalLocal.normalize().toVar();
      const toWorld = (v: Vec3) => modelWorldMatrix.mul(vec4(v, 0)).xyz;
      const inside = refract(view, n, 1 / IOR.glass).normalize();
      const ray = this.trace(positionLocal.sub(n.mul(0.012)), inside, { steps: 190, toWorld });

      const origin = modelWorldMatrix.mul(vec4(ray.position, 1)).xyz.toVar();
      const direction = toWorld(ray.direction).normalize().toVar();
      // Where the ray meets the floor or the wall behind.
      const floor = origin.y.div(max(direction.y.negate(), 1e-3));
      const wall = origin.z.add(16).div(max(direction.z.negate(), 1e-3));
      const reach = clamp(min(direction.y.lessThan(0).select(floor, float(60)), wall), 0, 60);
      const target = origin.add(direction.mul(reach)).toVar();
      const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(target, 1))).toVar();
      const ndc = clip.xy.div(max(clip.w, 0.1));
      const uv = vec2(ndc.x.mul(0.5).add(0.5), ndc.y.mul(-0.5).add(0.5));
      const forward = smoothstep(0.05, -0.35, direction.z);
      const scene = mix(studio(direction), behind(uv, target), forward);
      const result = ray.color.add(ray.light.mul(ray.escaped.select(scene, studio(direction))));
      return vec4(result, 1);
    })();
    return material;
  }
}
