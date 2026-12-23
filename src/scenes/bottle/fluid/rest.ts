import * as THREE from 'three/webgpu';
import type { FrameMotion } from '../physics/world';

/** Changes smaller than these go unnoticed: cm/s² (one degree of tilt is about 4), 1/s and 1/s². */
const PUSH = 4;
const SPIN = 0.03;
const TWIST = 1;
/** Seconds without a push before ripples start to be damped, until they are fully, and until sleep. */
const EASE_FROM = 1.5;
const EASE_TO = 5;
const SLEEP = 7;

/**
 * Knows when nobody is moving the bottle. Particles never stop completely on their own, so the
 * liquid is calmed down first, and then not simulated at all until something moves again.
 */
export class Rest {
  /** 0..1, how much ripples should be damped. */
  calm = 0;
  asleep = false;
  private time = 0;
  private readonly gravity = new THREE.Vector3();

  /** `settled` is false while the liquid is changing for other reasons, such as its foam. */
  update(dt: number, motion: FrameMotion, settled: boolean): void {
    const moved =
      motion.gravity.distanceTo(this.gravity) > PUSH ||
      motion.angularVelocity.length() > SPIN ||
      motion.angularAcceleration.length() > TWIST;
    if (moved) this.wake(motion);
    else this.time += dt;
    const t = Math.min(1, Math.max(0, (this.time - EASE_FROM) / (EASE_TO - EASE_FROM)));
    this.calm = t * t * (3 - 2 * t);
    this.asleep = settled && this.time > SLEEP;
  }

  wake(motion: FrameMotion): void {
    this.time = 0;
    this.calm = 0;
    this.asleep = false;
    this.gravity.copy(motion.gravity);
  }
}
