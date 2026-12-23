import { smoothNoise } from '@bottle/materials/noise';
import { type BottleName, profiles, wallRadius } from '@profile';
import {
  abs,
  atan,
  cos,
  dFdx,
  dFdy,
  dot,
  Fn,
  float,
  If,
  length,
  max,
  min,
  mix,
  reflect,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { LABELS, type LabelDesign, type LabelName } from './designs';
import { loadFonts } from './fonts';
import { Pen } from './pen';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

/** The drawing, cm. Every label fits in it, whatever its shape. */
const WIDTH = 5;
const HEIGHT = 5.8;
const PIXELS = 200;

export function drawLabel(canvas: HTMLCanvasElement, design: LabelDesign, finishes = false): void {
  const scale = finishes ? PIXELS / 2 : PIXELS;
  canvas.width = WIDTH * scale;
  canvas.height = HEIGHT * scale;
  const c = canvas.getContext('2d')!;
  c.fillStyle = finishes ? '#000' : design.paper;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.setTransform(scale / 100, 0, 0, scale / 100, canvas.width / 2, canvas.height / 2);
  design.draw(new Pen(c, finishes));
}

/** A paper label glued on the front of the bottle, drawn at runtime. */
export class Label {
  /** 0 hides it. */
  readonly amount = uniform(1);
  /** Half width, half height, radius of the corners at the top and at the bottom, cm. */
  private readonly shape = uniform(new THREE.Vector4());
  /** How far the edge has been eaten away, cm. */
  readonly corroded = uniform(0);
  private readonly map = new THREE.CanvasTexture(document.createElement('canvas'));
  private readonly finishes = new THREE.CanvasTexture(document.createElement('canvas'));

  /** The fonts of the design have to be loaded already, see `preload`. */
  constructor(name: LabelName) {
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.map.anisotropy = 8;
    this.finishes.anisotropy = 4;
    this.apply(LABELS[name]);
  }

  static preload(name: LabelName): Promise<void> {
    return loadFonts(LABELS[name].fonts);
  }

  dispose(): void {
    this.map.dispose();
    this.finishes.dispose();
  }

  /** Fonts are loaded alongside the model before committing a drink change. */
  setDesign(name: LabelName): void {
    this.apply(LABELS[name]);
  }

  private apply(design: LabelDesign): void {
    const { halfWidth, halfHeight, top, bottom } = design.shape;
    this.shape.value.set(halfWidth, halfHeight, top, bottom);
    drawLabel(this.map.image, design);
    drawLabel(this.finishes.image, design, true);
    this.map.needsUpdate = true;
    this.finishes.needsUpdate = true;
  }

  private readonly paper = uniform(new THREE.Vector2());
  readonly wearOffset = uniform(0);

  setBottle(name: BottleName): void {
    const { outer, label } = profiles[name];
    this.wearOffset.value = Object.keys(profiles).indexOf(name) * 0.171;
    this.paper.value.set(wallRadius(outer, label), label);
  }

  /** Position on the paper in cm, from its centre. */
  private readonly place = (p: Vec3, angle = atan(p.x, p.z)) =>
    vec2(angle.mul(this.paper.x), p.y.sub(this.paper.y));

  /** Distance in cm from the edge of the paper for a point on the outer surface, negative on the paper. */
  private readonly distance = Fn(([p, at]: [Vec3, Vec2]) => {
    const corner = at.y.greaterThan(0).select(this.shape.z, this.shape.w).toVar();
    const q = at.abs().sub(this.shape.xy).add(corner).toVar();
    const box = length(max(q, 0))
      .add(min(max(q.x, q.y), 0))
      .sub(corner)
      .toVar();
    If(this.corroded.greaterThan(0), () => {
      const bites = smoothNoise(p.mul(1.9)).add(smoothNoise(p.mul(5.3)).mul(0.5));
      box.addAssign(max(bites.add(0.35), 0).mul(this.corroded));
    });
    return box.add(this.amount.oneMinus().mul(100));
  });

  /** R: foil, G: spot varnish, both: iridescent film. B: raised ink. */
  front(p: Vec3, normal: Vec3, view: Vec3) {
    const angle = atan(p.x, p.z).toVar();
    const at = this.place(p, angle).toVar();
    const distance = this.distance(p, at).toVar();
    const coverage = smoothstep(0.012, -0.012, distance).toVar();
    // Both mipmapped reads and screen derivatives need uniform control flow.
    const uv = at.div(vec2(WIDTH, HEIGHT)).add(0.5).toVar();
    const ink = texture(this.map, uv).rgb.toVar();
    const plate = texture(this.finishes, uv).rgb.toVar();
    // A one-pixel bevel lit from the top left even when the bottle tips over.
    const slope = dot(vec2(dFdx(plate.b), dFdy(plate.b)), vec2(0.35, 0.55)).toVar();
    If(coverage.greaterThan(0), () => {
      const within = distance.negate();
      const edge = smoothstep(0, 0.05, within).mul(0.12).add(0.88);
      const grain = smoothNoise(p.mul(vec3(22, 60, 22))).toVar();
      const lamp = max(dot(normal, vec3(-0.45, 0.4, 0.8)), 0)
        .mul(0.62)
        .add(0.36);
      const base = ink.mul(lamp).toVar();

      // Broad and narrow strips reflected by the curved foil. The fibre texture
      // breaks up the highlights without sampling the whole studio again.
      const ray = reflect(view.negate(), normal).toVar();
      const u = ray.x.add(ray.y.mul(0.28)).add(grain.mul(0.024)).toVar();
      const wide = smoothstep(0.43, 0, abs(u.add(0.27)));
      const strip = smoothstep(0.16, 0, abs(u.sub(0.37)));
      const shine = wide
        .add(strip)
        .mul(smoothstep(-0.1, 0.45, ray.z))
        .toVar();
      const metal = ink.mul(shine.mul(1.85).add(0.39)).add(shine.mul(shine).mul(0.15)).toVar();
      const film = min(plate.r, plate.g);
      If(film.greaterThan(0.01), () => {
        const spectrum = cos(vec3(0, 2.094, 4.189).add(u.mul(6)).add(p.y.mul(1.6)));
        metal.mulAssign(spectrum.mul(0.62).add(1));
      });
      base.addAssign(shine.mul(plate.g).mul(0.24));
      ink.assign(mix(base, metal, plate.r).mul(slope.add(1)).add(max(slope, 0).mul(0.12)));
      If(this.corroded.greaterThan(0), () => {
        const burnt = smoothstep(this.corroded.mul(2).add(0.001), 0, within);
        ink.assign(mix(ink, vec3(0.05, 0.022, 0.008), burnt.mul(0.85)));
      });
      ink.mulAssign(grain.mul(0.055).add(1).mul(edge));
      // Fraying exposes the fibre on the cut edge, leaving the lettering alone.
      const fray = smoothstep(0.075, 0, within).mul(smoothstep(0.13, 0.45, grain));
      ink.assign(mix(ink, vec3(0.74, 0.64, 0.49), fray.mul(0.28)));
    });
    return { ink, coverage, angle };
  }

  /** The glued side, seen through the bottle. */
  readonly back: Vec3 = vec3(0.7, 0.66, 0.58);

  covers = (p: Vec3, margin: Float | number = 0): THREE.Node<'bool'> =>
    this.distance(p, this.place(p)).lessThan(typeof margin === 'number' ? float(margin) : margin);
}
