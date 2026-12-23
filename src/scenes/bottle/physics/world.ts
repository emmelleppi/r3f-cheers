import { type BottleName, profiles } from '@profile';
import * as THREE from 'three/webgpu';
import { type Plane, RigidBody } from './body';

export const STEP = 1 / 120;
export const GRAVITY = 250;

/** Approximate empty masses in grams, centre height in cm for a longneck. */
const GLASS_MASS = 210;
const PET_MASS = 26;
const EMPTY_CENTER = 8.2;
/** Seconds a fallen bottle lies still before it stands up again. */
const PATIENCE = 1.4;
/** The label faces the camera, turned a little to the side. */
const UPRIGHT = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.1, 0));

const _point = new THREE.Vector3();
const _arm = new THREE.Vector3();
const _impulse = new THREE.Vector3();
const _velocity = new THREE.Vector3();
const _change = new THREE.Vector3();
const _middle = new THREE.Vector3();
const _goal = new THREE.Vector3();
const _up = new THREE.Vector3();
const _rotation = new THREE.Quaternion();
const _inverse = new THREE.Quaternion();

/** How the bottle moves, in its own frame of reference. This is what the liquid feels. */
export interface FrameMotion {
  /** Gravity minus the acceleration of the bottle's origin. */
  readonly gravity: THREE.Vector3;
  readonly angularVelocity: THREE.Vector3;
  readonly angularAcceleration: THREE.Vector3;
}

interface Rise {
  time: number;
  readonly duration: number;
  readonly position: THREE.Vector3;
  readonly rotation: THREE.Quaternion;
  readonly x: number;
}

export class PhysicsWorld {
  readonly motion: FrameMotion = {
    gravity: new THREE.Vector3(),
    angularVelocity: new THREE.Vector3(),
    angularAcceleration: new THREE.Vector3(),
  };
  /** Speed change of the last step beyond what the hand can do, a measure of how hard the bottle was hit. */
  impact = 0;
  /** Gravity plus whatever the phone's sensors add, in world space. */
  readonly gravity = new THREE.Vector3(0, -GRAVITY, 0);
  /** Closes the top of the screen too, for when the phone is being shaken. */
  confined = false;
  /** Called when the glass knocks on something: approach speed in cm/s, and height of the contact on the bottle. */
  onKnock: ((speed: number, height: number) => void) | null = null;

  private readonly body = new RigidBody();
  private emptyMass = GLASS_MASS;
  private heightScale = 1;
  private readonly planes: Plane[];
  private readonly left: Plane;
  private readonly right: Plane;
  private readonly ceiling: Plane;
  private halfWidth = 30;
  private top = 28;
  private calm = 0;
  private idle = 0;
  private rise: Rise | null = null;
  private grab: { local: THREE.Vector3; target: THREE.Vector3 } | null = null;

  private readonly previousPosition = new THREE.Vector3();
  private readonly previousRotation = new THREE.Quaternion();
  private readonly originVelocity = new THREE.Vector3();
  private readonly spin = new THREE.Vector3();
  private readonly acceleration = new THREE.Vector3();
  private readonly spinRate = new THREE.Vector3();

  constructor() {
    const plane = (x: number, y: number, z: number, offset: number, friction: number): Plane => ({
      normal: new THREE.Vector3(x, y, z),
      offset,
      friction,
      restitution: 0.3,
    });
    // Only the floor has friction, so the bottle does not stay propped up against the edge of the screen.
    this.left = plane(1, 0, 0, -30, 0);
    this.right = plane(-1, 0, 0, -30, 0);
    this.ceiling = plane(0, -1, 0, -70, 0);
    this.planes = [
      plane(0, 1, 0, 0, 0.52),
      this.ceiling,
      plane(0, 0, 1, -14, 0),
      plane(0, 0, -1, -10, 0),
      this.left,
      this.right,
    ];
    this.body.position.set(0, 1.2, 0);
    this.body.rotation.setFromEuler(new THREE.Euler(0, 0.1, 0.06));
    this.setLiquid(320, new THREE.Vector3(0, 6.3, 0));
    this.previousPosition.copy(this.body.position);
    this.previousRotation.copy(this.body.rotation);
  }

  get up(): number {
    return _up.set(0, 1, 0).applyQuaternion(this.body.rotation).y;
  }

