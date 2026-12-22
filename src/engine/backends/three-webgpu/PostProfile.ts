import type { PostProfileConfig } from '@core/Types';
import { cMix, saturate } from '@math/math';
import * as THREE from 'three/webgpu';

const _c0 = new THREE.Color();
const _c1 = new THREE.Color();

export const DEFAULT_POST_PROFILE: PostProfileConfig = {
  exposure: 1.0,
  bloomStrength: 0.35,
  bloomRadius: 0.55,
  bloomThreshold: 0.85,
  lensFlareIntensity: 0.0,
  lensFlareThreshold: 0.85,
  lensFlareGhosts: 0.8,
  lensFlareHalo: 0.65,
  lensFlareChromatic: 0.014,
  bokehFocusDistance: 6.0,
  bokehAperture: 0.0,
  bokehMaxBlur: 1.0,
  gtaoIntensity: 0.0,
  gtaoRadius: 0.5,
  sharpenStrength: 0.0,
  chromaticAberration: 0.0,
  filmGrainStrength: 0.0,
  vignetteStrength: 0.28,
  vignetteSmoothness: 0.55,
  saturation: 1.05,
  contrast: 1.02,
  brightness: 0.0,
  tintHex: 0x0b1630,
  tintStrength: 0.08,
  ditherStrength: 1.0,
};

/**
 * Declarative, blendable post-processing profile.
 * Mutates values in-place with zero per-frame allocations.
 */
export class PostProfile implements PostProfileConfig {
  exposure: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  lensFlareIntensity: number;
  lensFlareThreshold: number;
  lensFlareGhosts: number;
  lensFlareHalo: number;
  lensFlareChromatic: number;
  bokehFocusDistance: number;
  bokehAperture: number;
  bokehMaxBlur: number;
  gtaoIntensity: number;
  gtaoRadius: number;
  sharpenStrength: number;
  chromaticAberration: number;
  filmGrainStrength: number;
  vignetteStrength: number;
  vignetteSmoothness: number;
  saturation: number;
  contrast: number;
  brightness: number;
  tintHex: number;
  tintStrength: number;
  ditherStrength: number;

  constructor(initial?: Partial<PostProfileConfig>) {
    const merged = { ...DEFAULT_POST_PROFILE, ...initial };
    this.exposure = merged.exposure;
    this.bloomStrength = merged.bloomStrength;
    this.bloomRadius = merged.bloomRadius;
    this.bloomThreshold = merged.bloomThreshold;
    this.lensFlareIntensity = merged.lensFlareIntensity;
    this.lensFlareThreshold = merged.lensFlareThreshold;
    this.lensFlareGhosts = merged.lensFlareGhosts;
    this.lensFlareHalo = merged.lensFlareHalo;
    this.lensFlareChromatic = merged.lensFlareChromatic;
    this.bokehFocusDistance = merged.bokehFocusDistance;
    this.bokehAperture = merged.bokehAperture;
    this.bokehMaxBlur = merged.bokehMaxBlur;
    this.gtaoIntensity = merged.gtaoIntensity;
    this.gtaoRadius = merged.gtaoRadius;
    this.sharpenStrength = merged.sharpenStrength;
    this.chromaticAberration = merged.chromaticAberration;
    this.filmGrainStrength = merged.filmGrainStrength;
    this.vignetteStrength = merged.vignetteStrength;
    this.vignetteSmoothness = merged.vignetteSmoothness;
    this.saturation = merged.saturation;
    this.contrast = merged.contrast;
    this.brightness = merged.brightness;
    this.tintHex = merged.tintHex;
    this.tintStrength = merged.tintStrength;
    this.ditherStrength = merged.ditherStrength;
  }

  copyFrom(source: PostProfileConfig): void {
    this.exposure = source.exposure;
    this.bloomStrength = source.bloomStrength;
    this.bloomRadius = source.bloomRadius;
    this.bloomThreshold = source.bloomThreshold;
    this.lensFlareIntensity = source.lensFlareIntensity;
    this.lensFlareThreshold = source.lensFlareThreshold;
    this.lensFlareGhosts = source.lensFlareGhosts;
    this.lensFlareHalo = source.lensFlareHalo;
    this.lensFlareChromatic = source.lensFlareChromatic;
    this.bokehFocusDistance = source.bokehFocusDistance;
    this.bokehAperture = source.bokehAperture;
    this.bokehMaxBlur = source.bokehMaxBlur;
    this.gtaoIntensity = source.gtaoIntensity;
    this.gtaoRadius = source.gtaoRadius;
    this.sharpenStrength = source.sharpenStrength;
    this.chromaticAberration = source.chromaticAberration;
    this.filmGrainStrength = source.filmGrainStrength;
    this.vignetteStrength = source.vignetteStrength;
    this.vignetteSmoothness = source.vignetteSmoothness;
    this.saturation = source.saturation;
    this.contrast = source.contrast;
    this.brightness = source.brightness;
    this.tintHex = source.tintHex;
    this.tintStrength = source.tintStrength;
    this.ditherStrength = source.ditherStrength;
  }

