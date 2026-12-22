import { instanceIndex, mix, positionGeometry, smoothstep, storage, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { FluidSolver } from './solver';

/** Raw particles, coloured by speed and foam. Shown with `?debug&particles`. */
export function createParticleView(solver: FluidSolver): THREE.Mesh {
  const particle = storage(solver.positions.value, 'vec4').toReadOnly().element(instanceIndex);
  const speed = storage(solver.velocities.value, 'vec4')
    .toReadOnly()
    .element(instanceIndex)
    .xyz.length();
  const color = mix(vec3(0.05, 0.2, 0.7), vec3(0.4, 0.9, 1), smoothstep(0, 60, speed));

  const material = new THREE.MeshBasicNodeMaterial();
  material.positionNode = positionGeometry.add(particle.xyz);
  material.colorNode = mix(color, vec3(1), particle.w).toVarying();
  const mesh = new THREE.Mesh(new THREE.TetrahedronGeometry(0.06), material);
  mesh.count = solver.count;
  mesh.frustumCulled = false;
  return mesh;
}