  setBottle(name: BottleName): void {
    this.body.setBottle(name);
    this.emptyMass = profiles[name].closure === 'screw' ? PET_MASS : GLASS_MASS;
    this.heightScale = profiles[name].cap.at(-1)![1] / profiles.beer.cap.at(-1)![1];
    this.calm = this.idle = 0;
  }

  /** The liquid shifts the bottle's weight around as it moves. */
  setLiquid(mass: number, center: THREE.Vector3): void {
    const total = this.emptyMass + mass;
    const shell = this.emptyMass / total;
    const shellCenter = EMPTY_CENTER * this.heightScale;
    const middle = _middle.set(
      center.x * (1 - shell),
      shellCenter * shell + center.y * (1 - shell),
      center.z * (1 - shell)
    );
    const spread = (this.emptyMass * mass) / total;
    const side =
      this.emptyMass * 38 * this.heightScale ** 2 + mass * 12 + spread * (shellCenter - center.y) ** 2;
    this.body.setMass(total, middle, side, this.emptyMass * 7.5 + mass * 1.2);
  }

  /** Keeps the bottle inside the visible area. */
  setView(halfWidth: number, top: number): void {
    this.halfWidth = halfWidth;
    this.top = top;
    this.left.offset = this.right.offset = -halfWidth;
  }

  startDrag(worldPoint: THREE.Vector3): void {
    this.rise = null;
    this.grab = { local: this.toLocal(worldPoint), target: worldPoint.clone() };
  }

  toLocal(worldPoint: THREE.Vector3): THREE.Vector3 {
    return worldPoint
      .clone()
      .sub(this.body.position)
      .applyQuaternion(this.body.rotation.clone().invert());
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
    const { body } = this;
    const point = _point.copy(this.grab.local).applyQuaternion(body.rotation).add(body.position);
    const arm = _arm.subVectors(point, body.center);
    const effective = 1 / (1 / body.mass + arm.lengthSq() / body.inertia);

    const stiffness = 700;
    const impulse = _impulse
      .subVectors(this.grab.target, point)
      .clampLength(0, 14)
      .multiplyScalar(stiffness * STEP)
      .addScaledVector(body.velocityAt(point, _velocity), -2 * Math.sqrt(stiffness) * STEP)
      .multiplyScalar(effective)
      // Carry the weight, otherwise the bottle hangs below the pointer.
      .addScaledVector(this.gravity, -body.mass * STEP * 0.9);
    body.applyImpulse(impulse, point);
    body.spin.multiplyScalar(Math.exp(-2.2 * STEP));
  }

  /** An instant change of velocity, for tests and measurements. */
  kick(linear: THREE.Vector3, angular: THREE.Vector3): void {
    this.body.velocity.add(linear);
    this.body.spin.add(angular);
  }

  /** Puts the bottle back on its base, wherever it is. */
  standUp(): void {
    if (this.grab) return;
    const { body } = this;
    const turn = body.rotation.angleTo(UPRIGHT);
    const room = Math.max(0, this.halfWidth - 3.6);
    this.rise = {
      time: 0,
      duration: 0.55 + turn * 0.4,
      position: body.position.clone(),
      rotation: body.rotation.clone(),
      x: THREE.MathUtils.clamp(body.center.x, -room, room),
    };
  }

  /** Moves the bottle along a smooth path by setting its velocity, so the liquid feels a real motion. */
  private followRise(rise: Rise): void {
    const { body } = this;
    rise.time += STEP;
    const t = Math.min(1, rise.time / rise.duration);
    const s = t * t * t * (t * (t * 6 - 15) + 10);
    const rotation = _rotation.copy(rise.rotation).slerp(UPRIGHT, s);
    const position = _point.copy(rise.position).lerp(_goal.set(rise.x, 0, 0), s);
    const hop = Math.sin(Math.PI * s) * 1.2;
    position.y =
      Math.max(position.y, body.clearance(_up.set(0, 1, 0).applyQuaternion(rotation).y)) + hop;

    _goal.copy(body.localCenter).applyQuaternion(rotation).add(position);
    body.velocity.subVectors(_goal, body.center).divideScalar(STEP);
    const delta = rotation.multiply(_inverse.copy(body.rotation).invert());
    if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
    const sine = Math.hypot(delta.x, delta.y, delta.z);
    const rate = sine < 1e-6 ? 0 : (2 * Math.atan2(sine, delta.w)) / sine / STEP;
    body.spin.set(delta.x, delta.y, delta.z).multiplyScalar(rate);
    if (t >= 1) {
      this.rise = null;
      body.velocity.set(0, 0, 0);
      body.spin.set(0, 0, 0);
    }
  }

