import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as THREE from 'three/webgpu';

export interface EnvironmentApplyOptions {
  intensity?: number;
  asBackground?: boolean;
  backgroundBlurriness?: number;
  backgroundIntensity?: number;
}

export interface StudioEnvironmentOptions {
  sigma?: number;
  intensity?: number;
}

export interface RgbmEnvironmentOptions extends EnvironmentApplyOptions {
  /** Maximum HDR luminance range encoded in the RGBM alpha channel (commonly 6 or 20) */
  maxRange?: number;
}

/**
 * VRAM-hygienic Image-Based Lighting (IBL) manager for ThreeWebGPUBackend:
 * - Instant zero-asset studio lighting via procedural `RoomEnvironment` PMREM
 * - `.hdr` / `.exr` equirectangular PMREM loading with immediate source disposal
 * - Compact RGBM `.webp` / `.png` HDR decoding + PMREM conversion with zero VRAM leaks
 */
export class EnvironmentHelper {
  private readonly renderer: THREE.WebGPURenderer;
  private readonly scene: THREE.Scene;
  private activeTarget: THREE.RenderTarget | null = null;

  constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene) {
    this.renderer = renderer;
    this.scene = scene;
  }

  /**
   * Generates a clean neutral studio PMREM environment with zero external asset downloads.
   */
  applyStudio(options: StudioEnvironmentOptions = {}): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const target = pmrem.fromScene(room, options.sigma ?? 0.04);

    room.dispose();
    pmrem.dispose();

    this.replaceTarget(target, { intensity: options.intensity ?? 0.65 });
    return target.texture;
  }

  /**
   * Loads an equirectangular `.hdr` or `.exr` environment map, converts it to PMREM,
   * and immediately disposes the raw equirectangular source texture.
   */
  async loadHdr(url: string, options: EnvironmentApplyOptions = {}): Promise<THREE.Texture> {
    const isExr = url.toLowerCase().split('?')[0]!.endsWith('.exr');
    const rawTex = isExr
      ? await new (await import('three/addons/loaders/EXRLoader.js')).EXRLoader().loadAsync(url)
      : await new (await import('three/addons/loaders/HDRLoader.js')).HDRLoader().loadAsync(url);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const target = pmrem.fromEquirectangular(rawTex);

    rawTex.dispose();
    pmrem.dispose();

    this.replaceTarget(target, options);
    return target.texture;
  }

  /**
   * Decodes a compact RGBM-encoded `.webp` or `.png` equirectangular HDR texture
   * (`linearRGB = (rgb / 255) * (m / 255) * maxRange`), bakes PMREM, and immediately
   * frees all intermediate bitmaps and float buffers.
   */
  async loadRgbm(url: string, options: RgbmEnvironmentOptions = {}): Promise<THREE.Texture> {
    const maxRange = options.maxRange ?? 6;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`[EnvironmentHelper] Failed to load RGBM texture: ${url} (${res.status})`);
    }
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });

    const width = bitmap.width;
    const height = bitmap.height;
    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height });
    const ctx = canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) {
      bitmap.close();
      throw new Error('[EnvironmentHelper] Unable to acquire 2D context for RGBM decode.');
    }

    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    const rgba8 = ctx.getImageData(0, 0, width, height).data;
    const floatData = new Float32Array(width * height * 4);
    const inv255 = 1 / 255;

    for (let i = 0; i < rgba8.length; i += 4) {
      const m = rgba8[i + 3]! * inv255 * maxRange;
      floatData[i] = rgba8[i]! * inv255 * m;
      floatData[i + 1] = rgba8[i + 1]! * inv255 * m;
      floatData[i + 2] = rgba8[i + 2]! * inv255 * m;
      floatData[i + 3] = 1;
    }

    const rawTex = new THREE.DataTexture(floatData, width, height, THREE.RGBAFormat, THREE.FloatType);
    rawTex.mapping = THREE.EquirectangularReflectionMapping;
    rawTex.colorSpace = THREE.LinearSRGBColorSpace;
    rawTex.minFilter = THREE.LinearFilter;
    rawTex.magFilter = THREE.LinearFilter;
    rawTex.flipY = true;
    rawTex.needsUpdate = true;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const target = pmrem.fromEquirectangular(rawTex);

    rawTex.dispose();
    pmrem.dispose();

    this.replaceTarget(target, options);
    return target.texture;
  }

  clear(): void {
    if (this.scene.environment === this.activeTarget?.texture) {
      this.scene.environment = null;
    }
    if (this.scene.background === this.activeTarget?.texture) {
      this.scene.background = null;
    }
    this.activeTarget?.dispose();
    this.activeTarget = null;
  }

  dispose(): void {
    this.clear();
  }

  private replaceTarget(target: THREE.RenderTarget, options: EnvironmentApplyOptions): void {
    const prev = this.activeTarget;
    this.activeTarget = target;

    this.scene.environment = target.texture;
    this.scene.environmentIntensity = options.intensity ?? 1;

    if (options.asBackground) {
      this.scene.background = target.texture;
      this.scene.backgroundBlurriness = options.backgroundBlurriness ?? 0;
      this.scene.backgroundIntensity = options.backgroundIntensity ?? 1;
    }

    if (prev && prev !== target) {
      prev.dispose();
    }
  }
}
