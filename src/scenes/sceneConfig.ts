import type { LabelName } from '@bottle/label/designs';
import type { PostProfileConfig } from '@core/Types';

/** What only drinks that do not exist can do. Switched off in the real ones, where it costs next to nothing. */
export interface Magic {
  /** Multiplies `body`: above 1 the liquid shines, and lights up the floor. */
  readonly glow: number;
  /** Clouds in the liquid, 0..1. */
  readonly swirl: number;
  /** 0 for soft clouds, 1 for lumps that rise slowly, as in a lava lamp. */
  readonly lumpy: number;
  /** Smoke above the liquid, 0..1, and its colour. Shaking makes more. */
  readonly fumes: number;
  readonly fumesColor: string;
  /** Liquid that stays on the glass as slime, 0..1. */
  readonly slime: number;
  /** Syrup instead of water, 0..1. */
  readonly thickness: number;
  /** How loudly it hisses when nobody touches it, 0..1. */
  readonly sizzle: number;
  /** How far the edge of the label has been eaten away, cm. */
  readonly corroded: number;
}

export const NO_MAGIC: Magic = {
  glow: 1,
  swirl: 0,
  lumpy: 0,
  fumes: 0,
  fumesColor: '#ffffff',
  slime: 0,
  thickness: 0,
  sizzle: 0,
  corroded: 0,
};

export interface Drink {
  readonly name: string;
  readonly liquidColor: string;
  /** Centimetres of liquid that give that colour. */
  readonly depth: number;
  /** Colour of the liquid where it is too deep to see through. Black: perfectly clear. */
  readonly body: string;
  readonly glassColor: string;
  readonly capColor: string;
  /** Dissolved gas, 1 = beer. */
  readonly gas: number;
  /** Share of the bubble chains that keep going when nobody shakes the bottle, 0..1. */
  readonly restless: number;
  /** How much foam shaking and bursting bubbles make. */
  readonly foam: number;
  /** Share of the liquid that can turn into foam, 0..1. */
  readonly foamLimit: number;
  /** Centimetres of liquid that are foam when it has just been poured, and once the head is gone. */
  readonly head: number;
  readonly film: number;
  /** Seconds the head takes to lose about two thirds of its height. */
  readonly foamLife: number;
  /** Bubbles in the foam: their size in cm, and how much the liquid shows between them, 0..1. */
  readonly bubbleSize: number;
  readonly bubbleGaps: number;
  /** Foam that stays on the glass. */
  readonly lace: number;
  readonly foamThin: string;
  readonly foamThick: string;
  /** How cold it is served: 1 covers the glass in condensation. */
  readonly chill: number;
  /** How quickly it stops moving, 1/s. */
  readonly drag: number;
  readonly label: LabelName;
  readonly magic?: Partial<Magic>;
}

/**
 * Approved look. Rule (AGENTS.md of the template): technical refactors and optimisations never
 * change these values, only an explicit request does.
 */
export const LOOK = {
  /** Height of the liquid in the bottle, cm. */
  level: 12,
  camera: { fov: 30, near: 10, far: 200, height: 18, lookAt: 11.5, distance: 60, minWidth: 34 },
  /** Colour of a cloudless wall, and of the page while loading. */
  paper: 0.94,
  post: {
    exposure: 1,
    bloomStrength: 0.18,
    bloomRadius: 0.4,
    bloomThreshold: 1.4,
    vignetteStrength: 0.2,
    vignetteSmoothness: 0.6,
    saturation: 1,
    contrast: 1,
    tintStrength: 0,
  } satisfies Partial<PostProfileConfig>,
} as const;

