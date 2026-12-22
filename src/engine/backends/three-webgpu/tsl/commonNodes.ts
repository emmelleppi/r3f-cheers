import {
  abs,
  cameraPosition,
  clamp,
  dot,
  exp,
  exp2,
  float,
  floor,
  fract,
  length,
  log2,
  max,
  mix,
  normalize,
  normalWorld,
  positionWorld,
  pow,
  screenUV,
  select,
  sign,
  smoothstep,
  sub,
  uint,
  vec2,
  vec3,
  vec4,
  viewportCoordinate,
} from 'three/tsl';
import type { Node } from 'three/webgpu';

export type FloatNode = Node<'float'>;
export type UintNode = Node<'uint'>;
export type Vec2Node = Node<'vec2'>;
export type Vec3Node = Node<'vec3'>;
export type Vec4Node = Node<'vec4'>;

/**
 * 32-bit PCG ALU hash returning [0, 1) — eliminates static per-instance random buffers.
 */
export function pcgHash01Node(n: UintNode): FloatNode {
  const state = n.mul(uint(747796405)).add(uint(2891336453));
  const shifted = state.shiftRight(state.shiftRight(uint(28)).add(uint(4))).bitXor(state);
  const word = shifted.mul(uint(277803737));
  const out = word.shiftRight(uint(22)).bitXor(word);
  return float(out).mul(1 / 4294967296);
}

/**
 * Interleaved Gradient Noise (Jimenez 2014) with golden-ratio temporal offset
 * (zero texture fetches).
 */
export function ignNode(coord: Vec2Node, frameSeed: FloatNode): FloatNode {
  const base = fract(dot(coord, vec2(0.06711056, 0.00583715)));
  return fract(float(52.9829189).mul(base).add(frameSeed));
}

/**
 * Triangular-PDF (TPDF) output dithering in [-1, 1] using 2 decorrelated IGN samples
 * (eliminates 8-bit banding cleanly without blue-noise texture fetches).
 */
export function tpdfDitherNode(coord: Vec2Node, frameSeed: FloatNode): FloatNode {
  const n1 = ignNode(coord, frameSeed);
  const n2 = ignNode(coord.add(vec2(17.0, 31.0)), frameSeed.add(0.381966));
  return n1.add(n2).sub(1.0);
}

/**
 * Exact-ULP stochastic dithering for rg11b10ufloat HDR targets:
 * cancels progressive GPU truncation darkening during temporal/ping-pong writes.
 */
export function ditherULPNode(rgb: Vec3Node, coord: Vec2Node, frameSeed: FloatNode): Vec3Node {
  const n = ignNode(coord, frameSeed).sub(0.5);
  const safeRgb = max(rgb, vec3(1e-6));
  const expRgb = floor(log2(safeRgb));
  // 11-bit R/G have 6 mantissa bits, 10-bit B has 5 mantissa bits
  const ulp = exp2(expRgb.sub(vec3(6.0, 6.0, 5.0)));
  return max(rgb.add(ulp.mul(n)), vec3(0.0));
}

/**
 * Fast 16-bit octahedral unit-vector encoding -> [-1, 1]^2 (Cigolle et al. 2014;
 * < 0.003 deg error with packSnorm2x16).
 */
export function octEncodeNode(n: Vec3Node): Vec2Node {
  const l1 = abs(n.x).add(abs(n.y)).add(abs(n.z));
  const p = n.xy.div(max(l1, float(1e-6)));
  const sx = select(p.x.greaterThanEqual(0.0), float(1.0), float(-1.0));
  const sy = select(p.y.greaterThanEqual(0.0), float(1.0), float(-1.0));
  const folded = vec2(sub(1.0, abs(p.y)).mul(sx), sub(1.0, abs(p.x)).mul(sy));
  return select(n.z.greaterThanEqual(0.0), p, folded);
}

/**
 * Decodes octahedral vec2 in [-1, 1]^2 back to a unit vec3.
 */
export function octDecodeNode(e: Vec2Node): Vec3Node {
  const z = sub(1.0, abs(e.x).add(abs(e.y)));
  const t = max(z.negate(), float(0.0));
  const sx = select(e.x.greaterThanEqual(0.0), float(-1.0), float(1.0));
  const sy = select(e.y.greaterThanEqual(0.0), float(-1.0), float(1.0));
  const x = e.x.add(t.mul(sx));
  const y = e.y.add(t.mul(sy));
  return normalize(vec3(x, y, z));
}

