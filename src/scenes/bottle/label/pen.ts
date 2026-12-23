/** Drawing helpers for the labels. One unit is 0.1 mm, the origin is the centre of the paper, y down. */
/** Plain colours print matte. The second plate encodes foil, varnish and relief in RGB. */
export type Color = string | { readonly ink: string; readonly finish: string };

export const foil = (ink: string): Color => ({ ink, finish: '#ff00bc' });
export const raised = (ink: string): Color => ({ ink, finish: '#0000ff' });
export const lacquer = (ink: string): Color => ({ ink, finish: '#00ffff' });
export const hologram = (ink: string): Color => ({ ink, finish: '#ffffbc' });

export interface TextStyle {
  readonly font: string;
  readonly size: number;
  readonly color: Color;
  /** Space between letters, as a share of the size. */
  readonly spacing?: number;
  /** The text shrinks to fit in this width. */
  readonly width?: number;
}

export class Pen {
  constructor(
    private readonly c: CanvasRenderingContext2D,
    private readonly finishes = false
  ) {}

  private paint(color: Color): string {
    if (typeof color === 'string') return this.finishes ? '#000' : color;
    return this.finishes ? color.finish : color.ink;
  }

  rect(x: number, y: number, width: number, height: number, color: Color): void {
    this.c.fillStyle = this.paint(color);
    this.c.fillRect(x, y, width, height);
  }

  circle(x: number, y: number, r: number, color: Color): void {
    const { c } = this;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fillStyle = this.paint(color);
    c.fill();
  }

  ring(x: number, y: number, r: number, width: number, color: Color): void {
    const { c } = this;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.lineWidth = width;
    c.strokeStyle = this.paint(color);
    c.stroke();
  }

  /** A shape written as an SVG path. */
  shape(path: string, color: Color): void {
    this.c.fillStyle = this.paint(color);
    this.c.fill(new Path2D(path));
  }

  line(path: string, width: number, color: Color): void {
    const { c } = this;
    c.lineWidth = width;
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = this.paint(color);
    c.stroke(new Path2D(path));
  }

  /** Follow the same rounded outline as the cut paper. */
  frame(
    w: number,
    h: number,
    top: number,
    bottom: number,
    inset: number,
    width: number,
    color: Color
  ): void {
    const { c } = this;
    const x = w - inset;
    const y = h - inset;
    c.beginPath();
    c.roundRect(
      -x,
      -y,
      2 * x,
      2 * y,
      [top, top, bottom, bottom].map((r) => Math.max(0, r - inset))
    );
    c.lineWidth = width;
    c.strokeStyle = this.paint(color);
    c.stroke();
  }

  /** Draws on the right, then again mirrored on the left. */
  both(draw: () => void): void {
    draw();
    this.c.save();
    this.c.scale(-1, 1);
    draw();
    this.c.restore();
  }

  at(x: number, y: number, turn: number, scale: number, draw: () => void): void {
    const { c } = this;
    c.save();
    c.translate(x, y);
    c.rotate(turn);
    c.scale(scale, scale);
    draw();
    c.restore();
  }

  star(x: number, y: number, r: number, color: Color, points = 4, waist = 0.36): void {
    const { c } = this;
    c.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const a = (i / points) * Math.PI;
      const d = i % 2 ? r * waist : r;
      c.lineTo(x + Math.sin(a) * d, y - Math.cos(a) * d);
    }
    c.closePath();
    c.fillStyle = this.paint(color);
    c.fill();
  }

  /** Rays all around a point, as wide as the gaps between them. */
  rays(x: number, y: number, r: number, count: number, color: Color): void {
    const { c } = this;
    c.beginPath();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      c.moveTo(x, y);
      c.arc(x, y, r, a, a + Math.PI / count);
    }
    c.fillStyle = this.paint(color);
    c.fill();
  }

  private measure(value: string, style: TextStyle): { size: number; widths: number[]; total: number } {
    const { c } = this;
    const { spacing = 0, width = Infinity } = style;
    const at = (size: number) => {
      c.font = `${size}px ${style.font}`;
      // Measured from the start of the text, so that kerning is kept.
      const ends = Array.from(value, (_, i) => c.measureText(value.slice(0, i + 1)).width);
      const widths = ends.map((end, i) => end - (ends[i - 1] ?? 0) + spacing * size);
      return { size, widths, total: (ends.at(-1) ?? 0) + spacing * size * (value.length - 1) };
    };
    const wanted = at(style.size);
    return wanted.total > width ? at((style.size * width) / wanted.total) : wanted;
  }

  /** Centred on x, `y` is the baseline. */
  text(value: string, x: number, y: number, style: TextStyle): void {
    const { c } = this;
    const { widths, total } = this.measure(value, style);
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillStyle = this.paint(style.color);
    let left = x - total / 2;
    for (const [i, letter] of Array.from(value).entries()) {
      c.fillText(letter, left, y);
      left += widths[i]!;
    }
  }
}
