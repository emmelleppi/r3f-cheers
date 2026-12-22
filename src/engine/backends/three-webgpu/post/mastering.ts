import type { ToneMapMode } from '@core/Settings';
import {
  clamp,
  dot,
  Fn,
  float,
  If,
  length,
  log2,
  mat3,
  max,
  min,
  mix,
  pow,
  screenUV,
  select,
  smoothstep,
  sub,
  texture,
  uint,
  uv,
  vec2,
  vec3,
  vec4,
  viewportCoordinate,
} from 'three/tsl';
import type * as THREE from 'three/webgpu';
import {
  type FloatNode,
  pcgHash01Node,
  tpdfDitherNode,
  type Vec3Node,
  type Vec4Node,
} from '../tsl/commonNodes';

/**
 * Blender Rec.2020 AgX tone mapping (inset matrix -> log2 6th-order polynomial -> outset matrix).
 */
export function agxTonemapNode(linearRgb: Vec3Node): Vec3Node {
  const inset = mat3(
    0.842479062253094,
    0.0423282422610123,
    0.0423756549057051,
    0.0784335999999992,
    0.878468636469772,
    0.0784336,
    0.0792237451477643,
    0.0791661274605434,
    0.879142973793104
  );
  const outset = mat3(
    1.19687900512017,
    -0.0528968517574562,
    -0.0529716355144438,
    -0.0980208811401368,
    1.15190312990417,
    -0.0980434501171241,
    -0.0990297440797205,
    -0.0989611768448433,
    1.15107367264116
  );

  const val = max(inset.mul(max(linearRgb, vec3(0.0))), vec3(1e-6));
  const logV = clamp(log2(val).sub(-12.47393).div(16.5), 0.0, 1.0);
  const x2 = logV.mul(logV);
  const x4 = x2.mul(x2);
  const poly = x4
    .mul(x2)
    .mul(15.5)
    .add(x4.mul(logV).mul(-40.14))
    .add(x4.mul(31.96))
    .add(x2.mul(logV).mul(-6.868))
    .add(x2.mul(0.4298))
    .add(logV.mul(0.1191))
    .sub(0.00232);

  return clamp(outset.mul(poly), 0.0, 1.0);
}

/**
 * Hill ACES Filmic tone mapping.
 */
export function acesTonemapNode(linearRgb: Vec3Node): Vec3Node {
  const x = max(linearRgb, vec3(0.0));
  const num = x.mul(x.mul(2.51).add(0.03));
  const den = x.mul(x.mul(2.43).add(0.59)).add(0.14);
  return clamp(num.div(max(den, vec3(1e-5))), 0.0, 1.0);
}

/**
 * Khronos PBR Neutral tone mapping.
 */
export function neutralTonemapNode(linearRgb: Vec3Node): Vec3Node {
  const x = max(linearRgb, vec3(0.0));
  const startCompression = float(0.76);
  const desaturation = float(0.15);
  const peak = max(x.r, max(x.g, x.b));
  const d = sub(1.0, startCompression);
  const newPeak = sub(1.0, d.mul(d).div(peak.add(d).sub(startCompression)));
  const compressed = x.mul(newPeak.div(max(peak, float(1e-5))));
  const g = sub(1.0, float(1.0).div(desaturation.mul(peak.sub(newPeak)).add(1.0)));
  const mapped = mix(compressed, vec3(newPeak), g);
  return clamp(select(peak.lessThan(startCompression), x, mapped), 0.0, 1.0);
}

/**
 * Exact piecewise Linear -> sRGB transfer.
 */
export function linearToSrgbNode(lin: Vec3Node): Vec3Node {
  const c = clamp(lin, 0.0, 1.0);
  const lo = c.mul(12.92);
  const hi = pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4))
    .mul(1.055)
    .sub(0.055);
  return vec3(
    select(c.r.lessThanEqual(0.0031308), lo.r, hi.r),
    select(c.g.lessThanEqual(0.0031308), lo.g, hi.g),
    select(c.b.lessThanEqual(0.0031308), lo.b, hi.b)
  );
}

export interface PreAATonemapUniforms {
  exposure: FloatNode;
  saturation: FloatNode;
  contrast: FloatNode;
  brightness: FloatNode;
  tintColor: Vec3Node;
  tintStrength: FloatNode;
}

/**
 * Pre-AA linear grading + custom tone mapping + sRGB conversion.
 * Running tonemap before AA keeps SMAA / TRAA / FXAA working in perceptual space with zero HDR ringing.
 */
export function createPreAATonemapNode(
  hdrColor: Vec4Node,
  mode: ToneMapMode,
  u: PreAATonemapUniforms
): Vec4Node {
  return Fn(() => {
    const rgb = max(hdrColor.rgb.mul(u.exposure), vec3(0.0)).toVar();

    // Linear-space saturation
    const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb.assign(max(mix(vec3(luma), rgb, u.saturation), vec3(0.0)));

    // Tone mapping
    const mapped =
      mode === 'aces'
        ? acesTonemapNode(rgb)
        : mode === 'neutral'
          ? neutralTonemapNode(rgb)
          : agxTonemapNode(rgb);

    // Perceptual contrast, brightness, and screen-blend tint
    const out = linearToSrgbNode(mapped).toVar();
    out.assign(clamp(out.sub(0.5).mul(u.contrast).add(0.5).add(u.brightness), 0.0, 1.0));

    If(u.tintStrength.greaterThan(0.001), () => {
      const screenTint = sub(vec3(1.0), sub(vec3(1.0), out).mul(sub(vec3(1.0), u.tintColor)));
      out.assign(mix(out, screenTint, u.tintStrength));
    });

    return vec4(out, hdrColor.a);
  })();
}

