import { PI, TAU } from '@math/math';

/**
 * Analytical second-order spring-damper solver (t3ssel8r formulation)
 * with pole-zero robust stability mode for arbitrary variable framerates.
 * Zero per-frame allocations.
 */
export class SecondOrderDynamicsScalar {
  private xp = 0;
  private y = 0;
  private yd = 0;

  private w = 0;
  private z = 0;
  private d = 0;
  private k1 = 0;
  private k2 = 0;
  private k3 = 0;

  constructor(f = 1.5, z = 0.85, r = 0, initial = 0) {
    this.setParams(f, z, r);
    this.reset(initial);
  }

  setParams(f: number, z: number, r: number): void {
    this.w = TAU * Math.max(0.001, f);
    this.z = Math.max(0, z);
    this.d = this.w * Math.sqrt(Math.abs(this.z * this.z - 1));
    this.k1 = this.z / (PI * Math.max(0.001, f));
    this.k2 = 1 / (this.w * this.w);
    this.k3 = (r * this.z) / this.w;
  }

  reset(value: number): void {
    this.xp = value;
    this.y = value;
    this.yd = 0;
  }

  get value(): number {
    return this.y;
  }

  get velocity(): number {
    return this.yd;
  }

  update(dt: number, target: number, targetVelocity?: number): number {
    if (dt <= 0) return this.y;
    const xd = targetVelocity ?? (target - this.xp) / dt;
    this.xp = target;

    // Pole-zero matched coefficients (unconditionally stable at any dt)
    let k1Stable: number;
    let k2Stable: number;
    if (this.w * dt < this.z) {
      k1Stable = this.k1;
      k2Stable = Math.max(this.k2, (dt * dt) / 2 + (dt * this.k1) / 2, dt * this.k1);
    } else {
      const t1 = Math.exp(-this.z * this.w * dt);
      const alpha = 2 * t1 * (this.z <= 1 ? Math.cos(dt * this.d) : Math.cosh(dt * this.d));
      const beta = t1 * t1;
      const t2 = dt / (1 + beta - alpha);
      k1Stable = (1 - beta) * t2;
      k2Stable = dt * t2;
    }

    this.y += dt * this.yd;
    this.yd += (dt * (target + this.k3 * xd - this.y - k1Stable * this.yd)) / k2Stable;
    return this.y;
  }
}

/**
 * 2D zero-allocation second-order dynamics (ideal for smoothed pointer/cursor input).
 */
export class SecondOrderDynamics2D {
  readonly x: SecondOrderDynamicsScalar;
  readonly y: SecondOrderDynamicsScalar;

  constructor(f = 2, z = 0.85, r = 0, initX = 0, initY = 0) {
    this.x = new SecondOrderDynamicsScalar(f, z, r, initX);
    this.y = new SecondOrderDynamicsScalar(f, z, r, initY);
  }

  setParams(f: number, z: number, r: number): void {
    this.x.setParams(f, z, r);
    this.y.setParams(f, z, r);
  }

  reset(x: number, y: number): void {
    this.x.reset(x);
    this.y.reset(y);
  }

  update(dt: number, targetX: number, targetY: number): void {
    this.x.update(dt, targetX);
    this.y.update(dt, targetY);
  }
}
