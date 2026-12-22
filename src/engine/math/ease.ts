import type { EaseFn } from './math';

export const linear: EaseFn = (t) => t;

// Power 1 (Sine)
export const sineIn: EaseFn = (t) => 1 - Math.cos(t * (Math.PI * 0.5));
export const sineOut: EaseFn = (t) => Math.sin(t * (Math.PI * 0.5));
export const sineInOut: EaseFn = (t) => 0.5 * (1 - Math.cos(Math.PI * t));

// Power 2 (Quad)
export const quadIn: EaseFn = (t) => t * t;
export const quadOut: EaseFn = (t) => t * (2 - t);
export const quadInOut: EaseFn = (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t);

// Power 3 (Cubic)
export const cubicIn: EaseFn = (t) => t * t * t;
export const cubicOut: EaseFn = (t) => {
  const f = t - 1;
  return f * f * f + 1;
};
export const cubicInOut: EaseFn = (t) =>
  t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1;

// Power 4 (Quart)
export const quartIn: EaseFn = (t) => t * t * t * t;
export const quartOut: EaseFn = (t) => 1 - (1 - t) ** 4;
export const quartInOut: EaseFn = (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - 8 * (1 - t) ** 4);

// Power 5 (Quint)
export const quintIn: EaseFn = (t) => t * t * t * t * t;
export const quintOut: EaseFn = (t) => 1 + (t - 1) ** 5;
export const quintInOut: EaseFn = (t) => (t < 0.5 ? 16 * t * t * t * t * t : 1 + 16 * (t - 1) ** 5);

// Power 6 (Expo)
export const expoIn: EaseFn = (t) => (t === 0 ? 0 : 2 ** (10 * (t - 1)));
export const expoOut: EaseFn = (t) => (t === 1 ? 1 : 1 - 2 ** (-10 * t));
export const expoInOut: EaseFn = (t) => {
  if (t === 0 || t === 1) return t;
  return t < 0.5 ? 0.5 * 2 ** (20 * t - 10) : 1 - 0.5 * 2 ** (-20 * t + 10);
};

export const backOut: EaseFn = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};

/**
 * Creates a CSS-compatible cubic-bezier(x1, y1, x2, y2) easing function
 * using Newton-Raphson with binary-search fallback.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EaseFn {
  const sampleCurve = (a: number, b: number, t: number): number =>
    (((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t + 3 * a) * t;
  const sampleDerivative = (a: number, b: number, t: number): number =>
    (3 * (1 - 3 * b + 3 * a) * t + 2 * (3 * b - 6 * a)) * t + 3 * a;

  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;

    let t = x;
    for (let i = 0; i < 6; i++) {
      const err = sampleCurve(x1, x2, t) - x;
      if (Math.abs(err) < 1e-6) return sampleCurve(y1, y2, t);
      const d = sampleDerivative(x1, x2, t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }

    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 12; i++) {
      const val = sampleCurve(x1, x2, t);
      if (Math.abs(val - x) < 1e-6) break;
      if (val < x) lo = t;
      else hi = t;
      t = 0.5 * (lo + hi);
    }

    return sampleCurve(y1, y2, t);
  };
}

export const expoSoftOut = cubicBezier(0.3, 0, 0, 1);

/**
 * Compact power-scale easing registry (1=sine, 2=quad, 3=cubic, 4=quart, 5=quint, 6=expo).
 * Typical editorial UI rhythm: enter slow & crisp (o5/o6, 0.9-1.4s), exit fast (o4/o5, 0.35-0.5s).
 */
export const EASES = {
  linear,
  i1: sineIn,
  o1: sineOut,
  io1: sineInOut,
  i2: quadIn,
  o2: quadOut,
  io2: quadInOut,
  i3: cubicIn,
  o3: cubicOut,
  io3: cubicInOut,
  i4: quartIn,
  o4: quartOut,
  io4: quartInOut,
  i5: quintIn,
  o5: quintOut,
  io5: quintInOut,
  i6: expoIn,
  o6: expoOut,
  io6: expoInOut,
  backOut,
  expoSoftOut,
} as const;

export type EaseName = keyof typeof EASES;
export type EaseInput = EaseName | EaseFn | readonly [number, number, number, number];

export function resolveEase(input: EaseInput = 'o5'): EaseFn {
  if (typeof input === 'function') return input;
  if (typeof input === 'string') return EASES[input];
  return cubicBezier(input[0], input[1], input[2], input[3]);
}
