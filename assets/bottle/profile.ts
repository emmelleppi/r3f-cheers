/**
 * The bottle is a solid of revolution, 1 unit = 1 cm, y up, base at y = 0.
 * This is the only description of its shape: the Baku script revolves it into a
 * mesh and the app turns it into the distance field used by physics and rendering.
 */
export type Point = readonly [radius: number, y: number];

export const HEIGHT = 20.9;
export const MAX_RADIUS = 3.05;

/** From the centre of the base, up the outside, to the top of the lip. */
const OUTER: Point[] = [
  [0, 0.62],
  [0.9, 0.52],
  [1.7, 0.22],
  [2.2, 0.02],
  [2.5, 0.0],
  [2.82, 0.14],
  [3.0, 0.5],
  [3.05, 1.0],
  [3.05, 1.5],
  [2.97, 1.72],
  [2.96, 2.2],
  [2.96, 5.5],
  [2.96, 8.6],
  [2.97, 9.05],
  [3.05, 9.28],
  [3.05, 9.8],
  [2.98, 10.6],
  [2.78, 11.6],
  [2.42, 12.7],
  [2.0, 13.75],
  [1.66, 14.9],
  [1.45, 16.2],
  [1.34, 17.6],
  [1.3, 18.8],
  [1.32, 19.15],
  [1.5, 19.35],
  [1.54, 19.6],
  [1.48, 19.85],
  [1.32, 20.02],
  [1.3, 20.2],
  [1.4, 20.36],
  [1.42, 20.6],
  [1.36, 20.8],
  [1.2, 20.9],
];

/** From the centre of the base, up the inside, to the underside of the cap. */
const INNER: Point[] = [
  [0, 1.2],
  [0.9, 1.08],
  [1.6, 0.84],
  [2.1, 0.72],
  [2.5, 0.84],
  [2.74, 1.2],
  [2.8, 1.8],
  [2.78, 2.6],
  [2.77, 5.5],
  [2.77, 8.8],
  [2.8, 9.6],
  [2.74, 10.5],
  [2.54, 11.5],
  [2.18, 12.6],
  [1.77, 13.65],
  [1.43, 14.8],
  [1.21, 16.1],
  [1.09, 17.5],
  [1.04, 18.8],
  [1.02, 20.0],
  [1.04, 20.9],
];

/** Centripetal Catmull-Rom through the control points. */
function smooth(points: Point[], step: number): Point[] {
  const result: Point[] = [];
  const knot = (a: Point, b: Point) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]));
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    // Mirror across the axis at the start so the base stays flat in the centre.
    const p0: Point = i > 0 ? points[i - 1]! : [-p2[0], p2[1]];
    const p3: Point = points[i + 2] ?? [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const t1 = knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const count = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let j = 0; j < count; j++) {
      const t = t1 + ((t2 - t1) * j) / count;
      const axis = (k: 0 | 1) => {
        const a1 = ((t1 - t) * p0[k] + t * p1[k]) / t1;
        const a2 = ((t2 - t) * p1[k] + (t - t1) * p2[k]) / (t2 - t1);
        const a3 = ((t3 - t) * p2[k] + (t - t2) * p3[k]) / (t3 - t2);
        const b1 = ((t2 - t) * a1 + t * a2) / t2;
        const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
        return ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
      };
      result.push([Math.max(0, axis(0)), axis(1)]);
    }
  }
  result.push(points[points.length - 1]!);
  return result;
}

export const outerProfile = (step = 0.05): Point[] => smooth(OUTER, step);
export const innerProfile = (step = 0.05): Point[] => smooth(INNER, step);

/** Outer radius on the side wall at height y. */
export function outerRadius(y: number): number {
  const wall = OUTER.findIndex(([, py]) => py === 0);
  const points = smooth(OUTER.slice(wall), 0.05);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (y <= b[1]) return a[0] + ((b[0] - a[0]) * (y - a[1])) / Math.max(1e-6, b[1] - a[1]);
  }
  return points[points.length - 1]![0];
}
