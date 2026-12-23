import type { Point } from '@profile';

/** A few consecutive segments of a profile, skipped together when their box is far away. */
class Run {
  private readonly minR: number;
  private readonly maxR: number;
  private readonly minY: number;
  private readonly maxY: number;

  constructor(private readonly points: readonly Point[]) {
    const r = points.map((point) => point[0]);
    const y = points.map((point) => point[1]);
    this.minR = Math.min(...r);
    this.maxR = Math.max(...r);
    this.minY = Math.min(...y);
    this.maxY = Math.max(...y);
  }

  /** Squared distance from (r, y), or `best` when nothing here is closer. */
  nearest(r: number, y: number, best: number): number {
    const { points } = this;
    const outR = Math.max(this.minR - r, 0, r - this.maxR);
    const outY = Math.max(this.minY - y, 0, y - this.maxY);
    if (outR * outR + outY * outY >= best) return best;
    let result = best;
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1]!;
      const b = points[k]!;
      const dr = b[0] - a[0];
      const dy = b[1] - a[1];
      const pr = r - a[0];
      const py = y - a[1];
      const t = Math.min(1, Math.max(0, (pr * dr + py * dy) / (dr * dr + dy * dy)));
      const er = pr - t * dr;
      const ey = py - t * dy;
      result = Math.min(result, er * er + ey * ey);
    }
    return result;
  }
}

function createRuns(points: readonly Point[], length = 12): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < points.length - 1; i += length)
    runs.push(new Run(points.slice(i, i + length + 1)));
  return runs;
}

/** Signed distance to a closed profile in the (radius, y) half plane, stored on a grid. */
export class ProfileField {
  static readonly CELL = 0.025;
  static readonly WIDTH = 140;
  static readonly HEIGHT = 872;
  static readonly Y0 = -0.35;

  readonly data = new Float32Array(ProfileField.WIDTH * ProfileField.HEIGHT);

  constructor(profile: Point[]) {
    const { WIDTH, HEIGHT, CELL, Y0 } = ProfileField;
    // Close the top of the shape with a lid back to the axis.
    const points: Point[] = [...profile, [0, profile[profile.length - 1]![1]]];
    const runs = createRuns(points);
    const crossings: number[] = [];
    for (let j = 0; j < HEIGHT; j++) {
      const y = Y0 + (j + 0.5) * CELL;
      // Where the profile crosses this row. A point is inside after an odd number of crossings.
      crossings.length = 0;
      for (let k = 1; k < points.length; k++) {
        const [ar, ay] = points[k - 1]!;
        const [br, by] = points[k]!;
        if (ay > y !== by > y) crossings.push(ar + ((y - ay) / (by - ay)) * (br - ar));
      }
      let last = Infinity;
      for (let i = 0; i < WIDTH; i++) {
        const r = (i + 0.5) * CELL;
        // The distance cannot grow by more than the step from the previous point.
        const reach = (last + CELL) * 1.0001;
        let best = reach * reach;
        for (const run of runs) best = run.nearest(r, y, best);
        last = Math.sqrt(best);
        let outside = true;
        for (const crossing of crossings) if (r < crossing) outside = !outside;
        this.data[j * WIDTH + i] = outside ? last : -last;
      }
    }
  }

  sample(r: number, y: number): number {
    const { WIDTH, HEIGHT, CELL, Y0 } = ProfileField;
    const u = Math.min(WIDTH - 1.001, Math.max(0, r / CELL - 0.5));
    const v = Math.min(HEIGHT - 1.001, Math.max(0, (y - Y0) / CELL - 0.5));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const at = (a: number, b: number) => this.data[b * WIDTH + a]!;
    const low = at(i, j) + (at(i + 1, j) - at(i, j)) * (u - i);
    const high = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * (u - i);
    return low + (high - low) * (v - j);
  }
}
