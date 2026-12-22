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
  readonly plane: Plane;
  readonly arm: THREE.Vector3;
  /** Speed along the normal to reach at least. */
  readonly target: number;
  readonly tangents: readonly [THREE.Vector3, THREE.Vector3];
  /** Impulses so far: along the normal and the two tangents. */
  readonly sum: [number, number, number];
}

/** Circles around the axis that can touch a plane: radius, height. Bottle first, crown cap last. */
const RINGS: readonly (readonly [number, number])[] = [
  [2.5, 0], [2.82, 0.14], [3.0, 0.5], [3.05, 1.2], [3.05, 9.5], [2.78, 11.6], [2.0, 13.75], [1.54, 19.6],
  [1.64, 20.36], [1.4, 21.1],
];
/** A standing bottle touches the floor all around its base. */
const SPOKES = [0, 1, -1, 2, -2].map((i) => [Math.cos((i * Math.PI * 2) / 5), Math.sin((i * Math.PI * 2) / 5)] as const);
const ITERATIONS = 14;
/** Slower contacts do not bounce. */
const BOUNCE_SPEED = 14;

/**
 * The bottle as a rigid body that collides with planes. Being a solid of revolution,
 * the points that can touch are known in closed form and no general physics engine is needed.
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
  mass = 1;
  /** Around any axis across the bottle. */
  inertia = 1;
  touching = false;
  private axialInertia = 1;
  private readonly axis = new THREE.Vector3(0, 1, 0);

  setMass(mass: number, localCenter: THREE.Vector3, inertia: number, axialInertia: number): void {
    // Moving the centre of mass must not change how the glass moves.
    const shift = localCenter.clone().sub(this.localCenter).applyQuaternion(this.rotation);
    this.velocity.add(shift.cross(this.spin).negate());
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

  velocityAt(point: THREE.Vector3): THREE.Vector3 {
    return this.spin.clone().cross(point.clone().sub(this.center)).add(this.velocity);
  }

  applyImpulse(impulse: THREE.Vector3, point: THREE.Vector3): void {
    this.push(impulse, point.clone().sub(this.center), 1);
  }

  private push(direction: THREE.Vector3, arm: THREE.Vector3, amount: number): void {
    this.velocity.addScaledVector(direction, amount / this.mass);
    this.spin.addScaledVector(this.turn(arm.clone().cross(direction)), amount);
  }

  /** Change of spin caused by an angular impulse. */
  private turn(torque: THREE.Vector3): THREE.Vector3 {
    const along = this.axis.dot(torque) * (1 / this.axialInertia - 1 / this.inertia);
    return torque.divideScalar(this.inertia).addScaledVector(this.axis, along);
  }

  private response(direction: THREE.Vector3, arm: THREE.Vector3): number {
    const torque = arm.clone().cross(direction);
    return 1 / (1 / this.mass + this.turn(torque.clone()).dot(torque));
  }

  private speed(direction: THREE.Vector3, arm: THREE.Vector3): number {
    return direction.dot(this.velocity) + direction.dot(this.spin.clone().cross(arm));
  }

  /** Calls back with the points of every ring closest to the plane, and their distance from it. */
  private eachPoint(plane: Plane, visit: (point: THREE.Vector3, distance: number, height: number) => void): void {
    const down = this.axis.clone().multiplyScalar(this.axis.dot(plane.normal)).sub(plane.normal);
    if (down.lengthSq() < 1e-8) down.set(1, 0, 0).applyQuaternion(this.rotation);
    down.normalize();
    const across = this.axis.clone().cross(down);
    for (const [radius, height] of RINGS) {
      for (const [cosine, sine] of SPOKES) {
        const point = this.position.clone()
          .addScaledVector(this.axis, height)
          .addScaledVector(down, radius * cosine)
          .addScaledVector(across, radius * sine);
        visit(point, point.dot(plane.normal) - plane.offset, height);
      }
    }
  }

  /** Changes the velocities so that the next step does not enter any plane. Returns the hardest new knock. */
  collide(planes: Plane[], dt: number): Knock {
    const contacts: Contact[] = [];
    const knock: Knock = { speed: 0, height: 0 };
    this.touching = false;
    for (const plane of planes) {
      this.eachPoint(plane, (point, distance, height) => {
        const arm = point.sub(this.center);
        const approach = -this.speed(plane.normal, arm);
        if (distance > 0.02 && approach * dt < distance) return;
        this.touching = true;
        const bounce = approach > BOUNCE_SPEED;
        if (bounce && approach > knock.speed) {
          knock.speed = approach;
          knock.height = height;
        }
        const first = new THREE.Vector3(plane.normal.y, plane.normal.z, plane.normal.x).cross(plane.normal).normalize();
        contacts.push({
          plane,
          arm,
          target: bounce ? approach * plane.restitution : -Math.max(0, distance) / dt,
          tangents: [first, plane.normal.clone().cross(first)],
          sum: [0, 0, 0],
        });
      });
    }
    for (let k = 0; k < ITERATIONS; k++) for (const contact of contacts) this.resolve(contact);
    return knock;
  }

  private resolve({ plane, arm, target, tangents, sum }: Contact): void {
    const normal = plane.normal;
    const wanted = sum[0] + (target - this.speed(normal, arm)) * this.response(normal, arm);
    const total = Math.max(0, wanted);
    this.push(normal, arm, total - sum[0]);
    sum[0] = total;
    if (plane.friction === 0) return;

    const [a, b] = tangents;
    const x = sum[1] - this.speed(a, arm) * this.response(a, arm);
    const y = sum[2] - this.speed(b, arm) * this.response(b, arm);
    const scale = Math.min(1, (plane.friction * total) / Math.max(1e-9, Math.hypot(x, y)));
    this.push(a, arm, x * scale - sum[1]);
    this.push(b, arm, y * scale - sum[2]);
    sum[1] = x * scale;
    sum[2] = y * scale;
  }

  integrate(dt: number): void {
    this.center.addScaledVector(this.velocity, dt);
    const angle = this.spin.length() * dt;
    if (angle > 1e-9) {
      const turn = new THREE.Quaternion().setFromAxisAngle(this.spin.clone().normalize(), angle);
      this.rotation.premultiply(turn).normalize();
    }
    this.position.copy(this.center).sub(this.localCenter.clone().applyQuaternion(this.rotation));
    this.refresh();
  }

  /** Moves the bottle out of planes it has sunk into, without adding any speed. */
  separate(planes: Plane[]): void {
    for (const plane of planes) {
      let deepest = 0;
      this.eachPoint(plane, (_, distance) => { deepest = Math.min(deepest, distance); });
      if (deepest < -0.005) this.position.addScaledVector(plane.normal, (-0.005 - deepest) * 0.35);
    }
    this.refresh();
  }
}
