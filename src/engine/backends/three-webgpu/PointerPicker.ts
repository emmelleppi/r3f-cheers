import type { InputManager } from '@input/InputManager';
import * as THREE from 'three/webgpu';

const _ndc = new THREE.Vector2();
const _plane = new THREE.Plane();
const _planeNormal = new THREE.Vector3();
const _planePoint = new THREE.Vector3();

export interface HoverOptions {
  recursive?: boolean;
  onEnter?: (hit: THREE.Intersection) => void;
  onLeave?: (prevObject: THREE.Object3D) => void;
  cursorElement?: HTMLElement | null;
}

/**
 * Zero-allocation 3D pointer raycasting, plane intersection, and hover state helper.
 * Works directly with `InputManager.ndc` and any Three.js Camera.
 */
export class PointerPicker {
  private readonly camera: THREE.Camera;
  private readonly raycaster = new THREE.Raycaster();
  private readonly hits: THREE.Intersection[] = [];
  private hoveredObject: THREE.Object3D | null = null;

  constructor(camera: THREE.Camera) {
    this.camera = camera;
  }

  get hovered(): THREE.Object3D | null {
    return this.hoveredObject;
  }

  /**
   * Raycasts against the given 3D object list using `input.ndc` with zero per-frame allocations.
   */
  pick(input: InputManager, objects: THREE.Object3D[], recursive = true): THREE.Intersection | null {
    this.hits.length = 0;
    _ndc.set(input.ndc.x, input.ndc.y);
    this.raycaster.setFromCamera(_ndc, this.camera);
    this.raycaster.intersectObjects(objects, recursive, this.hits);
    return this.hits.length > 0 ? this.hits[0]! : null;
  }

  /**
   * Intersects the pointer ray with an arbitrary 3D plane (e.g., ground `Y = 0` or `Z = 0` plane)
   * writing the hit point into `out` with zero allocations.
   */
  intersectPlane(
    input: InputManager,
    normal: { x: number; y: number; z: number },
    pointOnPlane: { x: number; y: number; z: number },
    out: THREE.Vector3
  ): boolean {
    _ndc.set(input.ndc.x, input.ndc.y);
    this.raycaster.setFromCamera(_ndc, this.camera);
    _planeNormal.set(normal.x, normal.y, normal.z).normalize();
    _planePoint.set(pointOnPlane.x, pointOnPlane.y, pointOnPlane.z);
    _plane.setFromNormalAndCoplanarPoint(_planeNormal, _planePoint);
    return this.raycaster.ray.intersectPlane(_plane, out) !== null;
  }

  /**
   * Tracks enter/leave hover transitions across interactive 3D meshes and updates CSS cursor.
   */
  updateHover(
    input: InputManager,
    objects: THREE.Object3D[],
    options: HoverOptions = {}
  ): THREE.Intersection | null {
    const hit = input.hasMoved ? this.pick(input, objects, options.recursive ?? true) : null;
    const nextObj = hit?.object ?? null;

    if (nextObj !== this.hoveredObject) {
      if (this.hoveredObject) {
        options.onLeave?.(this.hoveredObject);
      }
      this.hoveredObject = nextObj;
      if (hit) {
        options.onEnter?.(hit);
      }
      if (options.cursorElement) {
        options.cursorElement.style.cursor = nextObj ? 'pointer' : '';
      }
    }

    return hit;
  }

  reset(): void {
    this.hoveredObject = null;
    this.hits.length = 0;
  }
}
