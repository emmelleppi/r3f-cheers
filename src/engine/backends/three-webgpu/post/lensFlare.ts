import {
  abs,
  clamp,
  dot,
  Fn,
  float,
  If,
  max,
  mix,
  rtt,
  smoothstep,
  sqrt,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec3Node, Vec4Node } from '../tsl/commonNodes';

export interface LensFlareUniforms {
  aspect: FloatNode;
  intensity: FloatNode;
  threshold: FloatNode;
  ghosts: FloatNode;
  halo: FloatNode;
  chromatic: FloatNode;
}

export interface LensFlarePassOptions {
  sourceNode: Vec4Node;
  sourceTexObj: THREE.Texture;
  /**
   * Inner-to-extended UV scale when sampling a zero-padded blurred texture (`w / W`, e.g. `384 / 512`
   * from `CustomFftBloomNode`). Values `< 1` mean the source preserves blur spill outside `[0, 1]`,
   * eliminating rectangular clipped ghosts near screen edges without a rectangular edge mask.
   */
  uvScale?: number;
  uvOffset?: number;
  useRg11b10: boolean;
  u: LensFlareUniforms;
}

/**
 * Custom 0.25x Screen-Space Optical Lens Flare (zero extra high-pass — reuses bloom output):
 * - 4 chromatic internal lens ghosts along the optical axis with cubic radial falloff
 * - When sampling a zero-padded FFT source (`uvScale < 1`), lets ghost UVs read freely into the
 *   padded blur margin (`uvExt = 0.5 + (u - 0.5) * uvScale`, `ClampToEdge` on the black outer border)
 *   eliminating rectangular cuts on highlights near screen edges
 * - Circular optical chromatic halo ring
 */
export function buildCustomLensFlarePass(opts: LensFlarePassOptions) {
  const { sourceNode, sourceTexObj, uvScale = 1.0, uvOffset = 0.0, useRg11b10, u } = opts;
  const hasExtendedMargin = uvScale < 0.999;

  // Map virtual screen UV `p` into the source texture:
  // - Extended padded source (FFT): do NOT clamp `p` to [0, 1]; allow reading blur spill into the black-bordered margin.
  // - Unpadded source (pyramid): clamp `p` to inner texel bounds.
  const mapUv = (p: THREE.Node<'vec2'>) =>
    hasExtendedMargin
      ? clamp(p.mul(float(uvScale)).add(float(uvOffset)), vec2(0.001), vec2(0.999))
      : clamp(p, vec2(0.002), vec2(0.998));

  const sampleFlareChroma = (p: THREE.Node<'vec2'>) => {
    // Dispersion scales each color around the center. A fixed offset would grow with the ghost magnification
    // and split the large ghosts into separate red, green and blue shapes.
    const ca = p.sub(0.5).mul(2.0).mul(u.chromatic);
    // Threshold by the brightest channel: channel by channel it would turn a cyan light into green and blue spots.
    const above = (at: THREE.Node<'vec2'>): Vec3Node => {
      const c = texture(sourceTexObj, mapUv(at), float(0.0)).rgb.toVar();
      const peak = max(c.r, max(c.g, c.b)).toVar();
      return c.mul(max(peak.sub(u.threshold), 0.0).div(max(peak, float(1e-3))));
    };
    const raw = vec3(above(p.add(ca)).r, above(p).g, above(p.sub(ca)).b);
    // Soft HDR shoulder prevents single spikes from creating blown-out circles
    return raw.div(raw.mul(0.18).add(1.0));
  };

  const flareNode = Fn(() => {
    const uv0 = uv();
    const depTouch = sourceNode.rgb.mul(0.0);
    const accum = vec3(0.0).toVar();

    If(u.intensity.greaterThan(0.001), () => {
      const flipped = vec2(1.0).sub(uv0).toVar();
      const toCenter = vec2(0.5).sub(flipped).toVar();
      const dirLen = max(sqrt(dot(toCenter, toCenter)), float(1e-4));
      const dirNorm = toCenter.div(dirLen).toVar();

      // A. 4 Chromatic Internal Ghosts along optical axis
      If(u.ghosts.greaterThan(0.001), () => {
        const ghostVec = toCenter.mul(0.45).toVar();
        const ghostTints = [
          vec3(0.58, 0.88, 1.0),
          vec3(0.38, 0.66, 1.0),
          vec3(0.76, 0.58, 1.0),
          vec3(0.42, 0.94, 0.96),
        ];
        const ghostAccum = vec3(0.0).toVar();

        for (let i = 0; i < 4; i++) {
          const gUv = flipped.add(ghostVec.mul(float(i + 1))).toVar();
          const dC = gUv.sub(vec2(0.5));
          const distC = sqrt(dot(dC, dC));

          // With extended FFT margin, allow reading outside [0, 1] up to the padded texture boundary
          // so highlights near screen borders never get sliced into straight rectangles.
          const radLimit = hasExtendedMargin ? Math.SQRT1_2 / uvScale : Math.SQRT1_2;
          const radT = clamp(float(1.0).sub(distC.div(radLimit)), 0.0, 1.0).toVar();

          let weight = radT.mul(radT).mul(radT);
          if (hasExtendedMargin) {
            const extUv = gUv.mul(float(uvScale)).add(float(uvOffset));
            const inBounds = extUv.x
              .greaterThan(0.002)
              .and(extUv.x.lessThan(0.998))
              .and(extUv.y.greaterThan(0.002))
              .and(extUv.y.lessThan(0.998));
            weight = weight.mul(inBounds.toFloat());
          } else {
            const eX = smoothstep(float(0.0), float(0.09), gUv.x).mul(
              smoothstep(float(1.0), float(0.91), gUv.x)
            );
            const eY = smoothstep(float(0.0), float(0.09), gUv.y).mul(
              smoothstep(float(1.0), float(0.91), gUv.y)
            );
            weight = weight.mul(eX).mul(eY);
          }

          const w = weight.toVar();
          If(w.greaterThan(0.002), () => {
            const c = sampleFlareChroma(gUv);
            ghostAccum.addAssign(c.mul(ghostTints[i]!).mul(w));
          });
        }

        accum.addAssign(ghostAccum.mul(u.ghosts).mul(0.55));
      });

      // B. Circular Optical Lens Halo Ring
      If(u.halo.greaterThan(0.001), () => {
        const haloUv = flipped.add(dirNorm.mul(0.42)).toVar();
        const hDelta = vec2(0.5)
          .sub(haloUv)
          .mul(vec2(mix(float(1.0), u.aspect, 0.55), float(1.0)));
        const hDist = sqrt(dot(hDelta, hDelta));
        const rT = clamp(float(1.0).sub(abs(hDist.sub(0.34)).mul(5.5)), 0.0, 1.0).toVar();
        const ring = rT.mul(rT).mul(rT).toVar();
        If(ring.greaterThan(0.002), () => {
          const hCol = sampleFlareChroma(haloUv);
          accum.addAssign(
            hCol
              .mul(vec3(0.48, 0.8, 1.0))
              .mul(ring)
              .mul(u.halo)
              .mul(0.65)
          );
        });
      });
    });

    return vec4(accum.mul(u.intensity).add(depTouch), 0.0);
  })();

  const flareRtt = rtt(flareNode, null, null, {
    depthBuffer: false,
    format: useRg11b10 ? THREE.RGBFormat : THREE.RGBAFormat,
    type: useRg11b10 ? THREE.UnsignedInt101111Type : THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  flareRtt.setResolutionScale(0.25);
  flareRtt.renderTarget!.texture.name = 'Post.LensFlare';
  return flareRtt;
}