  /** Rocking and rolling die out quickly while the bottle touches something. */
  private settle(): void {
    const { body } = this;
    const speed = body.velocity.length();
    const turning = body.spin.length();
    const level = Math.hypot(this.gravity.x, this.gravity.z) < 12;
    const steady = Math.abs(this.gravity.y + GRAVITY) < 40;

    // The contacts never settle completely, and the liquid would feel the bottle tremble.
    this.calm = body.touching && level && steady && speed < 1.5 && turning < 0.2 ? this.calm + 1 : 0;
    if (body.touching) body.spin.multiplyScalar(Math.exp(-3.2 * STEP));
    if (this.calm > 30) {
      body.velocity.set(0, 0, 0);
      body.spin.set(0, 0, 0);
    }

    this.idle =
      body.touching && level && speed < 6 && turning < 0.6 && this.up < 0.985 ? this.idle + STEP : 0;
    if (this.idle > PATIENCE) {
      this.idle = 0;
      this.standUp();
    }
  }

  step(): void {
    const { body } = this;
    this.ceiling.offset = this.confined && !this.grab ? -Math.max(24, this.top) : -70;
    this.previousPosition.copy(body.position);
    this.previousRotation.copy(body.rotation);
    if (this.rise) {
      this.calm = this.idle = 0;
      this.followRise(this.rise);
      body.integrate(STEP);
    } else {
      this.applyDrag();
      body.velocity.addScaledVector(this.gravity, STEP).multiplyScalar(Math.exp(-0.02 * STEP));
      body.spin.multiplyScalar(Math.exp(-0.35 * STEP));
      body.collide(this.planes, STEP);
      const { knock } = body;
      if (this.grab) this.calm = this.idle = 0;
      else this.settle();
      body.integrate(STEP);
      body.separate(this.planes);
      if (knock.speed > 0) this.onKnock?.(knock.speed, knock.height);
    }
    this.measure();
  }

  private measure(): void {
    const { body } = this;
    const inverse = _inverse.copy(body.rotation).invert();
    const velocity = body.velocityAt(body.position, _velocity);
    const change = _change.subVectors(velocity, this.originVelocity);
    this.impact = Math.max(0, change.length() - 6);
    // Spread each knock over a few steps: same push, without the solver's high-frequency noise.
    const blend = 0.35;
    this.acceleration.lerp(change.divideScalar(STEP), blend);
    this.spinRate.lerp(_change.subVectors(body.spin, this.spin).divideScalar(STEP), blend);
    if (this.calm > 30) {
      this.acceleration.set(0, 0, 0);
      this.spinRate.set(0, 0, 0);
    }
    this.motion.gravity.copy(this.gravity).sub(this.acceleration).applyQuaternion(inverse);
    this.motion.angularAcceleration.copy(this.spinRate).applyQuaternion(inverse);
    this.motion.angularVelocity.copy(body.spin).applyQuaternion(inverse);
    this.originVelocity.copy(velocity);
    this.spin.copy(body.spin);
  }

  /** Interpolated pose, `alpha` between the last two steps. */
  pose(object: THREE.Object3D, alpha: number): void {
    object.position.lerpVectors(this.previousPosition, this.body.position, alpha);
    object.quaternion.slerpQuaternions(this.previousRotation, this.body.rotation, alpha);
  }
}

/** Average of the motion over the physics steps of a frame: the liquid gets the same total push. */
export class MotionAverage implements FrameMotion {
  readonly gravity = new THREE.Vector3();
  readonly angularVelocity = new THREE.Vector3();
  readonly angularAcceleration = new THREE.Vector3();
  private count = 0;

  reset(): void {
    this.count = 0;
  }

  add(motion: FrameMotion): void {
    const share = 1 / ++this.count;
    this.gravity.lerp(motion.gravity, share);
    this.angularVelocity.lerp(motion.angularVelocity, share);
    this.angularAcceleration.lerp(motion.angularAcceleration, share);
  }
}