/**
 * Jimenez (2016) Multi-Bounce Colored AO cubic polynomial approximation
 * (preserves saturation in crevices). The fit holds for albedo in 0..1: HDR radiance passed in its place is
 * clamped, or occlusion would brighten it.
 */
export function multiBounceAONode(ao: FloatNode, albedo: Vec3Node): Vec3Node {
  const rho = clamp(albedo, 0.0, 1.0);
  const a = rho.mul(2.0404).sub(0.3324);
  const b = rho.mul(-4.7951).add(0.6417);
  const c = rho.mul(2.7552).add(0.6903);
  const x = clamp(ao, 0.0, 1.0);
  return max(vec3(x), a.mul(x).add(b).mul(x).add(c).mul(x));
}

/**
 * Karis tone compression c / (1 + max3(c)) for firefly-free bloom/bokeh/TAA filtering.
 */
export function karisCompressNode(rgb: Vec3Node): Vec3Node {
  const m = max(rgb.r, max(rgb.g, rgb.b));
  return rgb.div(m.add(1.0));
}

/**
 * Analytical Trowbridge-Reitz GGX NDF with soft specular cap (24.0) to prevent
 * sub-pixel specular aliasing on dense geometry (zero Three.js PBR overhead).
 */
export function ggxDistributionNode(ndh: FloatNode, roughness: FloatNode): FloatNode {
  const a = max(roughness.mul(roughness), float(0.04));
  const a2 = a.mul(a);
  const d = ndh.mul(ndh).mul(a2.sub(1.0)).add(1.0);
  const ndf = a2.div(max(float(Math.PI).mul(d).mul(d), float(1e-5)));
  return ndf.min(24.0);
}

/**
 * Lightweight zero-light-object custom directional + hemisphere + GGX shading helper
 * for lean `THREE.NodeMaterial` shaders (replaces heavy Three.js Lights + MeshStandardNodeMaterial).
 */
export function analyticKeyHemiShadeNode(params: {
  normalW: Vec3Node;
  viewDirW: Vec3Node;
  albedo: Vec3Node;
  roughness: FloatNode;
  metalness: FloatNode;
  keyDirW: Vec3Node;
  keyColor: Vec3Node;
  skyColor: Vec3Node;
  groundColor: Vec3Node;
}): Vec3Node {
  const N = normalize(params.normalW);
  const V = normalize(params.viewDirW);
  const L = normalize(params.keyDirW);
  const H = normalize(V.add(L));

  const ndl = clamp(dot(N, L), 0.0, 1.0);
  const ndv = clamp(dot(N, V), 0.001, 1.0);
  const ndh = clamp(dot(N, H), 0.0, 1.0);
  const hdv = clamp(dot(H, V), 0.0, 1.0);

  // Schlick Fresnel F0
  const f0 = mix(vec3(0.04), params.albedo, params.metalness);
  const fresnel = f0.add(sub(vec3(1.0), f0).mul(pow(sub(1.0, hdv), float(5.0))));

  // Diffuse (energy-conserving Lambert) + specular GGX lobe
  const kd = sub(vec3(1.0), fresnel).mul(sub(1.0, params.metalness));
  const diffuse = kd.mul(params.albedo).mul(1 / Math.PI);
  const D = ggxDistributionNode(ndh, params.roughness);
  const k = params.roughness.add(1.0).pow(2.0).div(8.0);
  const g1v = ndv.div(ndv.mul(sub(1.0, k)).add(k));
  const g1l = ndl.div(ndl.mul(sub(1.0, k)).add(k));
  const spec = fresnel
    .mul(D)
    .mul(g1v)
    .mul(g1l)
    .div(max(float(4.0).mul(ndv).mul(ndl), float(0.001)));

  const direct = diffuse.add(spec).mul(params.keyColor).mul(ndl);

  // Analytic hemisphere sky/ground ambient + subtle metallic env reflection
  const hemiT = N.y.mul(0.5).add(0.5);
  const hemiIrradiance = mix(params.groundColor, params.skyColor, hemiT);
  const ambient = params.albedo.mul(sub(1.0, params.metalness).mul(0.85).add(0.15)).mul(hemiIrradiance);

  return direct.add(ambient);
}

