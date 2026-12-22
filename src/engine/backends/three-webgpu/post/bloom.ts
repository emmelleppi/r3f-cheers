import {
  clamp,
  dot,
  Fn,
  float,
  max,
  mix,
  rtt,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FloatNode, Vec3Node, Vec4Node } from '../tsl/commonNodes';

export interface PyramidBloomUniforms {
  strength: FloatNode;
  radius: FloatNode;
  threshold: FloatNode;
  invRes: THREE.Node<'vec2'>;
}

export interface PyramidBloomResult {
  /** Final blurred bloom texture node (half-res) */
  bloomNode: Vec4Node;
  /** Quarter-res level before the bloom strength: the lens flare reads it with no extra high-pass */
  flareSourceNode: Vec4Node;
  flareSourceTexObj: THREE.Texture;
  /** Internal RTT nodes to dispose on graph rebuild */
  disposables: Array<{ dispose(): void }>;
}

const MIP_SCALES = [0.5, 0.25, 0.125, 0.0625, 0.03125] as const;

function karisWeight(rgb: Vec3Node): FloatNode {
  const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  return float(1.0).div(luma.add(1.0));
}

function softThreshold(rgb: Vec3Node, threshold: FloatNode): Vec3Node {
  const luma = max(rgb.r, max(rgb.g, rgb.b));
  const softKnee = threshold.mul(0.5);
  const w = smoothstep(max(threshold.sub(softKnee), float(0.0)), threshold.add(softKnee), luma);
  return max(rgb.mul(w), vec3(0.0));
}

/**
 * 100% Custom Jimenez (2014) 13-tap Karis-averaged Dual-Pyramid Bloom in TSL.
 * - Replaces Three.js stock BloomNode with true anti-firefly Karis weighting on prefilter
 * - 5-level downsample chain (13-tap Gaussian-like filter) -> 4-level 9-tap tent upsample cascade
 * - Uses RG11B10UFloat when supported (halves VRAM & bandwidth vs RGBA16F)
 */
