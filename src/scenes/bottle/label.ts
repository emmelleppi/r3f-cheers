import { smoothNoise } from '@bottle/materials/noise';
import { atan, Fn, float, length, max, min, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

export interface LabelDesign {
  readonly title: string;
  readonly kind: string;
  readonly detail: string;
  readonly paper: string;
  readonly ink: string;
  readonly accent: string;
  readonly motif: 'sun' | 'bubbles' | 'waves' | 'grapes';
}

/** Where the paper is glued, cm. It is centred under the lettering. */
const RADIUS = 2.96;
const HALF_WIDTH = 2.15;
const MIDDLE = 5.45;
const HALF_HEIGHT = 2.2;
const CORNER = 0.28;

const PIXELS = 240;
const W = Math.round(HALF_WIDTH * 2 * PIXELS);
const H = Math.round(HALF_HEIGHT * 2 * PIXELS);
const FONT = '"Futura", "Avenir Next", "Century Gothic", "Roboto", system-ui, sans-serif';

type Motif = (c: CanvasRenderingContext2D, x: number, y: number, r: number, design: LabelDesign) => void;

const disc = (c: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
};

const MOTIFS: Record<LabelDesign['motif'], Motif> = {
  sun(c, x, y, r, { accent }) {
    c.fillStyle = c.strokeStyle = accent;
    disc(c, x, y, r * 0.52);
    c.fill();
    c.lineWidth = r * 0.1;
    c.lineCap = 'round';
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const end = i % 2 ? 0.86 : 1;
      c.beginPath();
      c.moveTo(x + Math.cos(a) * r * 0.68, y + Math.sin(a) * r * 0.68);
      c.lineTo(x + Math.cos(a) * r * end, y + Math.sin(a) * r * end);
      c.stroke();
    }
  },
  bubbles(c, x, y, r, { ink, accent }) {
    const spots = [
      [-0.42, 0.3, 0.5],
      [0.4, 0.42, 0.36],
      [0.22, -0.34, 0.44],
      [-0.5, -0.52, 0.24],
      [0.86, -0.14, 0.17],
      [-0.98, -0.12, 0.13],
      [0.78, -0.74, 0.11],
    ];
    for (const [dx, dy, size] of spots as [number, number, number][]) {
      disc(c, x + dx * r, y + dy * r, size * r);
      c.fillStyle = accent;
      c.fill();
      c.lineWidth = r * 0.06;
      c.strokeStyle = ink;
      c.stroke();
      c.beginPath();
      c.arc(x + dx * r, y + dy * r, size * r * 0.62, Math.PI * 1.05, Math.PI * 1.45);
      c.stroke();
    }
  },
  waves(c, x, y, r, { ink, accent }) {
    c.lineWidth = r * 0.13;
    c.lineCap = 'round';
    for (let k = 0; k < 4; k++) {
      c.strokeStyle = k % 2 ? ink : accent;
      c.beginPath();
      for (let i = 0; i <= 60; i++) {
        const u = i / 60;
        const px = x + (u - 0.5) * r * 3;
        const py = y + (k - 1.5) * r * 0.42 + Math.sin(u * Math.PI * 4 + k * 0.6) * r * 0.16;
        if (i) c.lineTo(px, py);
        else c.moveTo(px, py);
      }
      c.stroke();
    }
  },
  grapes(c, x, y, r, { ink, accent }) {
    const size = r * 0.24;
    [4, 3, 2, 1].forEach((count, row) => {
      for (let i = 0; i < count; i++) {
        disc(c, x + (i - (count - 1) / 2) * size * 2.06, y - r * 0.42 + row * size * 1.8, size * 0.94);
        c.fillStyle = (i + row) % 3 ? accent : ink;
        c.fill();
      }
    });
    c.strokeStyle = ink;
    c.lineWidth = r * 0.09;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x, y - r * 0.7);
    c.quadraticCurveTo(x + r * 0.05, y - r * 0.95, x + r * 0.3, y - r * 1.02);
    c.stroke();
  },
};

function draw(canvas: HTMLCanvasElement, design: LabelDesign): void {
  const c = canvas.getContext('2d')!;
  c.fillStyle = design.paper;
  c.fillRect(0, 0, W, H);
  c.strokeStyle = design.ink;
  c.lineWidth = 7;
  c.beginPath();
  c.roundRect(34, 34, W - 68, H - 68, 40);
  c.stroke();

  MOTIFS[design.motif](c, W / 2, H * 0.31, H * 0.17, design);

  const text = (
    value: string,
    y: number,
    size: number,
    weight: number,
    spacing: number,
    width: number
  ) => {
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    const set = (pixels: number) => {
      c.font = `${weight} ${pixels}px ${FONT}`;
      if ('letterSpacing' in c) c.letterSpacing = `${pixels * spacing}px`;
    };
    set(size);
    set(Math.min(size, (size * width) / c.measureText(value).width));
    c.fillStyle = design.ink;
    // Letter spacing is also added after the last letter.
    c.fillText(value, W / 2 + (size * spacing) / 2, y);
  };
  text(design.title, H * 0.715, 270, 800, 0.03, W * 0.8);
  text(design.kind.toUpperCase(), H * 0.8, 50, 600, 0.2, W * 0.76);
  c.fillStyle = design.accent;
  c.fillRect(W * 0.36, H * 0.835, W * 0.28, 6);
  text(design.detail, H * 0.9, 40, 500, 0.06, W * 0.7);
}

/** A paper label glued on the front of the bottle, drawn at runtime. */
export class Label {
  /** 0 hides it. */
  readonly amount = uniform(1);
  private readonly canvas = document.createElement('canvas');
  private readonly map: THREE.CanvasTexture;

  constructor(design: LabelDesign) {
    this.canvas.width = W;
    this.canvas.height = H;
    draw(this.canvas, design);
    this.map = new THREE.CanvasTexture(this.canvas);
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.map.anisotropy = 8;
  }

  dispose(): void {
    this.map.dispose();
  }

  setDesign(design: LabelDesign): void {
    draw(this.canvas, design);
    this.map.needsUpdate = true;
  }

  /** Position on the paper in cm, from its centre. */
  private readonly place = (p: Vec3) => vec2(atan(p.x, p.z).mul(RADIUS), p.y.sub(MIDDLE));

  /** Distance in cm from the edge of the paper for a point on the outer surface, negative on the paper. */
  readonly distance = Fn(([p]: [Vec3]) => {
    const q = this.place(p)
      .abs()
      .sub(vec2(HALF_WIDTH - CORNER, HALF_HEIGHT - CORNER))
      .toVar();
    const box = length(max(q, 0))
      .add(min(max(q.x, q.y), 0))
      .sub(CORNER);
    return box.add(this.amount.oneMinus().mul(100));
  });

  /** The printed side, before lighting. */
  front(p: Vec3): Vec3 {
    const uv = this.place(p)
      .div(vec2(HALF_WIDTH * 2, HALF_HEIGHT * 2))
      .add(0.5);
    const fibres = smoothNoise(p.mul(vec3(22, 60, 22)))
      .mul(0.025)
      .add(1);
    const edge = smoothstep(0, -0.05, this.distance(p)).mul(0.12).add(0.88);
    return texture(this.map, uv).rgb.mul(fibres).mul(edge);
  }

  /** The glued side, seen through the bottle. */
  readonly back: Vec3 = vec3(0.7, 0.66, 0.58);

  covers = (p: Vec3, margin: Float | number = 0): THREE.Node<'bool'> =>
    this.distance(p).lessThan(typeof margin === 'number' ? float(margin) : margin);
}
