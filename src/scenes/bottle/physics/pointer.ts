import type { Condensation } from '@bottle/effects/condensation';
import * as THREE from 'three/webgpu';
import type { PhysicsWorld } from './world';

const _ndc = new THREE.Vector2();
const _target = new THREE.Vector3();

/**
 * What a finger or the mouse does to the bottle: pick it up and throw it, put it back on
 * its feet with a double tap, or draw in the mist.
 */
export class BottlePointer {
  /** Draw on the glass instead of moving the bottle. */
  drawing = false;

  private readonly raycaster = new THREE.Raycaster();
  /** The bottle is dragged in a plane facing the camera, so it never drifts in depth. */
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
  private readonly tap = { time: -Infinity, x: 0, y: 0 };
  private active: number | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly targets: THREE.Object3D[],
    private readonly world: PhysicsWorld,
    private readonly water: Condensation
  ) {
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.release);
    canvas.addEventListener('pointercancel', this.release);
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointermove', this.move);
    this.canvas.removeEventListener('pointerup', this.release);
    this.canvas.removeEventListener('pointercancel', this.release);
  }

  private aim(event: PointerEvent): void {
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    const x = ((event.clientX - left) / width) * 2 - 1;
    const y = 1 - ((event.clientY - top) / height) * 2;
    this.raycaster.setFromCamera(_ndc.set(x, y), this.camera);
  }

  private hit(): THREE.Vector3 | null {
    return this.raycaster.intersectObjects(this.targets, false)[0]?.point ?? null;
  }

  private isDoubleTap(event: PointerEvent): boolean {
    const { tap } = this;
    const near = Math.hypot(event.clientX - tap.x, event.clientY - tap.y) < 40;
    const double = near && event.timeStamp - tap.time < 350;
    Object.assign(tap, {
      time: double ? -Infinity : event.timeStamp,
      x: event.clientX,
      y: event.clientY,
    });
    return double;
  }

  private readonly down = (event: PointerEvent) => {
    if (this.active !== null) return;
    if (!this.drawing && this.isDoubleTap(event)) {
      this.world.standUp();
      return;
    }
    this.aim(event);
    const point = this.hit();
    if (!point && !this.drawing) return;
    this.active = event.pointerId;
    this.canvas.setPointerCapture(event.pointerId);
    // Even just holding the bottle leaves a fingerprint.
    if (point) this.water.touch(this.world.toLocal(point));
    if (this.drawing) return;
    this.water.lift();
    this.canvas.classList.add('dragging');
    this.world.startDrag(point!);
    this.plane.constant = -point!.z * 0.5;
  };

  private readonly move = (event: PointerEvent) => {
    if (event.pointerId !== this.active) return;
    this.aim(event);
    if (!this.world.dragging) {
      const point = this.hit();
      if (point) this.water.touch(this.world.toLocal(point));
      else this.water.lift();
      return;
    }
    const target = this.raycaster.ray.intersectPlane(this.plane, _target);
    if (!target) return;
    target.y = Math.max(target.y, 0.5);
    this.world.moveDrag(target);
  };

  private readonly release = (event: PointerEvent) => {
    if (event.pointerId !== this.active) return;
    this.active = null;
    this.canvas.classList.remove('dragging');
    this.water.lift();
    this.world.endDrag();
  };
}