/**
 * Evaluates a 6-axis directional bake (Forge `daoP`/`daoN` self-shadow or `dthP`/`dthN`
 * directional thickness) along an object-space unit direction `dirLocal`.
 * Supports L1 (default) or L2 squared directional weighting.
 */
export function evaluate6AxisNode(
  neg6: Vec3Node,
  pos6: Vec3Node,
  dirLocal: Vec3Node,
  useL2 = false
): FloatNode {
  const chosen = mix(neg6, pos6, sign(dirLocal).mul(0.5).add(0.5));
  if (useL2) {
    const w2 = dirLocal.mul(dirLocal);
    return dot(w2, chosen);
  }
  const absDir = abs(dirLocal);
  const sum = max(absDir.x.add(absDir.y).add(absDir.z), float(1e-6));
  return dot(absDir, chosen).div(sum);
}

/**
 * View-space Schlick-style Fresnel factor using world position & normal.
 */
export function fresnelNode(power = 3.0): FloatNode {
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndv = clamp(dot(normalize(normalWorld), viewDir), 0.0, 1.0);
  return pow(sub(1.0, ndv), float(power));
}

/**
 * Inigo Quilez analytical exponential height fog.
 */
export function iqHeightFogNode(
  density: FloatNode,
  falloff: FloatNode,
  baseHeight: FloatNode
): FloatNode {
  const ray = positionWorld.sub(cameraPosition);
  const dist = length(ray);
  const rayDirY = ray.y.div(max(dist, 0.0001));
  const safeDirY = select(abs(rayDirY).lessThan(0.0001), sign(rayDirY).mul(0.0001).add(0.0001), rayDirY);
  const camHeight = cameraPosition.y.sub(baseHeight);
  const fogAmount = density
    .div(falloff)
    .mul(exp(camHeight.negate().mul(falloff)))
    .mul(sub(1.0, exp(dist.negate().mul(safeDirY).mul(falloff))))
    .div(safeDirY);
  return clamp(fogAmount, 0.0, 1.0);
}

export interface FinalGradeUniforms {
  aspect: FloatNode;
  saturation: FloatNode;
  contrast: FloatNode;
  brightness: FloatNode;
  tintColor: Vec3Node;
  tintStrength: FloatNode;
  vignetteStrength: FloatNode;
  vignetteSmoothness: FloatNode;
  ditherStrength: FloatNode;
  ditherSeed: FloatNode;
}

/**
 * Fused final post-processing node (replaces separate Final.frag FBO pass in WebGPU):
 * saturation, contrast, brightness, screen tint, aspect-corrected elliptical vignette,
 * and Triangular-PDF Interleaved Gradient Noise 1/255 anti-banding dithering.
 */
export function createFinalGradeNode(inputColor: Vec4Node, u: FinalGradeUniforms): Vec4Node {
  // Saturation
  const luma = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  let rgb = mix(vec3(luma), inputColor.rgb, u.saturation);

  // Contrast & brightness
  rgb = rgb.sub(0.5).mul(u.contrast).add(0.5).add(u.brightness);
  rgb = max(rgb, vec3(0.0));

  // Subtle screen-blend tint
  const screenTint = sub(1.0, sub(1.0, rgb).mul(sub(1.0, u.tintColor)));
  rgb = mix(rgb, screenTint, u.tintStrength);

  // Aspect-corrected elliptical vignette
  const centered = screenUV.sub(0.5);
  const aspectUv = vec2(centered.x.mul(u.aspect), centered.y);
  const dist = length(aspectUv);
  const vig = smoothstep(float(0.95), max(float(0.1), float(0.95).sub(u.vignetteSmoothness)), dist);
  rgb = rgb.mul(mix(float(1.0), vig, u.vignetteStrength));

  // TPDF IGN 1/255 dithering to eliminate banding on dark gradients
  const dither = tpdfDitherNode(viewportCoordinate.xy, u.ditherSeed).mul(u.ditherStrength).div(255.0);
  rgb = max(rgb.add(dither), vec3(0.0));

  return vec4(rgb, inputColor.a);
}
