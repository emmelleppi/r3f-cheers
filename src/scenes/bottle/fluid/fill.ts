import { createRandom } from '@bottle/random';
import { type BottleName, HEIGHT, innerProfile, outerProfile } from '@profile';
import { ProfileField } from './field';

export function dimensions(H: number) {
  /** Cells across the bottle, even because the pressure solver visits them in two colours. */
  const across = (size: number) => 2 * Math.ceil(size / H / 2 - 1e-6);
  const NX = across(6.4);
  const NY = across(21.1);
  const NZ = NX;
  const ORIGIN = { x: (-NX * H) / 2, y: 0.656 - 1.6 * H, z: (-NZ * H) / 2 };
  return { NX, NY, NZ, ORIGIN, CELLS: NX * NY * NZ };
}

/**
 * How much of the grid is open space.
 * xyz: open fraction of the face towards -x, -y, -z. w: open fraction around the
 * cell centre, weighted like the particle kernel.
 */
function buildOpenness(cavity: ProfileField, H: number): Float32Array {
  const { NX, NY, NZ, CELLS, ORIGIN } = dimensions(H);
  const result = new Float32Array(CELLS * 4);
  const at = (x: number, y: number, z: number) =>
    cavity.sample(Math.hypot(ORIGIN.x + x * H, ORIGIN.z + z * H), ORIGIN.y + y * H);
  // Fraction of a sample's neighbourhood that is inside, from the distance at its centre.
  const inside = (d: number, half: number) => Math.min(1, Math.max(0, 0.5 - (d / H) * half));

  // Integrate just one quadrant, including the two faces on the axis.
  for (let z = 0; z <= NZ / 2; z++) {
    for (let y = 0; y < NY; y++) {
      for (let x = 0; x <= NX / 2; x++) {
        const o = (x + NX * (y + NY * z)) * 4;
        const center = at(x + 0.5, y + 0.5, z + 0.5);
        if (center > 2.2 * H) continue;
        if (center < -2.2 * H) {
          result.fill(1, o, o + 4);
          continue;
        }
        const n = 4;
        let fx = 0;
        let fy = 0;
        let fz = 0;
        for (let a = 0; a < n; a++) {
          for (let b = 0; b < n; b++) {
            const s = (a + 0.5) / n;
            const t = (b + 0.5) / n;
            fx += inside(at(x, y + s, z + t), n);
            fy += inside(at(x + s, y, z + t), n);
            fz += inside(at(x + s, y + t, z), n);
          }
        }
        const k = 6;
        let sum = 0;
        let weight = 0;
        for (let a = 0; a < k; a++) {
          for (let b = 0; b < k; b++) {
            for (let c = 0; c < k; c++) {
              const u = ((a + 0.5) / k) * 2 - 1;
              const v = ((b + 0.5) / k) * 2 - 1;
              const w = ((c + 0.5) / k) * 2 - 1;
              const tent = (1 - Math.abs(u)) * (1 - Math.abs(v)) * (1 - Math.abs(w));
              weight += tent;
              sum += tent * inside(at(x + 0.5 + u, y + 0.5 + v, z + 0.5 + w), k / 2);
            }
          }
        }
        // Slivers make the pressure system stiff and hold no liquid worth simulating.
        const clean = (f: number) => (f / (n * n) < 0.03 ? 0 : f / (n * n));
        result[o] = clean(fx);
        result[o + 1] = clean(fy);
        result[o + 2] = clean(fz);
        result[o + 3] = sum / weight;
      }
    }
  }
  // A mirrored cell's negative face is its neighbour's positive face.
  for (let z = 0; z < NZ; z++) {
    const mz = Math.min(z, NZ - 1 - z);
    for (let y = 0; y < NY; y++) {
      for (let x = z < NZ / 2 ? NX / 2 : 0; x < NX; x++) {
        const mx = Math.min(x, NX - 1 - x);
        const dst = (x + NX * (y + NY * z)) * 4;
        const src = (mx + NX * (y + NY * mz)) * 4;
        result[dst] = result[src + (x === mx ? 0 : 4)]!;
        result[dst + 1] = result[src + 1]!;
        result[dst + 2] = result[src + 2 + (z === mz ? 0 : 4 * NX * NY)]!;
        result[dst + 3] = result[src + 3]!;
      }
    }
  }
  return result;
}

/** How foamy the head is at the start, 0..1. */
export const SEEDED_FOAM = 0.85;

/**
 * Jittered particles filling the cavity up to `level`, packed as xyz + foam.
 * The last `head` centimetres are already foam, which then swells.
 */
function seedParticles(
  cavity: ProfileField,
  H: number,
  level: number,
  perCell: number,
  head: number,
  count?: number
): Float32Array {
  const { ORIGIN } = dimensions(H);
  const spacing = H / Math.cbrt(perCell);
  const points: number[] = [];
  const random = createRandom(1);
  layers: for (let y = ORIGIN.y + spacing / 2; y < level; y += spacing) {
    for (let z = ORIGIN.z + spacing / 2; z < -ORIGIN.z; z += spacing) {
      for (let x = ORIGIN.x + spacing / 2; x < -ORIGIN.x; x += spacing) {
        if (cavity.sample(Math.hypot(x, z), y) > -spacing * 0.45) continue;
        const jitter = () => (random() - 0.5) * spacing * 0.6;
        points.push(x + jitter(), y + jitter(), z + jitter(), y > level - head ? SEEDED_FOAM : 0);
        if (count && points.length === 4 * count) {
          if (head > 0)
            for (let i = points.length - 4; i >= 0 && points[i + 1]! > y - head; i -= 4)
              points[i + 3] = SEEDED_FOAM;
          break layers;
        }
      }
    }
  }
  if (count && points.length !== 4 * count) throw new Error('Bottle too small for the pour');
  return new Float32Array(points);
}

export interface Pour {
  name: BottleName;
  cell: number;
  particlesPerCell: number;
  head: number;
  level: number;
  count?: number;
}

/** Equal amounts of liquid keep the same simulation buffers and dispatch sizes for all bottles. */
export function fill({ name, cell, particlesPerCell, head, level, count }: Pour) {
  const cavity = new ProfileField(innerProfile(name));
  const body = new ProfileField(outerProfile(name));
  const beer = (field: ProfileField) => seedParticles(field, cell, level, particlesPerCell, head);
  const seeds =
    name === 'beer'
      ? beer(cavity)
      : seedParticles(
          cavity,
          cell,
          HEIGHT,
          particlesPerCell,
          head,
          count ?? beer(new ProfileField(innerProfile('beer'))).length / 4
        );
  return { cavity: cavity.data, body: body.data, seeds, open: buildOpenness(cavity, cell) };
}

export type Fill = ReturnType<typeof fill>;
