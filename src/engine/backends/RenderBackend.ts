import type { Engine } from '@core/Engine';
import type { AAMode, BloomMode, DebugViewMode, ToneMapMode } from '@core/Settings';
import type { BackendKind, BackendStats, PostProfileConfig, ViewportMetrics } from '@core/Types';
import type { DebugGui } from '@debug/DebugGui';

export interface BackendInitOptions {
  canvas: HTMLCanvasElement;
  forceWebGL: boolean;
  /** Hardware MSAA (defaults to false; only enable when explicitly requested) */
  antialias?: boolean;
  /** Post-process AA mode (defaults to 'smaa'; switch to 'taa' when using MRT velocity) */
  aaMode?: AAMode;
  bloomMode?: BloomMode;
  toneMapMode?: ToneMapMode;
  lensFlare?: boolean;
  bokeh?: boolean;
  gtao?: boolean;
  debugView?: DebugViewMode;
  alpha?: boolean;
  trackTimestamp?: boolean;
  onDeviceLost?: (info: { api: string; message: string; reason: string | null }) => void;
}

/**
 * Strict GPU backend contract.
 * Currently implemented by ThreeWebGPUBackend (Three.js WebGPU / TSL + automatic WebGL2 fallback).
 * Future backends (TypeGPU, vgpu, Native WebGPU) implement this exact interface without touching
 * Engine, Input, Scroll, Motion, Math, Assets, or Debug subsystems.
 */
export interface RenderBackend {
  readonly kind: BackendKind;
  readonly isWebGPU: boolean;

  init(options: BackendInitOptions): Promise<void>;
  resize(viewport: ViewportMetrics): void;
  preUpdate(dt: number, elapsed: number): void;
  render(dt: number): void;
  compile?(target?: unknown): Promise<void>;
  /** Resets temporal history (TAA, motion blur, eye adaptation) on scene switches or camera teleports */
  resetTemporalHistory?(): void;
  /** Optional lazy-loaded default Look-Dev controls mounted automatically when `?debug` is active */
  mountDebugGui?(gui: DebugGui, engine: Engine): Promise<void> | void;
  blendPostProfile?(profile: Partial<PostProfileConfig>, weight: number): void;
  getPostProfile?(): PostProfileConfig;
  getStats(): BackendStats;
  /** Resolves when the GPU has finished everything submitted so far. */
  gpuIdle?(): Promise<void>;
  /** GPU, features and limits, for performance reports. */
  describeDevice?(): Record<string, string | number>;
  dispose(): void;
}
