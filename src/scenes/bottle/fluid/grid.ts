import { QUALITY } from '@bottle/quality';
import { createRandom } from '@bottle/random';
import { cavityDistance } from '@bottle/shape';
import { float, int, ivec3, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';

/** The simulation grid is fixed to the bottle and wraps the cavity tightly. */
export const H = QUALITY.cell;
/** Cells across the bottle, even because the pressure solver visits them in two colours. */
const across = (size: number) => 2 * Math.ceil(size / H / 2 - 1e-6);
export const NX = across(6.4);
export const NY = across(21.1);
export const NZ = NX;
export const CELLS = NX * NY * NZ;
export const SIZE = new THREE.Vector3(NX, NY, NZ).multiplyScalar(H);
export const ORIGIN = new THREE.Vector3(-SIZE.x / 2, 0.656 - 1.6 * H, -SIZE.z / 2);

type Int = THREE.Node<'int'>;

export const origin = vec3(ORIGIN.x, ORIGIN.y, ORIGIN.z);

export const cellIndex = (x: Int, y: Int, z: Int): Int =>
  x.add(int(NX).mul(y.add(int(NY).mul(z)))) as Int;

export const cellCoord = (index: THREE.Node<'uint'>): THREE.Node<'ivec3'> => {
  const i = int(index);
  return ivec3(i.mod(NX), i.div(NX).mod(NY), i.div(NX * NY));
};

/** The outermost cells are never open and have no neighbours on one side. */
export const onBorder = (c: THREE.Node<'ivec3'>): THREE.Node<'bool'> =>
  c.x
    .lessThan(1)
    .or(c.y.lessThan(1))
    .or(c.z.lessThan(1))
    .or(c.x.greaterThan(NX - 2))
    .or(c.y.greaterThan(NY - 2))
    .or(c.z.greaterThan(NZ - 2));

export const toGrid = (p: THREE.Node<'vec3'>): THREE.Node<'vec3'> => p.sub(origin).mul(float(1 / H));

/** Texture coordinates of a point in the bottle's frame. */
export const toTexture = (p: THREE.Node<'vec3'>): THREE.Node<'vec3'> =>
  p.sub(origin).div(vec3(SIZE.x, SIZE.y, SIZE.z));

/**
 * How much of the grid is open space.
 * xyz: open fraction of the face towards -x, -y, -z. w: open fraction around the
 * cell centre, weighted like the particle kernel.
 */
export function buildOpenness(): Float32Array {
  const result = new Float32Array(CELLS * 4);
  const at = (x: number, y: number, z: number) =>
    cavityDistance(ORIGIN.x + x * H, ORIGIN.y + y * H, ORIGIN.z + z * H);
  // Fraction of a sample's neighbourhood that is inside, from the distance at its centre.
  const inside = (d: number, half: number) => Math.min(1, Math.max(0, 0.5 - (d / H) * half));

  for (let z = 0; z < NZ; z++) {
    for (let y = 0; y < NY; y++) {
      for (let x = 0; x < NX; x++) {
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
  return result;
}

/** How foamy the head is at the start, 0..1. */
export const SEEDED_FOAM = 0.85;

/**
 * Jittered particles filling the cavity up to `level`, packed as xyz + foam.
 * The last `head` centimetres are already foam, which then swells.
 */
export function seedParticles(level: number, perCell: number, head: number): Float32Array {
  const spacing = H / Math.cbrt(perCell);
  const points: number[] = [];
  const random = createRandom(1);
  for (let y = ORIGIN.y + spacing / 2; y < level; y += spacing) {
    for (let z = ORIGIN.z + spacing / 2; z < -ORIGIN.z; z += spacing) {
      for (let x = ORIGIN.x + spacing / 2; x < -ORIGIN.x; x += spacing) {
        if (cavityDistance(x, y, z) > -spacing * 0.45) continue;
        const jitter = () => (random() - 0.5) * spacing * 0.6;
        points.push(x + jitter(), y + jitter(), z + jitter(), y > level - head ? SEEDED_FOAM : 0);
      }
    }
  }
  return new Float32Array(points);
}
