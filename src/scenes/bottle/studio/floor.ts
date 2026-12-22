import { Fn, positionWorld, screenUV } from 'three/tsl';
import * as THREE from 'three/webgpu';

/** Colour of the floor or wall seen at a screen position, `ground` is the world point there. */
export type Behind = (uv: THREE.Node<'vec2'>, ground: THREE.Node<'vec3'>) => THREE.Node<'vec3'>;

export function createFloor(behind: Behind): THREE.Mesh {
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = Fn(() => behind(screenUV, positionWorld))();
  return new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), material);
}
