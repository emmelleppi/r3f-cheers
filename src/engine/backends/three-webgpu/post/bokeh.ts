import {
  abs,
  clamp,
  cos,
  Fn,
  float,
  If,
  max,
  mix,
  perspectiveDepthToViewZ,
  rtt,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
  viewportCoordinate,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { type FloatNode, ignNode, type Vec4Node } from '../tsl/commonNodes';

const GOLDEN_ANGLE = 2.399963229728653;

function makeVogelDisc(count: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const r = Math.sqrt((i + 0.5) / count);
    const a = i * GOLDEN_ANGLE;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

const VOGEL_SMALL = makeVogelDisc(8);
const VOGEL_WIDE_TEMPORAL = makeVogelDisc(20);
const VOGEL_WIDE_STATIC = makeVogelDisc(28);

export interface BokehUniforms {
  aspect: FloatNode;
  camNear: FloatNode;
  camFar: FloatNode;
  focusDistance: FloatNode;
  aperture: FloatNode;
  maxBlur: FloatNode;
  ditherSeed: FloatNode;
}

export interface BokehPassResult {
  /** Full-resolution image with the blur composited over it */
  bokehNode: Vec4Node;
  disposables: Array<{ dispose(): void }>;
}

/**
 * 100% Custom 2-Pass CoC-Gated Optical Bokeh (half-res):
 * - Replaces Three.js stock 9-pass / 160-tap DepthOfFieldNode with 2 lean half-res passes
 * - Pass 1 (`DoF.Pre`): linear HDR + signed CoC in `[-1 near .. 0 sharp .. +1 far]`
 * - Pass 2 (`DoF.Bokeh`): early-outs sharp pixels (`effCoc <= 0.015`), adapts Vogel disc taps
 *   (8 taps mild blur, 20 temporal / 28 static wide blur) with near/far physical CoC gating
 */
export function buildCustomBokehPasses(
  sceneColorNode: Vec4Node,
  sceneDepthNode: THREE.TextureNode,
  sceneDepthTexObj: THREE.Texture,
  useTemporal: boolean,
  u: BokehUniforms
): BokehPassResult {
  /** Signed circle of confusion: `[-1 near .. 0 sharp .. +1 far]` */
  const cocAt = (depth: FloatNode): FloatNode => {
    const viewZ = perspectiveDepthToViewZ(depth, u.camNear, u.camFar).negate();
    const signedCoc = viewZ
      .sub(u.focusDistance)
      .div(max(viewZ, float(0.05)))
      .mul(u.aperture)
      .mul(2.5);
    return clamp(signedCoc, float(-1.0), float(1.0));
  };

  const preNode = Fn(() => {
    const uv0 = uv();
    return vec4(sceneColorNode.rgb, cocAt(sceneDepthNode.sample(uv0).r));
  })();

  const preRtt = rtt(preNode, null, null, {
    depthBuffer: false,
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  preRtt.setResolutionScale(0.5);
  preRtt.renderTarget!.texture.name = 'Post.DoFPre';

  const preTex = preRtt.renderTarget!.texture;
  const wideDisc = useTemporal ? VOGEL_WIDE_TEMPORAL : VOGEL_WIDE_STATIC;

  const bokehNode = Fn(() => {
    const uv0 = uv();
    const depPre = (preRtt as unknown as Vec4Node).rgb.mul(0.0);
    const center = texture(preTex, uv0, float(0.0)).toVar();
    const centerCoc = center.a;
    const absCenterCoc = abs(centerCoc).toVar();

    const ang = ignNode(viewportCoordinate.xy, u.ditherSeed).mul(Math.PI * 2);
    const ca = cos(ang).toVar();
    const sa = sin(ang).toVar();
    const discRadius = vec2(u.maxBlur.mul(0.024).div(u.aspect), u.maxBlur.mul(0.024)).toVar();

    // Foreground spill: a neighbor counts when its own blur reaches this pixel. The rotated disc avoids printing
    // the probe pattern around small foreground objects.
    const nearSpill = max(centerCoc.negate(), 0.0).toVar();
    for (const [ox, oy] of VOGEL_SMALL) {
      const offset = vec2(ca.mul(ox).sub(sa.mul(oy)), sa.mul(ox).add(ca.mul(oy))).mul(discRadius);
      const coc = texture(preTex, clamp(uv0.add(offset), 0.0, 1.0), float(0.0)).a.negate();
      nearSpill.assign(max(nearSpill, coc.mul(smoothstep(-0.1, 0.1, coc.sub(Math.hypot(ox, oy))))));
    }
    const effCoc = max(absCenterCoc, nearSpill).toVar();

    const outRgb = center.rgb.toVar();

    If(effCoc.greaterThan(0.015), () => {
      const radiusUV = discRadius.mul(effCoc).toVar();

      const accum = vec3(0.0).toVar();
      const wSum = float(0.0).toVar();

      const gatherDisc = (disc: Array<[number, number]>) => {
        for (let i = 0; i < disc.length; i++) {
          const [ox, oy] = disc[i]!;
          const rx = float(ox).mul(ca).sub(float(oy).mul(sa));
          const ry = float(ox).mul(sa).add(float(oy).mul(ca));
          const sUv = clamp(uv0.add(vec2(rx.mul(radiusUV.x), ry.mul(radiusUV.y))), 0.0, 1.0);
          const s = texture(preTex, sUv, float(0.0));
          const tapCoc = s.a;
          const absTap = abs(tapCoc);

          // Near-field samples always bleed over background; far samples gated by center CoC
          const gate = smoothstep(float(0.0), max(effCoc, float(0.02)), absTap);
          const behindMask = smoothstep(centerCoc.sub(0.05), centerCoc.add(0.05), tapCoc);
          const isNearTap = smoothstep(float(0.0), float(-0.02), tapCoc);
          const w = max(isNearTap, behindMask.mul(gate)).mul(absTap.add(0.05));

          accum.addAssign(s.rgb.mul(w));
          wSum.addAssign(w);
        }
      };

      If(effCoc.lessThan(0.34), () => {
        gatherDisc(VOGEL_SMALL);
      }).Else(() => {
        gatherDisc(wideDisc);
      });

      outRgb.assign(accum.div(max(wSum, float(1e-4))));
    });

    // Touch depth texture in uniform flow so PassNode dependency is preserved
    const depthTouch = texture(sceneDepthTexObj, uv0, float(0.0)).r.mul(0.0);
    return vec4(outRgb.add(depPre).add(depthTouch), nearSpill);
  })();

  const bokehRtt = rtt(bokehNode, null, null, {
    depthBuffer: false,
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  bokehRtt.setResolutionScale(0.5);
  bokehRtt.renderTarget!.texture.name = 'Post.DoFBokeh';

  // Focused pixels keep the full-resolution image. The gather covers the far field, by the depth of the pixel
  // itself, and whatever a blurred foreground spills over.
  const blurred = bokehRtt as unknown as Vec4Node;
  const blurAmount = max(abs(cocAt(sceneDepthNode.r)), blurred.a);
  const composite = mix(sceneColorNode.rgb, blurred.rgb, smoothstep(0.015, 0.08, blurAmount));

  return {
    bokehNode: vec4(composite, sceneColorNode.a),
    disposables: [preRtt, bokehRtt],
  };
}
