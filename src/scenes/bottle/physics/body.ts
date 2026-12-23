import { type BottleName, type Point, profiles } from '@profile';
import * as THREE from 'three/webgpu';

/** The points p with dot(p, normal) >= offset are free. */
export interface Plane {
  readonly normal: THREE.Vector3;
  offset: number;
  readonly friction: number;
  readonly restitution: number;
}

export interface Knock {
  speed: number;
  height: number;
}

interface Contact {
  plane: Plane;
  readonly arm: THREE.Vector3;
  /** Speed along the normal to reach at least. */
  target: number;
  readonly tangentA: THREE.Vector3;
  readonly tangentB: THREE.Vector3;
  /** Impulses so far, along the normal and the two tangents. */
  pressed: number;
  slidA: number;
  slidB: number;
}

/** Only the convex hull of the glass and closure can hit a plane. */
function contactRings(name: BottleName) {
  const { outer, cap } = profiles[name];
  const hull: Point[] = [];
  for (const p of [...outer, ...cap].sort((a, b) => a[1] - b[1])) {
    while (hull.length > 1) {
      const a = hull[hull.length - 2]!;
      const b = hull[hull.length - 1]!;
      if ((b[0] - a[0]) * (p[1] - b[1]) > (p[0] - b[0]) * (b[1] - a[1])) break;
      hull.pop();
    }
    hull.push(p);
  }
  return hull;
}
/** A standing bottle touches the floor all around its base. */
const SPOKES = [0, 1, -1, 2, -2].map(
  (i) => [Math.cos((i * Math.PI * 2) / 5), Math.sin((i * Math.PI * 2) / 5)] as const
);
const MAX_CONTACTS = 48;
const ITERATIONS = 14;
/** Slower contacts do not bounce. */
const BOUNCE_SPEED = 14;

const _shift = new THREE.Vector3();
const _arm = new THREE.Vector3();
const _torque = new THREE.Vector3();
const _turned = new THREE.Vector3();
const _swing = new THREE.Vector3();
const _down = new THREE.Vector3();
const _across = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _turn = new THREE.Quaternion();

/**
 * The bottle as a rigid body that collides with planes. Being a solid of revolution,
 * the points that can touch are known in closed form and no general physics engine is needed.
 * Nothing here allocates: it runs a few times per frame.
 */
export class RigidBody {
  /** Origin of the bottle: the centre of its base. */
  readonly position = new THREE.Vector3();
  readonly rotation = new THREE.Quaternion();
  /** Of the centre of mass. */
  readonly velocity = new THREE.Vector3();
  readonly spin = new THREE.Vector3();
  readonly center = new THREE.Vector3();
  readonly localCenter = new THREE.Vector3();
  /** The hardest new contact of the last `collide`. */
  readonly knock: Knock = { speed: 0, height: 0 };
  mass = 1;
  /** Around any axis across the bottle. */
  inertia = 1;
  touching = false;
  private axialInertia = 1;
  private readonly axis = new THREE.Vector3(0, 1, 0);

  /** Points of the bottle closest to a plane, filled by `findPoints`. */
  private rings: Point[] = [];
  private points: THREE.Vector3[] = [];

  constructor() {
    this.setBottle('beer');
  }

  setBottle(name: BottleName): void {
    this.rings = contactRings(name);
    this.points = Array.from({ length: this.rings.length * SPOKES.length }, () => new THREE.Vector3());
    this.position.y = Math.max(this.position.y, this.clearance(this.axis.y));
    this.refresh();
  }

  clearance(up: number): number {
    const side = Math.sqrt(Math.max(0, 1 - up * up));
    let height = 0;
    for (const [r, y] of this.rings) height = Math.max(height, r * side - y * up);
    return height;
  }
  private readonly contacts: Contact[] = Array.from({ length: MAX_CONTACTS }, () => ({
    plane: { normal: new THREE.Vector3(), offset: 0, friction: 0, restitution: 0 },
    arm: new THREE.Vector3(),
    target: 0,
    tangentA: new THREE.Vector3(),
    tangentB: new THREE.Vector3(),
    pressed: 0,
    slidA: 0,
    slidB: 0,
  }));

  setMass(mass: number, localCenter: THREE.Vector3, inertia: number, axialInertia: number): void {
    // Moving the centre of mass must not change how the glass moves.
    _shift.subVectors(localCenter, this.localCenter).applyQuaternion(this.rotation);
    this.velocity.sub(_shift.cross(this.spin));
    this.localCenter.copy(localCenter);
    this.mass = mass;
    this.inertia = inertia;
    this.axialInertia = axialInertia;
    this.refresh();
  }

  private refresh(): void {
    this.center.copy(this.localCenter).applyQuaternion(this.rotation).add(this.position);
    this.axis.set(0, 1, 0).applyQuaternion(this.rotation);
  }

  velocityAt(point: THREE.Vector3, target: THREE.Vector3): THREE.Vector3 {
    _arm.subVectors(point, this.center);
    return target.crossVectors(this.spin, _arm).add(this.velocity);
  }

  applyImpulse(impulse: THREE.Vector3, point: THREE.Vector3): void {
    this.push(impulse, _arm.subVectors(point, this.center), 1);
  }

