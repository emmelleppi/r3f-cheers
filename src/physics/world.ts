import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three/webgpu';
import { outerProfile } from '../../assets/bottle/profile';

export const STEP = 1 / 120;

/** Grams, and grams * cm². */
const GLASS_MASS = 210;
const GLASS_CENTER = 8.2;
const FLOOR_THICKNESS = 10;

/** How the bottle moves, in its own frame of reference. This is what the liquid feels. */
export interface FrameMotion {
  /** Gravity minus the acceleration of the bottle's origin. */
  readonly gravity: THREE.Vector3;
  readonly angularVelocity: THREE.Vector3;
  readonly angularAcceleration: THREE.Vector3;
}

export class PhysicsWorld {
  readonly motion: FrameMotion = {
    gravity: new THREE.Vector3(),
    angularVelocity: new THREE.Vector3(),
    angularAcceleration: new THREE.Vector3(),
  };
  /** Strongest speed change of the last step, a measure of how hard the bottle was hit. */
  impact = 0;

  private readonly world: RAPIER.World;
  private readonly bottle: RAPIER.RigidBody;
  private readonly walls: RAPIER.Collider[];
  private calm = 0;
  private grab: { local: THREE.Vector3; target: THREE.Vector3 } | null = null;

  private readonly previousPosition = new THREE.Vector3();
  private readonly previousRotation = new THREE.Quaternion();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly originVelocity = new THREE.Vector3();
  private readonly spin = new THREE.Vector3();
  private readonly acceleration = new THREE.Vector3();
  private readonly spinRate = new THREE.Vector3();
  private readonly mass = { total: GLASS_MASS, inertia: 1 };

