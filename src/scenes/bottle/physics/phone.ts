import { GRAVITY } from '@bottle/physics/world';
import * as THREE from 'three/webgpu';

const G = 9.81;
/** A little stronger than life, otherwise the phone has to be shaken very hard. */
const GAIN = 1.4;
/** Phones are never held perfectly straight. */
const DEAD_ANGLE = THREE.MathUtils.degToRad(9);
const MAX_ANGLE = THREE.MathUtils.degToRad(80);

const _total = new THREE.Vector3();
const _own = new THREE.Vector3();

type PermissionApi = { requestPermission?: () => Promise<'granted' | 'denied'> };

/** Turns the phone's movements into the gravity felt by the bottle. */
export class PhoneMotion {
  static get available(): boolean {
    return 'DeviceMotionEvent' in window && matchMedia('(pointer: coarse)').matches;
  }

  active = false;
  private readonly steady = new THREE.Vector3();
  private readonly shake = new THREE.Vector3();
  private roll = 0;
  private last = 0;
  /** Safari reports every axis with the opposite sign. */
  private sign = 0;
  private samples = 0;

  /** Has to be called from a tap: iPhones ask the person for permission. */
  async start(): Promise<boolean> {
    const api = window.DeviceMotionEvent as unknown as PermissionApi;
    if (api.requestPermission && (await api.requestPermission().catch(() => 'denied')) !== 'granted')
      return false;
    this.sign = this.samples = 0;
    window.addEventListener('devicemotion', this.listen);
    this.active = true;
    return true;
  }

  stop(): void {
    window.removeEventListener('devicemotion', this.listen);
    this.active = false;
  }

  private readonly listen = (event: DeviceMotionEvent) => {
    const total = this.toScreen(event.accelerationIncludingGravity, _total);
    if (!total) return;
    if (this.samples++ === 0) this.steady.copy(total);
    this.steady.lerp(total, 0.12);
    // At rest the reading points up, and people hold the screen facing up or towards them.
    if (this.samples === 1 || this.samples === 20)
      this.sign = this.steady.y + this.steady.z >= 0 ? 1 : -1;

    const own = this.toScreen(event.acceleration, _own) ?? total.sub(this.steady);
    this.shake.copy(own).multiplyScalar(-this.sign);

    const x = -this.steady.x * this.sign;
    const y = -this.steady.y * this.sign;
    // Lying flat, the phone has no left or right.
    const upright = THREE.MathUtils.smoothstep(Math.hypot(x, y) / G, 0.3, 0.7);
    const angle = Math.atan2(x, -y);
    const beyond = Math.max(0, Math.min(MAX_ANGLE, Math.abs(angle)) - DEAD_ANGLE);
    this.roll = Math.sign(angle) * beyond * upright;
    this.last = performance.now();
  };

  /** From the axes of the device to those of the screen, which may be rotated. */
  private toScreen(
    a: DeviceMotionEventAcceleration | null,
    target: THREE.Vector3
  ): THREE.Vector3 | null {
    if (a?.x == null || a.y == null || a.z == null) return null;
    const turn = THREE.MathUtils.degToRad(screen.orientation?.angle ?? 0);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    return target.set(a.x * c - a.y * s, a.x * s + a.y * c, a.z);
  }

  apply(gravity: THREE.Vector3): void {
    gravity.set(0, -GRAVITY, 0);
    if (!this.active || performance.now() - this.last > 250) return;
    gravity.set(Math.sin(this.roll), -Math.cos(this.roll), 0).multiplyScalar(GRAVITY);
    const strength = this.shake.length();
    if (strength < 1) return;
    const push = Math.min(1500, ((strength - 1) * GAIN * GRAVITY) / G) / strength;
    gravity.x += this.shake.x * push;
    gravity.y += this.shake.y * push;
    gravity.z += this.shake.z * push * 0.35;
  }
}
