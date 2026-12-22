/** Drawing helpers for the labels. One unit is 0.1 mm, the origin is the centre of the paper, y down. */
export type Color = string | CanvasGradient;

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
  constructor(readonly c: CanvasRenderingContext2D) {}

  circle(x: number, y: number, r: number, color: Color): void {
    this.ellipse(x, y, r, r, color);
  }

  ellipse(x: number, y: number, rx: number, ry: number, color: Color, turn = 0): void {
    const { c } = this;
    c.beginPath();
    c.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2);
    c.fillStyle = color;
    c.fill();
  }

  ring(x: number, y: number, r: number, width: number, color: Color): void {
    const { c } = this;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  }

  /** A shape written as an SVG path. */
  shape(path: string, color: Color): void {
    this.c.fillStyle = color;
    this.c.fill(new Path2D(path));
  }

  line(path: string, width: number, color: Color): void {
    const { c } = this;
    c.lineWidth = width;
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = color;
    c.stroke(new Path2D(path));
  }

  /** Draws only inside an SVG path. */
  inside(path: string, draw: () => void): void {
    this.c.save();
    this.c.clip(new Path2D(path));
    draw();
    this.c.restore();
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
    c.fillStyle = color;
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
    c.fillStyle = color;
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
    c.fillStyle = style.color;
    let left = x - total / 2;
    for (const [i, letter] of Array.from(value).entries()) {
      c.fillText(letter, left, y);
      left += widths[i]!;
    }
  }

  /** Text on a circle around the origin, over the top or under the bottom of it. */
  arch(value: string, radius: number, side: 'top' | 'bottom', style: TextStyle): void {
    const { c } = this;
    const { widths, total } = this.measure(value, style);
    const way = side === 'top' ? 1 : -1;
    const { spacing = 0, size } = style;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.fillStyle = style.color;
    let along = -total / 2;
    for (const [i, letter] of Array.from(value).entries()) {
      const own = widths[i]! - spacing * size;
      c.save();
      c.rotate((way * (along + own / 2)) / radius);
      c.fillText(letter, 0, -way * radius);
      c.restore();
      along += widths[i]!;
    }
  }
}
