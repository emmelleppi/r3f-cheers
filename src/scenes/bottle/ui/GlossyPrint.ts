/** Rounded, glossy plastic strokes. Only repaint when the lettering moves. */
export class GlossyPrint {
  private readonly image: ImageData;
  private readonly distance: Float32Array;
  private readonly pigment: Uint32Array;
  private readonly surface: Float32Array;

  constructor(
    private readonly width: number,
    private readonly height: number
  ) {
    this.image = new ImageData(width, height);
    this.distance = new Float32Array(width * height);
    this.pigment = new Uint32Array(width * height);
    this.surface = new Float32Array(width * height);
  }

  /** The tracing samples are about four units apart. Merge their discs before
   * computing the normal so the highlights continue smoothly around bends. */
  paint(points: Float32Array, scale: number): ImageData {
    const { width: w, height: h, distance: d, surface, pigment, image } = this;
    d.fill(-6);
    for (let j = 0; j < points.length; j += 4) {
      const cx = points[j] * scale - 0.5;
      const cy = points[j + 1] * scale - 0.5;
      const r = points[j + 2] * scale;
      const left = Math.max(0, Math.floor(cx - r - 6));
      const right = Math.min(w - 1, Math.ceil(cx + r + 6));
      const top = Math.max(0, Math.floor(cy - r - 6));
      const bottom = Math.min(h - 1, Math.ceil(cy + r + 6));
      for (let y = top; y <= bottom; y++) {
        const dy2 = (y - cy) ** 2;
        for (let x = left, i = y * w + left; x <= right; x++, i++) {
          const depth = r - Math.sqrt((x - cx) ** 2 + dy2);
          if (depth > d[i]) {
            d[i] = depth;
            pigment[i] = points[j + 3];
          }
        }
      }
    }

    // Smooth the joins before differentiating. The tracing has a clear margin
    // around it, so the two-pixel taps never cross a visible stroke at the edge.
    const s = 2 * w;
    for (let i = s + 2; i < d.length - s - 2; i++) {
      surface[i] =
        (d[i] * 4 +
          2 * (d[i - 2] + d[i + 2] + d[i - s] + d[i + s]) +
          d[i - s - 2] +
          d[i - s + 2] +
          d[i + s - 2] +
          d[i + s + 2]) /
        16;
    }

    const pixels = image.data;
    pixels.fill(0);
    const radius = 18 * scale;
    for (let i = 2 * s; i < d.length - 2 * s; i++) {
      const depth = surface[i] + 0.35;
      if (depth < -0.5) continue;
      // Round cross-section: z = sqrt(r² - (r - depth)²).
      const rim = Math.max(0, 1 - depth / radius);
      const slope = (rim / Math.sqrt(Math.max(0.035, 1 - rim * rim)) + 0.15) / 4;
      const dx = (surface[i - 2] - surface[i + 2]) * slope;
      const dy = (surface[i - s] - surface[i + s]) * slope;
      const nz = 1 / Math.sqrt(1 + dx * dx + dy * dy);
      const nx = dx * nz;
      const ny = dy * nz;
      const diffuse = 0.62 + 0.37 * nz - 0.32 * ny - 0.14 * nx;
      // Reflections of the overhead softbox and a smaller light to the left.
      const strip = Math.exp(-((ny + 0.51) ** 2 * 75 + (nx + 0.06) ** 2 * 5));
      const spot = Math.exp(-((ny + 0.35) ** 2 * 52 + (nx + 0.45) ** 2 * 68));
      const bounce = Math.exp(-((ny - 0.78) ** 2 * 72 + nx * nx * 3));
      const gloss = Math.min(1, 0.86 * strip + 1.15 * spot + 0.23 * bounce + 0.16 * (1 - nz) ** 3);
      const light = diffuse * (1 - gloss);
      const rgb = pigment[i];
      pixels[4 * i] = (rgb >> 16) * light + 255 * gloss;
      pixels[4 * i + 1] = ((rgb >> 8) & 255) * light + 255 * gloss;
      pixels[4 * i + 2] = (rgb & 255) * light + 255 * gloss;
      pixels[4 * i + 3] = 255 * (depth + 0.5);
    }
    return image;
  }
}