  static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    return new PhysicsWorld();
  }

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -250, z: 0 });
    this.world.timestep = STEP;
    this.world.lengthUnit = 10;

    const plane = (x: number, y: number, z: number, w: number, h: number, d: number) =>
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(w, h, d).setTranslation(x, y, z).setFriction(0.6).setRestitution(0.25),
      );
    plane(0, -FLOOR_THICKNESS, 0, 200, FLOOR_THICKNESS, 200);
    this.walls = [plane(-40, 0, 0, 10, 200, 200), plane(40, 0, 0, 10, 200, 200)];
    // Slippery, so the bottle does not stay propped up against the edge of the screen.
    for (const wall of [plane(0, 0, -24, 200, 200, 10), plane(0, 0, 20, 200, 200, 10), ...this.walls]) {
      wall.setFriction(0);
      wall.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
    }

    this.bottle = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, 7, 0)
        .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.25, 0.12)))
        .setCcdEnabled(true)
        .setCanSleep(false)
        .setAngularDamping(0.35)
        .setLinearDamping(0.02),
    );
    this.createHulls();
    this.setLiquid(320, new THREE.Vector3(0, 6.3, 0));
    this.read();
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
  }

  /** The profile is not convex, so it is split into slices that are. */
  private createHulls(): void {
    const profile = outerProfile(0.3);
    const slices: [number, number][] = [[0, 10.2], [10.2, 14.6], [14.6, 18.9], [18.9, 20.4]];
    const ring = (points: number[], r: number, y: number) => {
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        points.push(r * Math.cos(a), y, r * Math.sin(a));
      }
    };
    const add = (points: number[]) => {
      const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(points));
      if (!hull) throw new Error('Degenerate bottle collider');
      this.world.createCollider(hull.setDensity(0).setFriction(0.45).setRestitution(0.35), this.bottle);
    };
    for (const [low, high] of slices) {
      const points: number[] = [];
      for (const [r, y] of profile) if (r > 1 && y >= low - 0.3 && y <= high + 0.3) ring(points, r, y);
      add(points);
    }
    const cap: number[] = [];
    ring(cap, 1.68, 20.36);
    ring(cap, 1.4, 21.1);
    add(cap);
  }

  /** The liquid shifts the bottle's weight around as it moves. */
  setLiquid(mass: number, center: THREE.Vector3): void {
    const total = GLASS_MASS + mass;
    const glass = GLASS_MASS / total;
    const y = GLASS_CENTER * glass + center.y * (1 - glass);
    const x = center.x * (1 - glass);
    const z = center.z * (1 - glass);
    const spread = (GLASS_MASS * mass) / total;
    const side = GLASS_MASS * 38 + mass * 12 + spread * (GLASS_CENTER - center.y) ** 2;
    this.mass.total = total;
    this.mass.inertia = side;
    this.bottle.setAdditionalMassProperties(
      total,
      { x, y, z },
      { x: side, y: GLASS_MASS * 7.5 + mass * 1.2, z: side },
      { x: 0, y: 0, z: 0, w: 1 },
      true,
    );
  }

  setGravity(value: number): void {
    this.world.gravity.y = -value;
  }

  /** Keeps the bottle inside the visible area. */
  setHalfWidth(halfWidth: number): void {
    this.walls[0]!.setTranslation({ x: -halfWidth - 10, y: 0, z: 0 });
    this.walls[1]!.setTranslation({ x: halfWidth + 10, y: 0, z: 0 });
  }

  startDrag(worldPoint: THREE.Vector3): void {
    const local = worldPoint.clone().sub(this.position).applyQuaternion(this.rotation.clone().invert());
    this.grab = { local, target: worldPoint.clone() };
  }

  moveDrag(worldPoint: THREE.Vector3): void {
    this.grab?.target.copy(worldPoint);
  }

  endDrag(): void {
    this.grab = null;
  }

  get dragging(): boolean {
    return this.grab !== null;
  }

  /** Critically damped spring between the grabbed point and the pointer. */
  private applyDrag(): void {
    if (!this.grab) return;
    const point = this.grab.local.clone().applyQuaternion(this.rotation).add(this.position);
    const com = this.bottle.worldCom();
    const arm = point.clone().sub(com);
    const spin = this.bottle.angvel();
    const velocity = new THREE.Vector3().copy(this.bottle.linvel()).add(new THREE.Vector3().copy(spin).cross(arm));
    const effective = 1 / (1 / this.mass.total + arm.lengthSq() / this.mass.inertia);

    const stiffness = 700;
    const impulse = this.grab.target
      .clone()
      .sub(point)
      .clampLength(0, 14)
      .multiplyScalar(stiffness * STEP)
      .addScaledVector(velocity, -2 * Math.sqrt(stiffness) * STEP)
      .multiplyScalar(effective);
    // Carry the weight, otherwise the bottle hangs below the pointer.
    impulse.y -= this.world.gravity.y * this.mass.total * STEP * 0.9;
    this.bottle.applyImpulseAtPoint(impulse, point, true);
    this.bottle.applyTorqueImpulse(
      new THREE.Vector3().copy(spin).multiplyScalar(-this.mass.inertia * 2.2 * STEP),
      true,
    );
  }

  /** For tests and the "shake" button: an instant change of velocity. */
  kick(linear: THREE.Vector3, angular: THREE.Vector3): void {
    this.bottle.setLinvel(new THREE.Vector3().copy(this.bottle.linvel()).add(linear), true);
    this.bottle.setAngvel(new THREE.Vector3().copy(this.bottle.angvel()).add(angular), true);
  }

  /** Rocking and rolling die out quickly while the bottle touches something. */
  private applyContactFriction(): void {
    let touching = false;
    for (let i = 0; i < this.bottle.numColliders() && !touching; i++) {
      this.world.contactPairsWith(this.bottle.collider(i), () => { touching = true; });
    }
    if (!touching || this.grab) {
      this.calm = 0;
      return;
    }
    const spin = new THREE.Vector3().copy(this.bottle.angvel());
    const speed = new THREE.Vector3().copy(this.bottle.linvel()).length();
    // The contact solver never settles completely, and the liquid would feel it tremble.
    this.calm = speed < 1.5 && spin.length() < 0.2 ? this.calm + 1 : 0;
    const resting = this.calm > 30;
    this.bottle.setAngvel(spin.multiplyScalar(resting ? 0 : Math.exp(-3.2 * STEP)), true);
    if (resting) this.bottle.setLinvel({ x: 0, y: 0, z: 0 }, true);
  }

  private read(): void {
    this.position.copy(this.bottle.translation());
    this.rotation.copy(this.bottle.rotation());
  }

  step(): void {
    this.applyDrag();
    this.applyContactFriction();
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
    this.world.step();
    this.read();

    const inverse = this.rotation.clone().invert();
    const spin = new THREE.Vector3().copy(this.bottle.angvel());
    // linvel() is the velocity of the centre of mass; move it to the bottle's origin.
    const arm = this.position.clone().sub(this.bottle.worldCom());
    const velocity = new THREE.Vector3().copy(this.bottle.linvel()).add(spin.clone().cross(arm));

    const change = velocity.clone().sub(this.originVelocity);
    this.impact = Math.max(0, change.length() - 6);
    // Spread each knock over a few steps: same push, without the solver's high-frequency noise.
    const blend = 0.35;
    this.acceleration.lerp(change.divideScalar(STEP), blend);
    this.spinRate.lerp(spin.clone().sub(this.spin).divideScalar(STEP), blend);
    if (this.calm > 30) {
      this.acceleration.set(0, 0, 0);
      this.spinRate.set(0, 0, 0);
    }
    this.motion.gravity.copy(this.world.gravity).sub(this.acceleration).applyQuaternion(inverse);
    this.motion.angularAcceleration.copy(this.spinRate).applyQuaternion(inverse);
    this.motion.angularVelocity.copy(spin).applyQuaternion(inverse);
    this.originVelocity.copy(velocity);
    this.spin.copy(spin);
  }

  /** Interpolated pose, `alpha` between the last two steps. */
  pose(object: THREE.Object3D, alpha: number): void {
    object.position.lerpVectors(this.previousPosition, this.position, alpha);
    object.quaternion.slerpQuaternions(this.previousRotation, this.rotation, alpha);
  }
}