export function buildCustomPyramidBloom(
  sceneColorNode: Vec4Node,
  sceneColorTexObj: THREE.Texture,
  useRg11b10: boolean,
  u: PyramidBloomUniforms
): PyramidBloomResult {
  const disposables: Array<{ dispose(): void }> = [];
  const rtOpts = {
    depthBuffer: false,
    format: useRg11b10 ? THREE.RGBFormat : THREE.RGBAFormat,
    type: useRg11b10 ? THREE.UnsignedInt101111Type : THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  };

  const downRtts: ReturnType<typeof rtt>[] = [];

  for (let i = 0; i < MIP_SCALES.length; i++) {
    const scale = MIP_SCALES[i]!;
    const srcNode = i === 0 ? sceneColorNode : (downRtts[i - 1]! as unknown as Vec4Node);
    const srcTex = i === 0 ? sceneColorTexObj : downRtts[i - 1]!.renderTarget!.texture;
    const prevScale = i === 0 ? 1.0 : MIP_SCALES[i - 1]!;
    const isPrefilter = i === 0;

    const downNode = Fn(() => {
      const uv0 = uv();
      const dep = srcNode.rgb.mul(0.0);
      const texel = u.invRes.div(float(prevScale)).toVar();

      const s = (ox: number, oy: number): Vec3Node => {
        const c = texture(
          srcTex,
          clamp(uv0.add(vec2(texel.x.mul(ox), texel.y.mul(oy))), 0.0, 1.0),
          float(0.0)
        ).rgb;
        return isPrefilter ? softThreshold(c, u.threshold) : c;
      };

      // Jimenez 13-tap pattern
      const a = s(-2, 2);
      const b = s(0, 2);
      const c = s(2, 2);
      const d = s(-2, 0);
      const e = s(0, 0);
      const f = s(2, 0);
      const g = s(-2, -2);
      const h = s(0, -2);
      const ii = s(2, -2);
      const j = s(-1, 1);
      const k = s(1, 1);
      const l = s(-1, -1);
      const m = s(1, -1);

      let result: Vec3Node;
      if (isPrefilter) {
        // Karis-averaged 5 quads eliminate sub-pixel specular fireflies
        const g0 = j.add(k).add(l).add(m).mul(0.25);
        const g1 = a.add(b).add(d).add(e).mul(0.25);
        const g2 = b.add(c).add(e).add(f).mul(0.25);
        const g3 = d.add(e).add(g).add(h).mul(0.25);
        const g4 = e.add(f).add(h).add(ii).mul(0.25);

        const w0 = karisWeight(g0).mul(0.5);
        const w1 = karisWeight(g1).mul(0.125);
        const w2 = karisWeight(g2).mul(0.125);
        const w3 = karisWeight(g3).mul(0.125);
        const w4 = karisWeight(g4).mul(0.125);
        const wSum = max(w0.add(w1).add(w2).add(w3).add(w4), float(1e-5));
        result = g0.mul(w0).add(g1.mul(w1)).add(g2.mul(w2)).add(g3.mul(w3)).add(g4.mul(w4)).div(wSum);
      } else {
        result = e
          .mul(0.125)
          .add(j.add(k).add(l).add(m).mul(0.125))
          .add(b.add(d).add(f).add(h).mul(0.0625))
          .add(a.add(c).add(g).add(ii).mul(0.03125));
      }

      return vec4(result.add(dep), 1.0);
    })();

    const downRtt = rtt(downNode, null, null, rtOpts);
    downRtt.setResolutionScale(scale);
    downRtt.renderTarget!.texture.name = `Post.BloomDown${i}`;
    downRtts.push(downRtt);
    disposables.push(downRtt);
  }

  // 4-level 9-tap tent upsample cascade (mip 4 -> mip 0)
  let currentUp: ReturnType<typeof rtt> = downRtts[downRtts.length - 1]!;
  let quarterUp = currentUp;

  for (let i = MIP_SCALES.length - 2; i >= 0; i--) {
    const scale = MIP_SCALES[i]!;
    const lowRtt = currentUp;
    const highRtt = downRtts[i]!;
    const lowScale = MIP_SCALES[i + 1]!;
    const isFinal = i === 0;

    const upNode = Fn(() => {
      const uv0 = uv();
      const depLow = (lowRtt as unknown as Vec4Node).rgb.mul(0.0);
      const depHigh = (highRtt as unknown as Vec4Node).rgb.mul(0.0);
      const texel = u.invRes.div(float(lowScale)).mul(u.radius.add(0.45)).toVar();
      const lowTex = lowRtt.renderTarget!.texture;
      const highTex = highRtt.renderTarget!.texture;

      const tap = (ox: number, oy: number) =>
        texture(lowTex, clamp(uv0.add(vec2(texel.x.mul(ox), texel.y.mul(oy))), 0.0, 1.0), float(0.0))
          .rgb;

      const tent = tap(-1, 1)
        .add(tap(1, 1))
        .add(tap(-1, -1))
        .add(tap(1, -1))
        .mul(1 / 16)
        .add(
          tap(0, 1)
            .add(tap(-1, 0))
            .add(tap(1, 0))
            .add(tap(0, -1))
            .mul(2 / 16)
        )
        .add(tap(0, 0).mul(4 / 16));

      const high = texture(highTex, uv0, float(0.0)).rgb;
      const blended = mix(high, high.add(tent), clamp(u.radius, 0.0, 1.0));
      const finalRgb = isFinal ? blended.mul(u.strength) : blended;
      return vec4(finalRgb.add(depLow).add(depHigh), 1.0);
    })();

    const upRtt = rtt(upNode, null, null, rtOpts);
    upRtt.setResolutionScale(scale);
    upRtt.renderTarget!.texture.name = `Post.BloomUp${i}`;
    disposables.push(upRtt);
    currentUp = upRtt;
    if (i === 1) quarterUp = upRtt;
  }

  return {
    bloomNode: currentUp as unknown as Vec4Node,
    flareSourceNode: quarterUp as unknown as Vec4Node,
    flareSourceTexObj: quarterUp.renderTarget!.texture,
    disposables,
  };
}
