import { clamp, dot, Fn, float, If, max, min, rtt, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { Vec4Node } from '../tsl/commonNodes';

/**
 * Custom FXAA 3.11 Console (Timothy Lottes) in pure TSL.
 * Ultra-lightweight 1-pass anti-aliasing fallback ideal for low-tier mobile devices
 * (~5-9 texture fetches, zero LUTs, operates in perceptual post-tonemapped space).
 */
export function buildCustomFxaaPass(
  sourceNode: Vec4Node,
  sourceTexObj: THREE.Texture,
  invResUniform: THREE.Node<'vec2'>
) {
  const lumaOf = (rgb: THREE.Node<'vec3'>) => dot(rgb, vec3(0.299, 0.587, 0.114));

  const fxaaNode = Fn(() => {
    const uv0 = uv();
    // Touch upstream node in uniform control flow to guarantee pass dependency
    const dep = sourceNode.rgb.mul(0.0);
    const inv = invResUniform;
    const halfInv = inv.mul(0.5);

    const rgbM = texture(sourceTexObj, uv0, float(0.0)).rgb;
    const rgbNW = texture(
      sourceTexObj,
      clamp(uv0.add(vec2(halfInv.x.negate(), halfInv.y.negate())), 0.0, 1.0),
      float(0.0)
    ).rgb;
    const rgbNE = texture(
      sourceTexObj,
      clamp(uv0.add(vec2(halfInv.x, halfInv.y.negate())), 0.0, 1.0),
      float(0.0)
    ).rgb;
    const rgbSW = texture(
      sourceTexObj,
      clamp(uv0.add(vec2(halfInv.x.negate(), halfInv.y)), 0.0, 1.0),
      float(0.0)
    ).rgb;
    const rgbSE = texture(
      sourceTexObj,
      clamp(uv0.add(vec2(halfInv.x, halfInv.y)), 0.0, 1.0),
      float(0.0)
    ).rgb;

    const lumaM = lumaOf(rgbM);
    const lumaNW = lumaOf(rgbNW);
    const lumaNE = lumaOf(rgbNE).add(1.0 / 384.0);
    const lumaSW = lumaOf(rgbSW);
    const lumaSE = lumaOf(rgbSE);

    const lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
    const lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
    const lumaRange = lumaMax.sub(lumaMin);

    const outRgb = rgbM.toVar();

    // Skip flat / low-contrast areas (threshold max(0.05, 0.125 * lumaMax))
    If(lumaRange.greaterThanEqual(max(float(0.05), lumaMax.mul(0.125))), () => {
      const dirX = lumaSW.add(lumaSE).sub(lumaNW.add(lumaNE));
      const dirY = lumaNW.add(lumaSW).sub(lumaNE.add(lumaSE));
      const dir = vec2(dirX, dirY).toVar();

      const dirAbsMin = min(dir.x.abs(), dir.y.abs()).mul(8.0);
      const rcpDirMin = float(1.0).div(max(dirAbsMin, float(1e-4)));
      const clampedDir = clamp(dir.mul(rcpDirMin), vec2(-2.0), vec2(2.0)).mul(inv).toVar();

      const rgbA = texture(sourceTexObj, clamp(uv0.sub(clampedDir.mul(0.5)), 0.0, 1.0), float(0.0))
        .rgb.add(texture(sourceTexObj, clamp(uv0.add(clampedDir.mul(0.5)), 0.0, 1.0), float(0.0)).rgb)
        .mul(0.5);

      const rgbB = rgbA.mul(0.5).add(
        texture(sourceTexObj, clamp(uv0.sub(clampedDir.mul(1.5)), 0.0, 1.0), float(0.0))
          .rgb.add(texture(sourceTexObj, clamp(uv0.add(clampedDir.mul(1.5)), 0.0, 1.0), float(0.0)).rgb)
          .mul(0.25)
      );

      const lumaB = lumaOf(rgbB);
      If(lumaB.lessThan(lumaMin).or(lumaB.greaterThan(lumaMax)), () => {
        outRgb.assign(rgbA);
      }).Else(() => {
        outRgb.assign(rgbB);
      });
    });

    return vec4(outRgb.add(dep), 1.0);
  })();

  const fxaaRtt = rtt(fxaaNode, null, null, {
    depthBuffer: false,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  fxaaRtt.renderTarget!.texture.name = 'Post.FXAA';
  return fxaaRtt;
}
