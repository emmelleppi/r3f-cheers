import { getSeedRandomFn } from '@math/math';

const TABLE_SIZE = 256;
const TABLE_MASK = TABLE_SIZE - 1;

/**
 * Keijiro Klak-inspired 6-channel 3-octave 1D FBM Brownian motion
 * for organic handheld camera & object shake. Zero per-frame allocations.
 */
export class BrownianMotion {
  positionAmplitude = 0.08;
  rotationAmplitude = 0.02;
  frequency = 0.45;
  octaves = 3;

  readonly position = { x: 0, y: 0, z: 0 };
  readonly rotation = { x: 0, y: 0, z: 0 };

  private readonly table: Float32Array;
  private readonly timeOffsets: Float32Array;

  constructor(seed = 'brownian-default') {
    const rand = getSeedRandomFn(seed);
    this.table = new Float32Array(TABLE_SIZE);
    for (let i = 0; i < TABLE_SIZE; i++) {
      this.table[i] = rand() * 2 - 1;
    }
    this.timeOffsets = new Float32Array(6);
    for (let i = 0; i < 6; i++) {
      this.timeOffsets[i] = rand() * 1000;
    }
  }

  private sample1D(x: number): number {
    const xi = Math.floor(x);
    const xf = x - xi;
    const t = xf * xf * (3 - 2 * xf);
    const a = this.table[xi & TABLE_MASK]!;
    const b = this.table[(xi + 1) & TABLE_MASK]!;
    return a + (b - a) * t;
  }

  private fbm(x: number): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < this.octaves; i++) {
      sum += this.sample1D(x * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }

  update(dt: number): void {
    const step = dt * this.frequency;
    for (let i = 0; i < 6; i++) {
      this.timeOffsets[i]! += step;
    }

    this.position.x = this.fbm(this.timeOffsets[0]!) * this.positionAmplitude;
    this.position.y = this.fbm(this.timeOffsets[1]!) * this.positionAmplitude;
    this.position.z = this.fbm(this.timeOffsets[2]!) * this.positionAmplitude;

    this.rotation.x = this.fbm(this.timeOffsets[3]!) * this.rotationAmplitude;
    this.rotation.y = this.fbm(this.timeOffsets[4]!) * this.rotationAmplitude;
    this.rotation.z = this.fbm(this.timeOffsets[5]!) * this.rotationAmplitude;
  }
}