export interface FinalMasteringUniforms {
  aspect: FloatNode;
  invRes: THREE.Node<'vec2'>;
  sharpenStrength: FloatNode;
  chromaticAberration: FloatNode;
  filmGrainStrength: FloatNode;
  vignetteStrength: FloatNode;
  vignetteSmoothness: FloatNode;
  ditherStrength: FloatNode;
  ditherSeed: FloatNode;
}

/**
 * Final Post-AA Mastering Pass (0 extra FBOs — fused directly onto the final swapchain write):
 * - Clamped 4-neighbor CAS-lite sharpening (ideal post-TRAA / post-FXAA, zero haloing)
 * - Radial chromatic aberration (0 cost when == 0)
 * - Aspect-corrected elliptical vignette
 * - Luma-masked PCG32 triangular-PDF film grain (0 cost when == 0)
 * - Final 1/255 TPDF Interleaved Gradient Noise dithering right before 8-bit canvas quantization
 */
export function createFinalMasteringNode(
  aaSourceNode: Vec4Node,
  aaTexObj: THREE.Texture | null,
  u: FinalMasteringUniforms
): Vec4Node {
  return Fn(() => {
    const uv0 = uv();
    const base = aaSourceNode;
    const rgb = base.rgb.toVar();

    // 1. Optional clamped 4-neighbor CAS-lite sharpening
    if (aaTexObj) {
      If(u.sharpenStrength.greaterThan(0.001), () => {
        const dx = vec2(u.invRes.x, 0.0);
        const dy = vec2(0.0, u.invRes.y);
        const cL = texture(aaTexObj, clamp(uv0.sub(dx), 0.0, 1.0), float(0.0)).rgb;
        const cR = texture(aaTexObj, clamp(uv0.add(dx), 0.0, 1.0), float(0.0)).rgb;
        const cD = texture(aaTexObj, clamp(uv0.sub(dy), 0.0, 1.0), float(0.0)).rgb;
        const cU = texture(aaTexObj, clamp(uv0.add(dy), 0.0, 1.0), float(0.0)).rgb;

        const mn = min(rgb, min(min(cL, cR), min(cD, cU)));
        const mx = max(rgb, max(max(cL, cR), max(cD, cU)));
        const avg = cL.add(cR).add(cD).add(cU).mul(0.25);
        const sharp = rgb.add(rgb.sub(avg).mul(u.sharpenStrength));
        rgb.assign(clamp(sharp, mn, mx));
      });

      // 2. Optional radial chromatic aberration
      If(u.chromaticAberration.greaterThan(0.0001), () => {
        const dir = uv0.sub(0.5);
        const shift = dir.mul(dot(dir, dir)).mul(u.chromaticAberration);
        const r = texture(aaTexObj, clamp(uv0.add(shift), 0.0, 1.0), float(0.0)).r;
        const b = texture(aaTexObj, clamp(uv0.sub(shift), 0.0, 1.0), float(0.0)).b;
        rgb.assign(vec3(r, rgb.g, b));
      });
    }

    // 3. Aspect-corrected elliptical vignette
    If(u.vignetteStrength.greaterThan(0.001), () => {
      const centered = screenUV.sub(0.5);
      const aspectUv = vec2(centered.x.mul(u.aspect), centered.y);
      const dist = length(aspectUv);
      const vig = smoothstep(float(0.95), max(float(0.1), float(0.95).sub(u.vignetteSmoothness)), dist);
      rgb.mulAssign(mix(float(1.0), vig, u.vignetteStrength));
    });

    // 4. Optional luma-masked PCG32 triangular-PDF film grain (peaks in midtones 4*L*(1-L))
    If(u.filmGrainStrength.greaterThan(0.001), () => {
      const px = viewportCoordinate.xy;
      const seedU = uint(px.x.toInt())
        .add(uint(px.y.toInt()).mul(uint(4099)))
        .add(uint(u.ditherSeed.mul(1000.0).toInt()));
      const g1 = pcgHash01Node(seedU);
      const g2 = pcgHash01Node(seedU.add(uint(7919)));
      const tpdfGrain = g1.add(g2).sub(1.0);
      const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      const midWeight = clamp(luma.mul(sub(1.0, luma)).mul(4.0), 0.15, 1.0);
      rgb.addAssign(vec3(tpdfGrain.mul(u.filmGrainStrength).mul(midWeight).mul(0.08)));
    });

    // 5. Final 1/255 TPDF IGN dithering right before 8-bit swapchain output
    If(u.ditherStrength.greaterThan(0.001), () => {
      const dither = tpdfDitherNode(viewportCoordinate.xy, u.ditherSeed)
        .mul(u.ditherStrength)
        .div(255.0);
      rgb.addAssign(vec3(dither));
    });

    return vec4(clamp(rgb, 0.0, 1.0), base.a);
  })();
}
