import lettering from '../../../../assets/MarcoLudovicoPerego.json';

// Blood's spring model, in the original tracing's units, independent of screen DPR.
export const width = lettering.box[2];
export const height = lettering.box[3];
export const margin = 52;
const coral = 0xff4425,
  gold = 0xffa500,
  mint = 0x00b786,
  blue = 0x008edd,
  violet = 0xa446d4;
const colors = [
  ...[coral, gold, mint, blue, violet], // Marco
  ...[blue, violet, coral, gold, mint, coral, violet, blue], // Ludovico
  ...[mint, gold, blue, violet, coral, gold], // Perego
];
const reach = 86;
const bendFrequency = 2 * Math.PI * 1.7;
const widthFrequency = 2 * Math.PI * 2.3;

export class LiquidLettering {
  private readonly rest: Float32Array;
  private readonly previous: Int32Array;
  private readonly next: Int32Array;
  private readonly offsets: Float32Array;
  private readonly velocities: Float32Array;
  private readonly relaxed: Float32Array;
  /** One rounded cross-section per sample: centre, radius and pigment. */
  readonly points: Float32Array;
  private sleeping = true;
  private nx = 0;
  private ny = 0;

  constructor() {
    const rest: number[] = [];
    const previous: number[] = [];
    const next: number[] = [];
    const pigments: number[] = [];
    for (const [g, glyph] of lettering.glyphs.entries()) {
      for (const { pts, closed } of glyph.strokes) {
        const first = previous.length;
        const last = first + pts.length - 1;
        for (const point of pts) {
          const i = previous.length;
          rest.push(...point);
          pigments.push(colors[g]);
          previous.push(i > first ? i - 1 : closed ? last : i);
          next.push(i < last ? i + 1 : closed ? first : i);
        }
      }
    }
    this.previous = new Int32Array(previous);
    this.next = new Int32Array(next);
    this.rest = new Float32Array(rest);
    // Per point: centre displacement (xy), left/right width strains (zw).
    this.offsets = new Float32Array(rest.length);
    this.velocities = new Float32Array(rest.length);
    this.relaxed = new Float32Array(previous.length * 2);
    this.points = new Float32Array(rest.length);
    for (let i = 0; i < pigments.length; i++) this.points[4 * i + 3] = pigments[i];
    this.pack();
  }

  private normal(i: number) {
    const p = this.previous[i] * 4;
    const n = this.next[i] * 4;
    const r = this.rest;
    const o = this.offsets;
    const tx = r[n] + o[n] - r[p] - o[p];
    const ty = r[n + 1] + o[n + 1] - r[p + 1] - o[p + 1];
    const length = Math.hypot(tx, ty) || 1;
    this.nx = ty / length;
    this.ny = -tx / length;
  }

  private pack() {
    const r = this.rest;
    const o = this.offsets;
    const data = this.points;
    for (let i = 0; i < this.next.length; i++) {
      const j = 4 * i;
      const left = r[j + 2] * (1 + o[j + 2]);
      const right = r[j + 3] * (1 + o[j + 3]);
      const x = r[j] + o[j] + margin;
      const y = r[j + 1] + o[j + 1] + margin;
      this.normal(i);
      const shift = (left - right) * 0.5;
      data[j] = x + this.nx * shift;
      data[j + 1] = y + this.ny * shift;
      data[j + 2] = (left + right) * 0.5;
    }
  }

  update(dt: number, x: number, y: number, vx: number, vy: number, reduced: boolean) {
    const speed = Math.hypot(vx, vy);
    const push =
      !reduced && speed > 28 && x > -reach && y > -reach && x < width + reach && y < height + reach;
    if (this.sleeping && !push) return false;
    const r = this.rest;
    const o = this.offsets;
    const v = this.velocities;
    const count = this.next.length;
    const steps = dt > 1 / 70 ? 2 : 1;
    const h = Math.min(1 / 30, dt) / steps;
    const strength = Math.min(1.5, speed / 1100);
    const relaxed = this.relaxed;
    for (let step = 0; !reduced && step < steps; step++) {
      for (let i = 0; i < count; i++) {
        const j = i * 4;
        if (push) {
          const dx = r[j] + o[j] - x;
          const dy = r[j + 1] + o[j + 1] - y;
          const influence = Math.exp(-(dx * dx + dy * dy) / (reach * reach));
          if (influence > 0.01) {
            const impulse = influence * strength * h;
            v[j] += impulse * vx * 1.65;
            v[j + 1] += impulse * vy * 1.65;
            this.normal(i);
            const side = (2.2 * (vx * this.nx + vy * this.ny)) / speed;
            v[j + 2] += ((impulse * speed) / reach) * (0.9 + side);
            v[j + 3] += ((impulse * speed) / reach) * (0.9 - side);
          }
        }
        for (let k = j; k < j + 4; k++) {
          const strain = k >= j + 2;
          const omega = strain ? widthFrequency : bendFrequency;
          const damping = strain ? 0.24 : 0.2;
          v[k] -= omega * (omega * o[k] + 2 * damping * v[k]) * h;
          o[k] += v[k] * h;
          if (strain) o[k] = Math.min(0.9, Math.max(-0.55, o[k]));
        }
      }
      // Tension along each stroke, with free ends and a local bend limit.
      for (let i = 0; i < count; i++) {
        const j = i * 4;
        const p = this.previous[i] * 4;
        const n = this.next[i] * 4;
        const tension = p === j || n === j ? 0 : 0.3;
        const dx = o[j] + tension * ((o[p] + o[n]) * 0.5 - o[j]);
        const dy = o[j + 1] + tension * ((o[p + 1] + o[n + 1]) * 0.5 - o[j + 1]);
        const limit = 0.85 * Math.min(r[j + 2], r[j + 3]) + 3;
        const scale = Math.min(1, limit / Math.max(0.001, Math.hypot(dx, dy)));
        relaxed[2 * i] = dx * scale;
        relaxed[2 * i + 1] = dy * scale;
      }
      for (let i = 0; i < count; i++) {
        o[i * 4] = relaxed[2 * i];
        o[i * 4 + 1] = relaxed[2 * i + 1];
      }
    }
    let energy = 0;
    for (let i = 0; i < o.length; i++) {
      energy += (Math.abs(o[i]) + 0.1 * Math.abs(v[i])) * (i % 4 < 2 ? 1 : 10);
    }
    this.sleeping = reduced || (!push && energy < 0.02 * count);
    if (this.sleeping) {
      o.fill(0);
      v.fill(0);
    }
    this.pack();
    return true;
  }
}
