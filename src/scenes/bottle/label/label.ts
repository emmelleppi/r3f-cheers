import { smoothNoise } from '@bottle/materials/noise';
import {
  atan,
  Fn,
  float,
  If,
  length,
  max,
  min,
  mix,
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
type Vec3 = THREE.Node<'vec3'>;

/** Where the paper is glued, cm. It is centred on the straight part of the bottle. */
const RADIUS = 2.96;
const MIDDLE = 5.45;
/** The drawing, cm. Every label fits in it, whatever its shape. */
const WIDTH = 5;
const HEIGHT = 5.8;
const PIXELS = 200;

export function drawLabel(canvas: HTMLCanvasElement, design: LabelDesign): void {
  canvas.width = WIDTH * PIXELS;
  canvas.height = HEIGHT * PIXELS;
  const c = canvas.getContext('2d')!;
  c.fillStyle = design.paper;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.setTransform(PIXELS / 100, 0, 0, PIXELS / 100, canvas.width / 2, canvas.height / 2);
  design.draw(new Pen(c));
}

/** A paper label glued on the front of the bottle, drawn at runtime. */
export class Label {
  /** 0 hides it. */
  readonly amount = uniform(1);
  /** Half width, half height, radius of the corners at the top and at the bottom, cm. */
  private readonly shape = uniform(new THREE.Vector4());
  /** How far the edge has been eaten away, cm. */
  readonly corroded = uniform(0);
  private readonly canvas = document.createElement('canvas');
  private readonly map: THREE.CanvasTexture;
  private wanted: LabelName;

  /** The fonts of the design have to be loaded already, see `preload`. */
  constructor(name: LabelName) {
    this.wanted = name;
    this.map = new THREE.CanvasTexture(this.canvas);
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.map.anisotropy = 8;
    this.apply(LABELS[name]);
  }

  static preload(name: LabelName): Promise<void> {
    return loadFonts(LABELS[name].fonts);
  }

  dispose(): void {
    this.map.dispose();
  }

  async setDesign(name: LabelName): Promise<void> {
    this.wanted = name;
    await Label.preload(name);
    if (this.wanted === name) this.apply(LABELS[name]);
  }

  private apply(design: LabelDesign): void {
    const { halfWidth, halfHeight, top, bottom } = design.shape;
    this.shape.value.set(halfWidth, halfHeight, top, bottom);
    drawLabel(this.canvas, design);
    this.map.needsUpdate = true;
  }

  /** Position on the paper in cm, from its centre. */
  private readonly place = (p: Vec3) => vec2(atan(p.x, p.z).mul(RADIUS), p.y.sub(MIDDLE));

  /** Distance in cm from the edge of the paper for a point on the outer surface, negative on the paper. */
  readonly distance = Fn(([p]: [Vec3]) => {
    const at = this.place(p).toVar();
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

  /** The printed side, before lighting. */
  front(p: Vec3): Vec3 {
    const uv = this.place(p).div(vec2(WIDTH, HEIGHT)).add(0.5);
    const fibres = smoothNoise(p.mul(vec3(22, 60, 22)))
      .mul(0.025)
      .add(1);
    const within = this.distance(p).negate().toVar();
    const edge = smoothstep(0, 0.05, within).mul(0.12).add(0.88);
    // Acid leaves it brown before it eats it.
    const burnt = this.corroded
      .greaterThan(0)
      .select(smoothstep(this.corroded.mul(2).add(0.001), 0, within), float(0));
    const ink = texture(this.map, uv).rgb;
    return mix(ink, vec3(0.05, 0.022, 0.008), burnt.mul(0.85))
      .mul(fibres)
      .mul(edge);
  }

  /** The glued side, seen through the bottle. */
  readonly back: Vec3 = vec3(0.7, 0.66, 0.58);

  covers = (p: Vec3, margin: Float | number = 0): THREE.Node<'bool'> =>
    this.distance(p).lessThan(typeof margin === 'number' ? float(margin) : margin);
}
