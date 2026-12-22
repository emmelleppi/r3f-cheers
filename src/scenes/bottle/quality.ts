import type { AAMode } from '@core/Settings';

export type QualityName = 'low' | 'medium' | 'high';

/**
 * Everything that depends on the power of the device. A level is chosen once, at startup, and
 * nothing in it changes while running: slow frames never lower the resolution.
 */
export interface Quality {
  readonly aaMode: AAMode;
  /** Side of a cell of the liquid simulation, cm. */
  readonly cell: number;
  readonly particlesPerCell: number;
  readonly pressureIterations: number;
  /** While the bottle is calm, the liquid takes one step for this many physics steps of 1/120 s. */
  readonly physicsPerStep: number;
  /** More liquid steps than this in a frame would make slow frames even slower. */
  readonly maxLiquidSteps: number;
  /** Resolution of the traced inside of the bottle, relative to the screen. */
  readonly insideScale: number;
  /** Longest stride of a ray through liquid and air, cm, and how many strides it may take. */
  readonly stride: number;
  readonly traceSteps: number;
  /** Bubbles that appear anywhere when the bottle is shaken. */
  readonly looseBubbles: number;
  readonly condensation: { readonly size: number; readonly drops: number; readonly every: number };
  readonly caustics: {
    readonly size: number;
    readonly rays: readonly [number, number];
    readonly steps: number;
    readonly every: number;
  };
  readonly puddle: { readonly width: number; readonly every: number };
  readonly lace: { readonly width: number; readonly every: number };
  /** Frames between two readings of the liquid's centre of mass. */
  readonly probeEvery: number;
}

const LEVELS: Record<QualityName, Quality> = {
  low: {
    aaMode: 'smaa',
    cell: 0.24,
    particlesPerCell: 2,
    pressureIterations: 8,
    physicsPerStep: 4,
    maxLiquidSteps: 2,
    insideScale: 0.75,
    stride: 0.25,
    traceSteps: 50,
    looseBubbles: 1500,
    condensation: { size: 512, drops: 6000, every: 2 },
    caustics: { size: 128, rays: [64, 192], steps: 60, every: 2 },
    puddle: { width: 448, every: 4 },
    lace: { width: 192, every: 4 },
    probeEvery: 3,
  },
  medium: {
    aaMode: 'smaa',
    cell: 0.2,
    particlesPerCell: 3,
    pressureIterations: 12,
    physicsPerStep: 2,
    maxLiquidSteps: 2,
    insideScale: 1,
    stride: 0.14,
    traceSteps: 130,
    looseBubbles: 4000,
    condensation: { size: 1024, drops: 12000, every: 2 },
    caustics: { size: 256, rays: [96, 288], steps: 80, every: 2 },
    puddle: { width: 896, every: 4 },
    lace: { width: 384, every: 3 },
    probeEvery: 2,
  },
  high: {
    aaMode: 'smaa',
    cell: 0.16,
    particlesPerCell: 6,
    pressureIterations: 18,
    physicsPerStep: 1,
    maxLiquidSteps: 2,
    insideScale: 1,
    stride: 0.1,
    traceSteps: 190,
    looseBubbles: 6000,
    condensation: { size: 1024, drops: 12000, every: 1 },
    caustics: { size: 256, rays: [128, 384], steps: 110, every: 1 },
    puddle: { width: 896, every: 2 },
    lace: { width: 384, every: 2 },
    probeEvery: 1,
  },
};

export const QUALITY_NAMES = Object.keys(LEVELS) as QualityName[];

/** `?quality=low|medium|high`, otherwise a guess from the kind of device. */
function chooseQuality(): QualityName {
  if (typeof window === 'undefined') return 'high';
  const asked = new URLSearchParams(window.location.search).get('quality');
  const known = QUALITY_NAMES.find((name) => name === asked);
  if (known) return known;
  if (window.matchMedia('(pointer: coarse)').matches) return 'low';
  // Browsers do not tell how fast the GPU is, but many cores usually come with a large one.
  return navigator.hardwareConcurrency >= 12 ? 'high' : 'medium';
}

/** Buffers and shaders are sized from it, so changing level restarts the page. */
export const QUALITY_NAME = chooseQuality();
export const QUALITY = LEVELS[QUALITY_NAME];

export function switchQuality(name: QualityName): void {
  const url = new URL(window.location.href);
  url.searchParams.set('quality', name);
  window.location.assign(url);
}
