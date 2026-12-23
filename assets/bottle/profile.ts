/**
 * The bottle is a solid of revolution, 1 unit = 1 cm, y up, base at y = 0.
 * This is the only description of its shape: the Baku script revolves it into a
 * mesh and the app turns it into the distance field used by physics and rendering.
 */
export type Point = readonly [radius: number, y: number];

/** All glass fits in the same simulation grid. Closures may extend above it. */
export const HEIGHT = 20.9;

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

export interface BottleProfile {
  closure: 'crown' | 'screw' | 'cork';
  outer: Point[];
  inner: Point[];
  /** Height of the paper centre. */
  label: number;
  /** The closure's outer envelope, including any collar. */
  cap: Point[];
}

const crown: Point[] = [
  [1.69, 20.33],
  [1.44, 20.94],
  [1.36, 21.04],
  [1.22, 21.1],
  [0.5, 21.16],
];

export const profiles = {
  beer: { outer: OUTER, inner: INNER, label: 5.45, cap: crown, closure: 'crown' },
  // Soda: a pinched waist below the label and two bands around the shoulder.
  cola: {
    closure: 'crown',
    label: 7.65,
    cap: crown,
    outer: [
      ...OUTER.slice(0, 7),
      [3.04, 0.78],
      [3.02, 1.12],
      [2.94, 1.45],
      [2.6, 2.38],
      [2.51, 3.01],
      [2.61, 3.62],
      [2.95, 4.59],
      [3, 5.1],
      [3, 9.95],
      [3.02, 10.36],
      [3.1, 10.49],
      [3.08, 10.67],
      [3, 10.79],
      [3, 11.06],
      [3.07, 11.19],
      [3.05, 11.37],
      [2.95, 11.5],
      [2.83, 12.25],
      [2.5, 12.99],
      [1.78, 14.18],
      [1.48, 15.2],
      [1.32, 16.9],
      ...OUTER.slice(-10),
    ],
    inner: [
      ...INNER.slice(0, 5),
      [2.72, 1.1],
      [2.69, 1.46],
      [2.39, 2.33],
      [2.3, 3.02],
      [2.42, 3.72],
      [2.74, 4.65],
      [2.79, 5.2],
      [2.79, 10.2],
      [2.74, 11.44],
      [2.61, 12.2],
      [2.3, 12.87],
      [1.57, 14.08],
      [1.25, 15.18],
      [1.09, 16.9],
      ...INNER.slice(-3),
    ],
  },
  // Thin PET, shallow stiffening ribs above and below the paper, fluted plastic cap.
  water: {
    closure: 'screw',
    label: 6.85,
    cap: [
      [1.29, 19.46],
      [1.32, 19.98],
      [1.32, 21.06],
      [1.22, 21.18],
    ],
    outer: [
      [0, 0.92],
      [1.2, 0.65],
      [1.96, 0.1],
      [2.19, 0],
      [2.44, 0.09],
      [2.65, 0.41],
      [2.74, 0.85],
      [2.74, 1.56],
      ...gripRibs(1.82),
      [2.74, 3.78],
      [2.74, 4.12],
      [2.74, 9.6],
      [2.74, 9.97],
      ...gripRibs(10.24, 0, 2),
      [2.74, 11.55],
      [2.74, 12.15],
      [2.71, 12.7],
      [2.59, 13.63],
      [2.29, 14.47],
      [1.55, 15.86],
      [1.21, 16.8],
      [1.1, 17.74],
      [1.1, 18.86],
      [1.32, 19.02],
      [1.33, 19.21],
      [1.14, 19.35],
      [1.14, 20.68],
      [1.07, 20.9],
    ],
    inner: [
      [0, 1.08],
      [1.25, 0.88],
      [2.08, 0.72],
      [2.47, 0.82],
      [2.65, 1.18],
      [2.65, 1.56],
      ...gripRibs(1.82, 0.09),
      [2.65, 3.78],
      [2.65, 4.12],
      [2.65, 9.6],
      [2.65, 9.97],
      ...gripRibs(10.24, 0.09, 2),
      [2.65, 11.55],
      [2.65, 12.15],
      [2.62, 12.68],
      [2.5, 13.6],
      [2.2, 14.43],
      [1.46, 15.82],
      [1.11, 16.77],
      [0.97, 17.72],
      [0.96, 20.9],
    ],
  },
  // Bordeaux shoulders, deep punt, straight neck. The cork seals below the lip.
  wine: {
    closure: 'cork',
    label: 7.65,
    cap: [
      [0.84, 20.9],
      [0.88, 21.76],
      [0.79, 21.85],
    ],
    outer: [
      [0, 1.75],
      [0.67, 1.55],
      [1.32, 0.77],
      [1.92, 0.15],
      [2.2, 0],
      [2.48, 0.08],
      [2.63, 0.32],
      [2.66, 0.72],
      [2.66, 1.4],
      [2.66, 12.7],
      [2.65, 13.46],
      [2.58, 13.95],
      [2.36, 14.42],
      [1.97, 14.83],
      [1.33, 15.24],
      [1.09, 15.56],
      [1.01, 16.04],
      [0.99, 17.2],
      [0.98, 19.83],
      [1.18, 20.04],
      [1.19, 20.74],
      [1.11, 20.9],
    ],
    inner: [
      [0, 2.25],
      [0.8, 2.02],
      [1.65, 1.06],
      [2.03, 0.78],
      [2.33, 0.91],
      [2.46, 1.42],
      [2.46, 12.7],
      [2.45, 13.45],
      [2.38, 13.88],
      [2.18, 14.29],
      [1.84, 14.65],
      [1.19, 15.08],
      [0.91, 15.47],
      [0.8, 16],
      [0.77, 17.2],
      [0.77, 18.66],
    ],
  },
  // Ship's bottle: heavy heel, broad shoulders, short neck and a flared lip.
  grog: {
    closure: 'cork',
    label: 5.9,
    cap: [
      [1.39, 15.94],
      [1.58, 17.53],
      [1.47, 17.68],
      [0.72, 17.73],
    ],
    outer: [
      ...OUTER.slice(0, 6),
      [3.11, 0.42],
      [3.2, 0.84],
      [3.16, 1.21],
      [3.04, 1.49],
      [3.06, 2.22],
      [3.1, 3.05],
      [3.1, 8.85],
      [3.15, 9.38],
      [3.22, 10.16],
      [3.17, 11.17],
      [2.99, 11.95],
      [2.66, 12.55],
      [1.71, 13.32],
      [1.43, 13.76],
      [1.4, 14.05],
      [1.52, 14.15],
      [1.51, 14.34],
      [1.39, 14.44],
      [1.4, 14.82],
      [1.78, 14.98],
      [1.88, 15.21],
      [1.86, 15.72],
      [1.7, 15.93],
    ],
    inner: [
      [0, 1.46],
      [1.05, 1.27],
      [2.07, 0.89],
      [2.56, 0.97],
      [2.77, 1.34],
      [2.8, 2.51],
      [2.82, 8.9],
      [2.84, 10.14],
      [2.79, 11.12],
      [2.65, 11.81],
      [2.37, 12.3],
      [1.44, 13.08],
      [1.16, 13.54],
      [1.11, 13.9],
      [1.13, 14.89],
    ],
  },
  // Space soda: a stack of blow-moulded rings below a wide, stepped screw top.
  slurm: {
    closure: 'screw',
    label: 6,
    cap: [
      [1.96, 17.08],
      [2.09, 17.66],
      [2.09, 18.73],
      [1.81, 19.06],
      [1.27, 19.21],
    ],
    outer: [
      ...OUTER.slice(0, 6),
      [2.97, 0.45],
      [3.02, 0.84],
      [2.95, 1.25],
      [2.76, 1.46],
      [2.75, 1.69],
      [2.96, 1.94],
      [2.98, 2.27],
      [2.85, 2.54],
      [2.84, 3.39],
      [2.84, 8.64],
      [2.86, 9.15],
      [2.99, 9.49],
      [2.99, 9.87],
      [2.81, 10.13],
      [2.81, 10.41],
      [3, 10.76],
      [2.97, 11.23],
      [2.78, 11.51],
      [2.78, 11.76],
      [2.96, 12.08],
      [2.94, 12.53],
      [2.7, 13.14],
      [1.92, 13.7],
      [1.65, 14.15],
      [1.62, 14.73],
      [1.89, 14.97],
      [1.89, 15.39],
      [1.62, 15.6],
      [1.62, 16.15],
      [1.88, 16.39],
      [1.88, 16.76],
      [1.64, 16.95],
      [1.66, 18.35],
      [1.54, 18.51],
    ],
    inner: [
      [0, 0.86],
      [1.1, 0.77],
      [2.25, 0.73],
      [2.66, 0.8],
      [2.78, 1.05],
      [2.64, 1.43],
      [2.63, 1.72],
      [2.82, 2],
      [2.82, 2.24],
      [2.73, 2.55],
      [2.73, 3.39],
      [2.73, 8.64],
      [2.74, 9.15],
      [2.83, 9.5],
      [2.83, 9.83],
      [2.68, 10.1],
      [2.68, 10.43],
      [2.84, 10.8],
      [2.82, 11.19],
      [2.65, 11.48],
      [2.65, 11.8],
      [2.82, 12.12],
      [2.8, 12.49],
      [2.59, 13.05],
      [1.82, 13.6],
      [1.52, 14.1],
      [1.49, 14.75],
      [1.47, 18.51],
    ],
  },
} satisfies Record<string, BottleProfile>;
export type BottleName = keyof typeof profiles;
export type Closure = BottleProfile['closure'];

function gripRibs(y: number, thickness = 0, count = 3): Point[] {
  const points: Point[] = [];
  for (let i = 0; i < count; i++) {
    const center = y + i * 0.79;
    points.push(
      [2.74 - thickness, center - 0.16],
      [2.63 - thickness, center],
      [2.74 - thickness, center + 0.16]
    );
  }
  return points;
}
export const outerProfile = (name: BottleName): Point[] => smooth(profiles[name].outer, 0.05);
export const innerProfile = (name: BottleName): Point[] => smooth(profiles[name].inner, 0.05);

/** Outer radius on the side wall at height y. */
export function wallRadius(points: Point[], y: number): number {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (y >= a[1] && y <= b[1]) return a[0] + ((b[0] - a[0]) * (y - a[1])) / Math.max(1e-6, b[1] - a[1]);
  }
  return points[points.length - 1]![0];
}
