export type EaseFn = (t: number) => number;

export const PI = Math.PI;
export const TAU = Math.PI * 2;
export const HALF_PI = Math.PI * 0.5;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function saturate(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function cMix(a: number, b: number, t: number): number {
  return a + (b - a) * saturate(t);
}

export function unMix(min: number, max: number, value: number): number {
  return (value - min) / (max - min);
}

export function cUnMix(min: number, max: number, value: number): number {
  return saturate((value - min) / (max - min));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = cUnMix(edge0, edge1, x);
  return t * t * (3 - 2 * t);
}

export function fit(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
  easeFn?: EaseFn
): number {
  let t = cUnMix(inMin, inMax, value);
  if (easeFn) t = easeFn(t);
  return mix(outMin, outMax, t);
}

export function unClampedFit(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number
): number {
  return mix(outMin, outMax, unMix(inMin, inMax, value));
}

export function loop(value: number, min: number, max: number): number {
  const range = max - min;
  return ((((value - min) % range) + range) % range) + min;
}

export function fract(value: number): number {
  return value - Math.floor(value);
}

export function powerTwoCeiling(value: number): number {
  if (value <= 1) return 1;
  return 1 << Math.ceil(Math.log2(value));
}

export function powerTwoFloor(value: number): number {
  if (value <= 1) return 1;
  return 1 << Math.floor(Math.log2(value));
}

export function normalizeAngle(angle: number): number {
  return loop(angle + PI, 0, TAU) - PI;
}

export function closestAngleTo(from: number, to: number): number {
  return from + normalizeAngle(to - from);
}

export function expDecay(current: number, target: number, lambda: number, dt: number): number {
  return mix(current, target, 1 - Math.exp(-lambda * dt));
}

/**
 * Deterministic seeded PRNG (sfc32 seeded via 4-lane Murmur-style string hash).
 */
export function getSeedRandomFn(seedStr: string): () => number {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;

  for (let i = 0; i < seedStr.length; i++) {
    const k = seedStr.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }

  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);

  let a = (h1 ^ h2 ^ h3 ^ h4) >>> 0;
  let b = (h2 ^ a) >>> 0;
  let c = (h3 ^ a) >>> 0;
  let d = (h4 ^ a) >>> 0;

  return () => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}
