import { createRandom } from '@bottle/random';
import { float, int, texture3D } from 'three/tsl';
import * as THREE from 'three/webgpu';

const SIZE = 64;
const CELLS = 9;
/** Units of gradient noise before it repeats, and texels in each. */
const PERIOD = 16;

function createTexture(data: Uint8Array<ArrayBuffer>, size: number): THREE.Data3DTexture {
  const map = new THREE.Data3DTexture(data, size, size, size);
  map.format = THREE.RedFormat;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.wrapS = map.wrapT = map.wrapR = THREE.RepeatWrapping;
  map.needsUpdate = true;
  return map;
}

/**
 * Bubbles of different sizes in a cube that repeats without seams: 0 in the middle of each,
 * growing towards the walls between them.
 */
function cellular(): Uint8Array<ArrayBuffer> {
  const random = createRandom(7);
  const points = Float32Array.from({ length: CELLS ** 3 * 3 }, random);
  const scales = Float32Array.from({ length: CELLS ** 3 }, () => 1 / (0.7 + 0.7 * random()) ** 2);
  const data = new Uint8Array(SIZE ** 3);
  const wrap = (i: number) => (i + CELLS) % CELLS;
  for (let z = 0, o = 0; z < SIZE; z++) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++, o++) {
        const [px, py, pz] = [(x / SIZE) * CELLS, (y / SIZE) * CELLS, (z / SIZE) * CELLS];
        const [cx, cy, cz] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
        let best = 9;
        for (let k = cz - 1; k <= cz + 1; k++) {
          for (let j = cy - 1; j <= cy + 1; j++) {
            for (let i = cx - 1; i <= cx + 1; i++) {
              const id = wrap(i) + CELLS * (wrap(j) + CELLS * wrap(k));
              const n = id * 3;
              const dx = i + points[n]! - px;
              const dy = j + points[n + 1]! - py;
              const dz = k + points[n + 2]! - pz;
              best = Math.min(best, (dx * dx + dy * dy + dz * dz) * scales[id]!);
            }
          }
        }
        data[o] = Math.min(255, Math.sqrt(best) * 255);
      }
    }
  }
  return data;
}

/** Perlin noise that repeats without seams, -1..1 packed in a byte. */
function perlin(): Uint8Array<ArrayBuffer> {
  const random = createRandom(31);
  const gradients = new Float32Array(PERIOD ** 3 * 3);
  for (let i = 0; i < gradients.length; i += 3) {
    const y = random() * 2 - 1;
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    gradients[i] = Math.cos(a) * r;
    gradients[i + 1] = y;
    gradients[i + 2] = Math.sin(a) * r;
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const data = new Uint8Array(SIZE ** 3);
  for (let z = 0, o = 0; z < SIZE; z++) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++, o++) {
        const [px, py, pz] = [(x / SIZE) * PERIOD, (y / SIZE) * PERIOD, (z / SIZE) * PERIOD];
        const [cx, cy, cz] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
        const [fx, fy, fz] = [px - cx, py - cy, pz - cz];
        const [u, v, w] = [fade(fx), fade(fy), fade(fz)];
        let sum = 0;
        for (let i = 0; i < 8; i++) {
          const [dx, dy, dz] = [i & 1, (i >> 1) & 1, i >> 2];
          const n =
            (((cx + dx) % PERIOD) + PERIOD * (((cy + dy) % PERIOD) + PERIOD * ((cz + dz) % PERIOD))) * 3;
          const along =
            gradients[n]! * (fx - dx) + gradients[n + 1]! * (fy - dy) + gradients[n + 2]! * (fz - dz);
          sum += along * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
        }
        data[o] = Math.min(255, Math.max(0, (sum * 0.69 + 0.5) * 255));
      }
    }
  }
  return data;
}

const cellMap = createTexture(cellular(), SIZE);
const perlinMap = createTexture(perlin(), SIZE);

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Cellular noise with cells one unit wide, much cheaper than computing it at every step of a ray. */
export const cells = (p: Vec3): Float =>
  texture3D(cellMap, p.div(CELLS)).level(int(0)).x as unknown as Float;

/** Smooth noise, about -1..1, with features one unit wide. A lookup instead of `mx_noise_float`. */
export const smoothNoise = (p: Vec3): Float =>
  (texture3D(perlinMap, p.div(PERIOD)).level(int(0)).x as unknown as Float).sub(float(0.5)).mul(2);

export function disposeNoise(): void {
  cellMap.dispose();
  perlinMap.dispose();
}
