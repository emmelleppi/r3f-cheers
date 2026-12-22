export type BackendKind = 'three-webgpu' | 'typegpu' | 'vgpu' | 'native-webgpu';

export interface Vec2Like {
  x: number;
  y: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface ViewportMetrics {
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  dprWidth: number;
  dprHeight: number;
  renderWidth: number;
  renderHeight: number;
  aspect: number;
  isMobileLayout: boolean;
}

export interface PostProfileConfig {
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
}

export interface BackendStats {
  backendLabel: string;
  isWebGPU: boolean;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  gpuTimeMs: number | null;
}

export interface FrameContext {
  dt: number;
  elapsed: number;
  tick: number;
  viewport: ViewportMetrics;
}

/** A piece of GPU work that can be measured and switched off on its own. */
export interface ProfileStage {
  readonly id: string;
  readonly label: string;
  /** How many times it runs per displayed frame, e.g. 0.5 when it runs every other frame. */
  readonly perFrame: number;
  /** Off: the scene skips it. */
  enabled: boolean;
  /** Encodes and submits the stage once, by itself. */
  submit(): void;
}

/** What a scene shows to the `?profile` panel. */
export interface SceneProfile {
  readonly stages: readonly ProfileStage[];
  /** Settings worth reading next to the timings. */
  readonly info: Readonly<Record<string, string | number>>;
  /** Puts the scene in its worst case, called repeatedly while measuring. */
  stress(): void;
}

export interface SceneController {
  readonly profile?: SceneProfile;
  preInit?(): void;
  init(): Promise<void> | void;
  start?(): void;
  resize?(viewport: ViewportMetrics): void;
  preUpdate?(ctx: FrameContext): void;
  update(ctx: FrameContext): void;
  postUpdate?(ctx: FrameContext): void;
  dispose(): void;
}
