import {
  abs,
  clamp,
  Discard,
  Fn,
  float,
  fwidth,
  If,
  length,
  max,
  min,
  mix,
  uniform,
  uv,
  vec2,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

export interface SdfPanelOptions {
  width?: number;
  height?: number;
  /** Corner radius in the same units as width/height (clamped to min(w,h)/2 for pills) */
  radius?: number;
  fillColorHex?: number;
  fillOpacity?: number;
  borderColorHex?: number;
  borderWidth?: number;
  borderOpacity?: number;
  emissiveIntensity?: number;
  doubleSide?: boolean;
}

/**
 * Resolution-independent 3D UI rounded rectangle / pill panel in pure `THREE.NodeMaterial` TSL:
 * - Analytical `sdRoundedBox` with `fwidth` screen-space AA (crisp at any zoom or 3D angle)
 * - Optional crisp border, HDR emissive glow, and dynamic live resize without rebuilding geometry
 */
export class SdfPanel {
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.PlaneGeometry;
  readonly material: THREE.NodeMaterial;

  readonly uSize: THREE.UniformNode<'vec2', THREE.Vector2>;
  readonly uRadius: THREE.UniformNode<'float', number>;
  readonly uFillColor: THREE.UniformNode<'color', THREE.Color>;
  readonly uFillOpacity: THREE.UniformNode<'float', number>;
  readonly uBorderColor: THREE.UniformNode<'color', THREE.Color>;
  readonly uBorderWidth: THREE.UniformNode<'float', number>;
  readonly uBorderOpacity: THREE.UniformNode<'float', number>;
  readonly uEmissive: THREE.UniformNode<'float', number>;

  constructor(options: SdfPanelOptions = {}) {
    const w = options.width ?? 1;
    const h = options.height ?? 0.5;

    this.uSize = uniform(new THREE.Vector2(w, h));
    this.uRadius = uniform(options.radius ?? 0.08);
    this.uFillColor = uniform(new THREE.Color(options.fillColorHex ?? 0x0f172a));
    this.uFillOpacity = uniform(options.fillOpacity ?? 0.85);
    this.uBorderColor = uniform(new THREE.Color(options.borderColorHex ?? 0x5eead4));
    this.uBorderWidth = uniform(options.borderWidth ?? 0.015);
    this.uBorderOpacity = uniform(options.borderOpacity ?? 0.65);
    this.uEmissive = uniform(options.emissiveIntensity ?? 1.0);

    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.material = this.createMaterial(options.doubleSide ?? false);
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.setSize(w, h);
  }

  setSize(width: number, height: number): void {
    const safeW = Math.max(1e-4, width);
    const safeH = Math.max(1e-4, height);
    this.uSize.value.set(safeW, safeH);
    this.mesh.scale.set(safeW, safeH, 1);
  }

  private createMaterial(doubleSide: boolean): THREE.NodeMaterial {
    const mat = new THREE.NodeMaterial();
    mat.transparent = true;
    mat.depthWrite = false;
    mat.side = doubleSide ? THREE.DoubleSide : THREE.FrontSide;

    const uSize = this.uSize;
    const uRadius = this.uRadius;
    const uFillColor = this.uFillColor;
    const uFillOpacity = this.uFillOpacity;
    const uBorderColor = this.uBorderColor;
    const uBorderWidth = this.uBorderWidth;
    const uBorderOpacity = this.uBorderOpacity;
    const uEmissive = this.uEmissive;

    mat.fragmentNode = Fn(() => {
      const p = uv().sub(0.5).mul(uSize);
      const halfSize = uSize.mul(0.5);
      const r = min(uRadius, min(halfSize.x, halfSize.y));

      // Inigo Quilez exact 2D rounded box SDF
      const q = abs(p).sub(halfSize.sub(vec2(r)));
      const d = length(max(q, vec2(0.0)))
        .add(min(max(q.x, q.y), float(0.0)))
        .sub(r);

      const aa = max(fwidth(d), float(1e-4));
      const outerMask = clamp(float(0.5).sub(d.div(aa)), 0.0, 1.0);
      const innerMask = clamp(float(0.5).sub(d.add(uBorderWidth).div(aa)), 0.0, 1.0);
      const borderMask = max(outerMask.sub(innerMask), float(0.0));

      const fillA = innerMask.mul(uFillOpacity);
      const borderA = borderMask.mul(uBorderOpacity);
      const totalA = clamp(fillA.add(borderA), 0.0, 1.0);

      If(totalA.lessThan(0.004), () => {
        Discard();
      });

      const borderMix = borderA.div(max(totalA, float(1e-4)));
      const rgb = mix(uFillColor.rgb, uBorderColor.rgb, borderMix).mul(uEmissive);
      return vec4(rgb, totalA);
    })();

    return mat;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
