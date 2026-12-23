import type { Lace } from '@bottle/effects/lace';
import { cellIndex, H, toGrid } from '@bottle/fluid/grid';
import type { LiquidSurface } from '@bottle/fluid/surface';
import type { Label } from '@bottle/label/label';
import { QUALITY } from '@bottle/quality';
import { bodyNormal, cavityNormal, glassDistances } from '@bottle/shape';
import { studio } from '@bottle/studio/studio';
import {
  abs,
  Break,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  Discard,
  dot,
  exp,
  Fn,
  float,
  floor,
  If,
  int,
  ivec3,
  Loop,
  max,
  min,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalLocal,
  positionLocal,
  pow,
  reflect,
  refract,
  smoothstep,
  sqrt,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { cells, smoothNoise } from './noise';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

const _color = new THREE.Color();

const GLASS = 0;
const AIR = 1;
const LIQUID = 2;
const OUTSIDE = 3;
const IOR = { air: 1, liquid: 1.345 };

export const schlick = (cosine: Float, f0: Float | number): Float => {
  const base = typeof f0 === 'number' ? float(f0) : f0;
  return base.add(base.oneMinus().mul(pow(clamp(float(1).sub(cosine), 0, 1), 5)));
};

/** Light absorbed per cm, so that `depth` cm of the material have the given colour. */
export function absorption(color: string, depth: number, target: THREE.Vector3): THREE.Vector3 {
  const { r, g, b } = _color.set(color);
  const amount = (channel: number) => -Math.log(THREE.MathUtils.clamp(channel, 0.004, 0.999)) / depth;
  return target.set(amount(r), amount(g), amount(b));
}

export class BottleOptics {
  /** Shared by the camera and caustic rays. Soda-lime glass: 1.52, PET: 1.57. */
  readonly wallIndex = uniform(1.52);
  readonly glassAbsorption = uniform(new THREE.Vector3());
  readonly liquidAbsorption = uniform(new THREE.Vector3());
  /** Light the liquid gives back per cm, for the ones too dense or cloudy to see through. */
  readonly liquidGlow = uniform(new THREE.Vector3());
  /** How uneven that light is, 0..1. */
  readonly swirl = uniform(0);
  /** 0 for soft clouds, 1 for distinct lumps, as in a lava lamp. */
  readonly lumpy = uniform(0);
  /** Smoke in the air above the liquid: colour, and density per cm. */
  readonly fumes = uniform(new THREE.Vector4());
  /** Up in the bottle's frame, and how high the liquid reaches along it. */
  readonly surfaceUp = uniform(new THREE.Vector4(0, 1, 0, 12));
  readonly time = uniform(0);
  /** Colour of the foam where it is thin and wet, and where it is thick. */
  readonly foamThin = uniform(new THREE.Color());
  readonly foamThick = uniform(new THREE.Color());
  /** x: size of the bubbles in cm, y: how much the liquid shows between them, 0..1. */
  readonly foamGrain = uniform(new THREE.Vector2(0.05, 0));

  constructor(
    private readonly liquid: LiquidSurface,
    private readonly bubbles: THREE.StorageBufferNode<'vec4'>,
    private readonly lace: Lace,
    readonly label: Label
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
          clamp(min(field.x.negate(), abs(content.x.sub(0.5)).mul(H * 2.5)), 0.025, QUALITY.stride)
        )
        .toVar();
      if (options.toWorld) this.crossBubble(p, d, medium.equal(LIQUID), light, color, options.toWorld);
      const q = p.add(d.mul(stride)).toVar();
      const nextField = glassDistances(q).toVar();
      const nextContent = this.liquid.sample(q).toVar();
      If(nextField.y.lessThan(0), () => {
        entered.assign(1);
      });

      const next = int(AIR).toVar();
      If(nextField.y.greaterThan(0).and(entered.equal(1).or(nextField.y.greaterThan(0.12))), () => {
        next.assign(OUTSIDE);
      })
        .ElseIf(nextField.x.greaterThan(0), () => {
          next.assign(GLASS);
        })
        .ElseIf(nextContent.x.greaterThan(0.5), () => {
          next.assign(LIQUID);
        });

      // Travel through the current medium.
      const travel = If(inGlass, () => {
        light.mulAssign(exp(this.glassAbsorption.mul(stride.negate())));
      }).ElseIf(medium.equal(LIQUID), () => {
        const glow = this.liquidGlow.mul(stride).toVar();
        if (options.toWorld) this.shapeGlow(q, glow);
        color.addAssign(light.mul(glow));
        light.mulAssign(exp(this.liquidAbsorption.mul(stride.negate())));
        if (options.toWorld) this.shadeFoam(q, nextContent.y, stride, light, color, options.toWorld);
      });
      if (options.toWorld) {
        travel.ElseIf(this.fumes.w.greaterThan(0), () => {
          this.crossFumes(q, stride, light, color);
        });
      }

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
        })
          .ElseIf(inGlass.or(next.equal(GLASS)), () => {
            t.assign(crossing(field.x, nextField.x));
            n.assign(cavityNormal(p.add(d.mul(stride.mul(t)))));
          })
          .Else(() => {
            t.assign(crossing(content.x.sub(0.5), nextContent.x.sub(0.5)));
            n.assign(this.liquid.normal(p.add(d.mul(stride.mul(t)))));
          });
        const hit = p.add(d.mul(stride.mul(t))).toVar();
        If(dot(n, d).greaterThan(0), () => {
          n.assign(n.negate());
        });

        // Paper stops the light; from the inside one sees its glued side.
        If(next.equal(OUTSIDE).and(this.label.covers(hit)), () => {
          if (options.toWorld) color.addAssign(light.mul(this.label.back));
          light.assign(vec3(0));
        });
        if (options.toWorld) {
          const facesAir = next
            .equal(AIR)
            .or(medium.equal(AIR))
            .and(inGlass.or(next.equal(GLASS)));
          If(facesAir, () => {
            const cover = this.lace.cover(hit).toVar();
            color.addAssign(
              light
                .mul(cover)
                .mul(mix(this.foamThin, this.foamThick, 0.75))
                .mul(0.9)
            );
            light.mulAssign(cover.oneMinus());
          });
        }

        const index = (m: THREE.Node<'int'>) =>
          m
            .equal(GLASS)
            .select(this.wallIndex, m.equal(LIQUID).select(float(IOR.liquid), float(IOR.air)));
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
            color.addAssign(
              light
                .mul(f)
                .mul(studio(options.toWorld(reflect(d, n))))
                .mul(0.55)
            );
          }
          light.mulAssign(f.oneMinus());
          d.assign(bent.normalize());
          p.assign(hit.sub(n.mul(0.012)));
          medium.assign(next);
        });
        field.assign(glassDistances(p));
        content.assign(this.liquid.sample(p));
      });
      If(medium.equal(OUTSIDE).or(max(light.x, max(light.y, light.z)).lessThan(0.04)), () => {
        Break();
      });
    });
    return { position: p, direction: d, light, color, escaped: medium.equal(OUTSIDE) };
  }

  /** Makes the light of a cloudy liquid uneven. */
  private shapeGlow(p: Vec3, glow: Vec3): void {
    If(this.swirl.greaterThan(0), () => {
      const drift = vec3(this.time.mul(0.06), this.time.mul(-0.2), this.time.mul(0.05));
      const noise = smoothNoise(p.mul(vec3(0.62, 0.45, 0.62)).add(drift)).toVar();
      const clouds = noise.mul(1.6);
      // Lumps that shine in a darker syrup, and turn yellow where they are brightest.
      const lumps = smoothstep(-0.02, 0.3, noise).mul(2.6).sub(0.75).toVar();
      glow.mulAssign(mix(clouds, lumps, this.lumpy).mul(this.swirl).add(1));
      glow.x.mulAssign(max(lumps, 0).mul(this.lumpy).add(1));
    });
  }

  /** Wisps that rise from the liquid and thin out on their way up. */
  private crossFumes(p: Vec3, stride: Float, light: Vec3, color: Vec3): void {
    const up = this.surfaceUp.xyz;
    const height = max(dot(p, up).sub(this.surfaceUp.w), 0).toVar();
    const wisps = smoothNoise(p.mul(1.15).sub(up.mul(this.time.mul(1.3))));
    const density = smoothstep(-0.15, 0.5, wisps)
      .mul(exp(height.mul(-0.16)))
      .mul(this.fumes.w);
    const cover = density.mul(stride).negate().exp().oneMinus().toVar();
    color.addAssign(light.mul(this.fumes.xyz).mul(cover));
    light.mulAssign(cover.oneMinus());
  }

  /** Bends the ray through the bubble in the current cell, if it meets one. */
  private crossBubble(
    p: Vec3,
    d: Vec3,
    submerged: THREE.Node<'bool'>,
    light: Vec3,
    color: Vec3,
    toWorld: (d: Vec3) => Vec3
  ): void {
    If(submerged, () => {
      const c = ivec3(floor(toGrid(p))).toVar();
      const bubble = this.bubbles.element(cellIndex(c.x, c.y, c.z)).toVar();
      const offset = p.sub(bubble.xyz).toVar();
      const b = dot(offset, d).toVar();
      const h = b.mul(b).sub(dot(offset, offset)).add(bubble.w.mul(bubble.w)).toVar();
      const near = b
        .negate()
        .sub(sqrt(max(h, 0)))
        .toVar();
      If(
        bubble.w.greaterThan(0).and(h.greaterThan(0)).and(near.greaterThan(0)).and(near.lessThan(0.2)),
        () => {
          const n = offset.add(d.mul(near)).div(bubble.w).toVar();
          const facing = dot(n, d).negate().toVar();
          const shine = schlick(facing, 0.02).toVar();
          color.addAssign(
            light
              .mul(shine)
              .mul(studio(toWorld(reflect(d, n))))
              .mul(0.8)
          );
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
        }
      );
    });
  }

  /**
   * Foam as in photographs: beer makes a dense cream whose bubbles are too small to be told apart,
   * cola a coarse net of bubbles that lets the dark liquid through. No bubble is modelled on its
   * own: a sphere big enough to be seen would be far larger than the real ones.
   */
  private shadeFoam(
    p: Vec3,
    foam: Float,
    stride: Float,
    light: Vec3,
    color: Vec3,
    toWorld: (d: Vec3) => Vec3
  ): void {
    If(foam.greaterThan(0.07), () => {
      const bubble = cells(p.div(this.foamGrain.x)).toVar();
      // 0 in the middle of a bubble, 1 in the liquid walls between them.
      const wall = smoothstep(0.2, 0.72, bubble).toVar();
      const holes = this.foamGrain.y.mul(wall.oneMinus()).toVar();
      const thick = smoothstep(0.06, 0.42, foam.sub(holes.mul(0.14))).toVar();
      const cover = exp(thick.mul(holes.mul(0.8).oneMinus()).mul(stride).mul(-70))
        .oneMinus()
        .toVar();
      // Light scatters so much inside that only the side it comes from matters.
      const n = toWorld(vec3(p.x, 0.9, p.z).normalize());
      const shade = dot(n, vec3(-0.42, 0.62, 0.66))
        .mul(0.26)
        .add(0.95);
      const grain = wall.sub(0.5).mul(this.foamGrain.y.mul(0.5).add(0.1)).add(1);
      color.addAssign(
        light
          .mul(cover)
          .mul(mix(this.foamThin, this.foamThick, thick))
          .mul(shade.mul(grain))
      );
      light.mulAssign(cover.oneMinus());
    });
  }

  /** What the camera sees through the front of the bottle, without anything on the glass. */
  createMaterial(behind: (uv: THREE.Node<'vec2'>, ground: Vec3) => Vec3): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();
    material.fragmentNode = Fn(() => {
      // Nothing to trace behind the label. The margin keeps its edge clean.
      If(this.label.covers(positionLocal, -0.08), () => {
        Discard();
      });
      const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const view = positionLocal.sub(eye).normalize().toVar();
      const n = normalLocal.normalize().toVar();
      const toWorld = (v: Vec3) => modelWorldMatrix.mul(vec4(v, 0)).xyz;
      const inside = refract(view, n, this.wallIndex.reciprocal()).normalize();
      const ray = this.trace(positionLocal.sub(n.mul(0.012)), inside, {
        steps: QUALITY.traceSteps,
        toWorld,
      });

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