  blend(target: Partial<PostProfileConfig>, weight: number): void {
    const t = saturate(weight);
    if (t <= 0) return;

    if (target.exposure !== undefined) this.exposure = cMix(this.exposure, target.exposure, t);
    if (target.bloomStrength !== undefined)
      this.bloomStrength = cMix(this.bloomStrength, target.bloomStrength, t);
    if (target.bloomRadius !== undefined)
      this.bloomRadius = cMix(this.bloomRadius, target.bloomRadius, t);
    if (target.bloomThreshold !== undefined)
      this.bloomThreshold = cMix(this.bloomThreshold, target.bloomThreshold, t);
    if (target.lensFlareIntensity !== undefined)
      this.lensFlareIntensity = cMix(this.lensFlareIntensity, target.lensFlareIntensity, t);
    if (target.lensFlareThreshold !== undefined)
      this.lensFlareThreshold = cMix(this.lensFlareThreshold, target.lensFlareThreshold, t);
    if (target.lensFlareGhosts !== undefined)
      this.lensFlareGhosts = cMix(this.lensFlareGhosts, target.lensFlareGhosts, t);
    if (target.lensFlareHalo !== undefined)
      this.lensFlareHalo = cMix(this.lensFlareHalo, target.lensFlareHalo, t);
    if (target.lensFlareChromatic !== undefined)
      this.lensFlareChromatic = cMix(this.lensFlareChromatic, target.lensFlareChromatic, t);
    if (target.bokehFocusDistance !== undefined)
      this.bokehFocusDistance = cMix(this.bokehFocusDistance, target.bokehFocusDistance, t);
    if (target.bokehAperture !== undefined)
      this.bokehAperture = cMix(this.bokehAperture, target.bokehAperture, t);
    if (target.bokehMaxBlur !== undefined)
      this.bokehMaxBlur = cMix(this.bokehMaxBlur, target.bokehMaxBlur, t);
    if (target.gtaoIntensity !== undefined)
      this.gtaoIntensity = cMix(this.gtaoIntensity, target.gtaoIntensity, t);
    if (target.gtaoRadius !== undefined) this.gtaoRadius = cMix(this.gtaoRadius, target.gtaoRadius, t);
    if (target.sharpenStrength !== undefined)
      this.sharpenStrength = cMix(this.sharpenStrength, target.sharpenStrength, t);
    if (target.chromaticAberration !== undefined)
      this.chromaticAberration = cMix(this.chromaticAberration, target.chromaticAberration, t);
    if (target.filmGrainStrength !== undefined)
      this.filmGrainStrength = cMix(this.filmGrainStrength, target.filmGrainStrength, t);
    if (target.vignetteStrength !== undefined)
      this.vignetteStrength = cMix(this.vignetteStrength, target.vignetteStrength, t);
    if (target.vignetteSmoothness !== undefined)
      this.vignetteSmoothness = cMix(this.vignetteSmoothness, target.vignetteSmoothness, t);
    if (target.saturation !== undefined) this.saturation = cMix(this.saturation, target.saturation, t);
    if (target.contrast !== undefined) this.contrast = cMix(this.contrast, target.contrast, t);
    if (target.brightness !== undefined) this.brightness = cMix(this.brightness, target.brightness, t);
    if (target.tintStrength !== undefined)
      this.tintStrength = cMix(this.tintStrength, target.tintStrength, t);
    if (target.ditherStrength !== undefined)
      this.ditherStrength = cMix(this.ditherStrength, target.ditherStrength, t);

    if (target.tintHex !== undefined) {
      _c0.setHex(this.tintHex);
      _c1.setHex(target.tintHex);
      _c0.lerp(_c1, t);
      this.tintHex = _c0.getHex();
    }
  }
}
