import {
  attribute,
  clamp,
  Discard,
  Fn,
  float,
  fwidth,
  If,
  max,
  min,
  mix,
  smoothstep,
  texture,
  uniform,
  uv,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import {
  type BmFontData,
  type BmFontLayoutOptions,
  type BmFontLayoutResult,
  layoutBmFontText,
} from '../../../ui/BmFontLayout';

export interface MsdfTextOptions extends BmFontLayoutOptions {
  font: BmFontData;
  atlas: THREE.Texture;
  text: string;
  colorHex?: number;
  opacity?: number;
  emissiveIntensity?: number;
  strokeColorHex?: number;
  /** Stroke width in SDF units [0..0.45] (0 = no stroke) */
  strokeWidth?: number;
  /** Per-glyph staggered reveal progress in [0..1] (1 = fully visible) */
  reveal?: number;
  doubleSide?: boolean;
}

/**
 * Resolution-independent 3D MSDF Typography in 1 draw call using pure `THREE.NodeMaterial` TSL:
 * - Zero external libraries (no troika, no GLSL shader patching, no Three.js PBR materials)
 * - Exact `median(r, g, b) - 0.5` with `fwidth` screen-space AA
 * - Built-in optional outline/stroke, HDR emissive glow, and per-glyph staggered `uReveal`
 */
export class MsdfText {
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.NodeMaterial;

  readonly uColor: THREE.UniformNode<'color', THREE.Color>;
  readonly uOpacity: THREE.UniformNode<'float', number>;
  readonly uEmissive: THREE.UniformNode<'float', number>;
  readonly uStrokeColor: THREE.UniformNode<'color', THREE.Color>;
  readonly uStrokeWidth: THREE.UniformNode<'float', number>;
  readonly uReveal: THREE.UniformNode<'float', number>;

  private readonly font: BmFontData;
  private layoutOptions: BmFontLayoutOptions;
  private lastLayout!: BmFontLayoutResult;

  constructor(options: MsdfTextOptions) {
    this.font = options.font;
    this.layoutOptions = {
      fontSize: options.fontSize,
      maxWidth: options.maxWidth,
      lineHeight: options.lineHeight,
      letterSpacing: options.letterSpacing,
      align: options.align,
      anchorY: options.anchorY,
      flipY: options.flipY ?? options.atlas.flipY,
    };

    // Ensure linear sampling with no color-space mangling on the MSDF atlas
    options.atlas.colorSpace = THREE.NoColorSpace;
    options.atlas.minFilter = THREE.LinearFilter;
    options.atlas.magFilter = THREE.LinearFilter;
    options.atlas.generateMipmaps = false;

    this.uColor = uniform(new THREE.Color(options.colorHex ?? 0xffffff));
    this.uOpacity = uniform(options.opacity ?? 1.0);
    this.uEmissive = uniform(options.emissiveIntensity ?? 1.0);
    this.uStrokeColor = uniform(new THREE.Color(options.strokeColorHex ?? 0x000000));
    this.uStrokeWidth = uniform(options.strokeWidth ?? 0.0);
    this.uReveal = uniform(options.reveal ?? 1.0);

    this.geometry = new THREE.BufferGeometry();
    this.material = this.createMaterial(options.atlas, options.doubleSide ?? false);
    this.mesh = new THREE.Mesh(this.geometry, this.material);

    this.setText(options.text);
  }

  get layout(): BmFontLayoutResult {
    return this.lastLayout;
  }

  setText(text: string, overrides?: Partial<BmFontLayoutOptions>): void {
    if (overrides) {
      this.layoutOptions = { ...this.layoutOptions, ...overrides };
    }
    const res = layoutBmFontText(this.font, text, this.layoutOptions);
    this.lastLayout = res;

    this.geometry.setAttribute('position', new THREE.BufferAttribute(res.positions, 3));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(res.uvs, 2));
    this.geometry.setAttribute('aGlyphIndex', new THREE.BufferAttribute(res.glyphIndices, 1));
    this.geometry.setAttribute('aLineIndex', new THREE.BufferAttribute(res.lineIndices, 1));
    this.geometry.setAttribute('aGlyphRatio', new THREE.BufferAttribute(res.glyphRatios, 1));
    this.geometry.setIndex(new THREE.BufferAttribute(res.indices, 1));
    this.geometry.computeBoundingSphere();
  }

  private createMaterial(atlas: THREE.Texture, doubleSide: boolean): THREE.NodeMaterial {
    const mat = new THREE.NodeMaterial();
    mat.transparent = true;
    mat.depthWrite = false;
    mat.side = doubleSide ? THREE.DoubleSide : THREE.FrontSide;

    const uColor = this.uColor;
    const uOpacity = this.uOpacity;
    const uEmissive = this.uEmissive;
    const uStrokeColor = this.uStrokeColor;
    const uStrokeWidth = this.uStrokeWidth;
    const uReveal = this.uReveal;

    mat.fragmentNode = Fn(() => {
      const msd = texture(atlas, uv()).rgb;
      // Exact MSDF median(r, g, b) - 0.5
      const sd = max(min(msd.r, msd.g), min(max(msd.r, msd.g), msd.b)).sub(0.5);
      const pxWidth = max(fwidth(sd), float(1e-4));

      const fillAlpha = clamp(sd.div(pxWidth).add(0.5), 0.0, 1.0);
      const outRgb = uColor.rgb.toVar();
      const outAlpha = fillAlpha.toVar();

      // Optional crisp SDF outline/stroke
      If(uStrokeWidth.greaterThan(0.001), () => {
        const strokeAlpha = clamp(sd.add(uStrokeWidth).div(pxWidth).add(0.5), 0.0, 1.0);
        outRgb.assign(mix(uStrokeColor.rgb, uColor.rgb, fillAlpha));
        outAlpha.assign(strokeAlpha);
      });

      // Per-glyph staggered reveal window driven by `aGlyphRatio`
      const glyphRatio = attribute('aGlyphRatio', 'float');
      const revealWindow = smoothstep(glyphRatio.mul(0.75), glyphRatio.mul(0.75).add(0.25), uReveal);
      const finalAlpha = outAlpha.mul(uOpacity).mul(revealWindow);

      If(finalAlpha.lessThan(0.004), () => {
        Discard();
      });

      return vec4(outRgb.mul(uEmissive), finalAlpha);
    })();

    return mat;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