  private push(direction: THREE.Vector3, arm: THREE.Vector3, amount: number): void {
    this.velocity.addScaledVector(direction, amount / this.mass);
    this.spin.addScaledVector(this.turn(_torque.crossVectors(arm, direction)), amount);
  }

  /** Change of spin caused by an angular impulse. */
  private turn(torque: THREE.Vector3): THREE.Vector3 {
    const along = this.axis.dot(torque) * (1 / this.axialInertia - 1 / this.inertia);
    return _turned.copy(torque).divideScalar(this.inertia).addScaledVector(this.axis, along);
  }

  private response(direction: THREE.Vector3, arm: THREE.Vector3): number {
    _torque.crossVectors(arm, direction);
    return 1 / (1 / this.mass + this.turn(_torque).dot(_torque));
  }

  private speed(direction: THREE.Vector3, arm: THREE.Vector3): number {
    return direction.dot(this.velocity) + direction.dot(_swing.crossVectors(this.spin, arm));
  }

  /** The points of every ring closest to the plane: one ring after the other, a point per spoke. */
  private findPoints(plane: Plane): void {
    _down.copy(this.axis).multiplyScalar(this.axis.dot(plane.normal)).sub(plane.normal);
    if (_down.lengthSq() < 1e-8) _down.set(1, 0, 0).applyQuaternion(this.rotation);
    _down.normalize();
    _across.crossVectors(this.axis, _down);
    for (let r = 0; r < this.rings.length; r++) {
      const ring = this.rings[r]!;
      for (let s = 0; s < SPOKES.length; s++) {
        const spoke = SPOKES[s]!;
        this.points[r * SPOKES.length + s]!.copy(this.position)
          .addScaledVector(this.axis, ring[1])
          .addScaledVector(_down, ring[0] * spoke[0])
          .addScaledVector(_across, ring[0] * spoke[1]);
      }
    }
  }

  /** Changes the velocities so that the next step does not enter any plane. Updates `knock`. */
  collide(planes: readonly Plane[], dt: number): void {
    const { knock } = this;
    let count = 0;
    knock.speed = 0;
    knock.height = 0;
    this.touching = false;
    for (const plane of planes) {
      const { normal } = plane;
      this.findPoints(plane);
      for (let i = 0; i < this.points.length && count < MAX_CONTACTS; i++) {
        const point = this.points[i]!;
        const distance = point.dot(normal) - plane.offset;
        const contact = this.contacts[count]!;
        const arm = contact.arm.subVectors(point, this.center);
        const approach = -this.speed(normal, arm);
        if (distance > 0.02 && approach * dt < distance) continue;
        this.touching = true;
        const bounce = approach > BOUNCE_SPEED;
        if (bounce && approach > knock.speed) {
          knock.speed = approach;
          knock.height = this.rings[Math.floor(i / SPOKES.length)]![1];
        }
        contact.plane = plane;
        contact.target = bounce ? approach * plane.restitution : -Math.max(0, distance) / dt;
        contact.tangentA.set(normal.y, normal.z, normal.x).cross(normal).normalize();
        contact.tangentB.crossVectors(normal, contact.tangentA);
        contact.pressed = contact.slidA = contact.slidB = 0;
        count++;
      }
    }
    for (let k = 0; k < ITERATIONS; k++) {
      for (let i = 0; i < count; i++) this.resolve(this.contacts[i]!);
    }
  }

  private resolve(contact: Contact): void {
    const { plane, arm, tangentA, tangentB } = contact;
    const { normal } = plane;
    const wanted =
      contact.pressed + (contact.target - this.speed(normal, arm)) * this.response(normal, arm);
    const total = Math.max(0, wanted);
    this.push(normal, arm, total - contact.pressed);
    contact.pressed = total;
    if (plane.friction === 0) return;

    const x = contact.slidA - this.speed(tangentA, arm) * this.response(tangentA, arm);
    const y = contact.slidB - this.speed(tangentB, arm) * this.response(tangentB, arm);
    const scale = Math.min(1, (plane.friction * total) / Math.max(1e-9, Math.hypot(x, y)));
    this.push(tangentA, arm, x * scale - contact.slidA);
    this.push(tangentB, arm, y * scale - contact.slidB);
    contact.slidA = x * scale;
    contact.slidB = y * scale;
  }

  integrate(dt: number): void {
    this.center.addScaledVector(this.velocity, dt);
    const speed = this.spin.length();
    if (speed * dt > 1e-9) {
      _axis.copy(this.spin).divideScalar(speed);
      this.rotation.premultiply(_turn.setFromAxisAngle(_axis, speed * dt)).normalize();
    }
    _shift.copy(this.localCenter).applyQuaternion(this.rotation);
    this.position.subVectors(this.center, _shift);
    this.refresh();
  }

  /** Moves the bottle out of planes it has sunk into, without adding any speed. */
  separate(planes: readonly Plane[]): void {
    for (const plane of planes) {
      let deepest = 0;
      this.findPoints(plane);
      for (const point of this.points) {
        deepest = Math.min(deepest, point.dot(plane.normal) - plane.offset);
      }
      if (deepest < -0.005) {
        this.position.addScaledVector(plane.normal, (-0.005 - deepest) * 0.35);
      }
    }
    this.refresh();
  }
}
