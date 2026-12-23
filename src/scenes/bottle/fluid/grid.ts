import { QUALITY } from '@bottle/quality';
import { float, int, ivec3, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { dimensions } from './fill';

/** The simulation grid is fixed to the bottle and wraps the cavity tightly. */
export const H = QUALITY.cell;
export const { NX, NY, NZ, CELLS, ORIGIN } = dimensions(H);
export const SIZE = new THREE.Vector3(NX, NY, NZ).multiplyScalar(H);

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
