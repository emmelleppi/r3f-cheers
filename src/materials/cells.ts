import * as THREE from 'three/webgpu';
import { int, texture3D } from 'three/tsl';

const SIZE = 64;
const CELLS = 9;

/** Distance to the nearest of a set of random points, 0..1, in a cube that repeats without seams. */
function createTexture(): THREE.Data3DTexture {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const points = Float32Array.from({ length: CELLS ** 3 * 3 }, random);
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
              const n = (wrap(i) + CELLS * (wrap(j) + CELLS * wrap(k))) * 3;
              const dx = i + points[n]! - px;
              const dy = j + points[n + 1]! - py;
              const dz = k + points[n + 2]! - pz;
              best = Math.min(best, dx * dx + dy * dy + dz * dz);
            }
          }
        }
        data[o] = Math.min(255, Math.sqrt(best) * 255);
      }
    }
  }
  const map = new THREE.Data3DTexture(data, SIZE, SIZE, SIZE);
  map.format = THREE.RedFormat;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.wrapS = map.wrapT = map.wrapR = THREE.RepeatWrapping;
  map.needsUpdate = true;
  return map;
}

const map = createTexture();

/** Cellular noise with cells one unit wide, much cheaper than computing it at every step of a ray. */
export const cells = (p: THREE.Node<'vec3'>): THREE.Node<'float'> =>
  texture3D(map, p.div(CELLS)).level(int(0)).x as unknown as THREE.Node<'float'>;
