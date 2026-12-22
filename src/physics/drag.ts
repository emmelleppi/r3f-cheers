import * as THREE from 'three/webgpu';
import type { PhysicsWorld } from './world';

/** Lets the pointer pick the bottle up and throw it. */
export function enableDragging(
  canvas: HTMLCanvasElement,
  camera: THREE.PerspectiveCamera,
  targets: THREE.Object3D[],
  world: PhysicsWorld,
): void {
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
  const pointer = new THREE.Vector2();
  const point = new THREE.Vector3();
  let active: number | null = null;

  const aim = (event: PointerEvent) => {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - left) / width) * 2 - 1, 1 - ((event.clientY - top) / height) * 2);
    raycaster.setFromCamera(pointer, camera);
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (active !== null) return;
    aim(event);
    const hit = raycaster.intersectObjects(targets, false)[0];
    if (!hit) return;
    active = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('dragging');
    world.startDrag(hit.point);
    // Drag in the plane of the middle of the scene, so the bottle never drifts in depth.
    plane.constant = -hit.point.z * 0.5;
  });

  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== active) return;
    aim(event);
    if (!raycaster.ray.intersectPlane(plane, point)) return;
    point.y = Math.max(point.y, 0.5);
    world.moveDrag(point);
  });

  const release = (event: PointerEvent) => {
    if (event.pointerId !== active) return;
    active = null;
    canvas.classList.remove('dragging');
    world.endDrag();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
}