export const DRINKS = {
  beer: {
    name: 'Beer',
    liquidColor: '#e08a12',
    depth: 5,
    body: '#000000',
    glassColor: '#9fd8b4',
    capColor: '#d9a520',
    gas: 1,
    restless: 0.5,
    foam: 3.2,
    foamLimit: 0.16,
    head: 0.85,
    film: 0.1,
    foamLife: 9,
    bubbleSize: 0.05,
    bubbleGaps: 0.12,
    lace: 1,
    foamThin: '#f6cf98',
    foamThick: '#ffe2d8',
    chill: 1,
    drag: 0.7,
    label: 'bear',
  },
  cola: {
    name: 'Cola',
    liquidColor: '#64210a',
    depth: 2.9,
    body: '#000000',
    glassColor: '#cfe9da',
    capColor: '#c4281f',
    gas: 1.7,
    restless: 0.25,
    foam: 4.5,
    foamLimit: 0.15,
    head: 0.6,
    film: 0.05,
    foamLife: 4,
    bubbleSize: 0.032,
    bubbleGaps: 0.24,
    lace: 0,
    foamThin: '#b07a45',
    foamThick: '#e3c49b',
    chill: 1,
    drag: 0.75,
    label: 'toucan',
  },
  water: {
    name: 'Sparkling water',
    liquidColor: '#e3f4f8',
    depth: 9,
    body: '#000000',
    glassColor: '#d3ecf2',
    capColor: '#1974cd',
    gas: 1.4,
    restless: 0.08,
    foam: 0.5,
    foamLimit: 0.06,
    head: 0,
    film: 0,
    foamLife: 0.8,
    bubbleSize: 0.08,
    bubbleGaps: 0.9,
    lace: 0,
    foamThin: '#e8f3f6',
    foamThick: '#ffffff',
    chill: 0.55,
    drag: 0.55,
    label: 'whale',
  },
  wine: {
    name: 'Red wine',
    liquidColor: '#8a0a20',
    depth: 0.9,
    body: '#4a0716',
    glassColor: '#708945',
    capColor: '#d8a56e',
    gas: 0,
    restless: 0,
    foam: 0.35,
    foamLimit: 0.06,
    head: 0,
    film: 0,
    foamLife: 1.5,
    bubbleSize: 0.08,
    bubbleGaps: 0.6,
    lace: 0,
    foamThin: '#a8455b',
    foamThick: '#e6b3bd',
    chill: 0,
    drag: 0.65,
    label: 'fox',
  },
  grog: {
    name: 'Pirate grog',
    liquidColor: '#6f7d1c',
    depth: 1.5,
    body: '#4c5a10',
    glassColor: '#cfc48e',
    capColor: '#bf864d',
    gas: 1.6,
    restless: 0.9,
    foam: 2.2,
    foamLimit: 0.08,
    head: 0.3,
    film: 0.12,
    foamLife: 6,
    bubbleSize: 0.038,
    bubbleGaps: 0.26,
    lace: 0.6,
    foamThin: '#8d9440',
    foamThick: '#cdc98a',
    chill: 0,
    drag: 0.7,
    label: 'grog',
    magic: { swirl: 0.55, fumes: 1.1, fumesColor: '#9db84a', sizzle: 0.16, corroded: 0.16 },
  },
  slurm: {
    name: 'Slurm',
    liquidColor: '#4fc414',
    depth: 0.8,
    body: '#3cb400',
    glassColor: '#d3f0d0',
    capColor: '#8734d8',
    gas: 0.5,
    restless: 0.25,
    foam: 1,
    foamLimit: 0.05,
    head: 0,
    film: 0,
    foamLife: 3,
    bubbleSize: 0.16,
    bubbleGaps: 0.6,
    lace: 0.6,
    foamThin: '#8df52a',
    foamThick: '#c4ff6a',
    chill: 0,
    drag: 1.6,
    label: 'slurm',
    magic: { glow: 1.3, swirl: 0.9, lumpy: 1, slime: 0.9, thickness: 0.75 },
  },
} satisfies Record<string, Drink>;

export type DrinkName = keyof typeof DRINKS;
export const DRINK_NAMES = Object.keys(DRINKS) as DrinkName[];

/** Keep links shared before the rename working. */
export function askedDrink(): DrinkName {
  const asked = new URLSearchParams(window.location.search).get('drink');
  if (asked === 'slurp') return 'slurm';
  return DRINK_NAMES.find((name) => name === asked) ?? 'beer';
}
